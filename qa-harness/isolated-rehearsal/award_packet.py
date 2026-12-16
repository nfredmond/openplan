"""Offline-prepared award packet rehearsal. Only the pinned manual Linux operator
may invoke rehearse. Source reads are restricted to the fresh synthetic stack;
all writes target the kit-labeled network-free restore. No hosted comparison.
See award-rehearsal.md for caller contract and unexecuted boundaries.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import hashlib
import importlib
import io
import json
import os
from pathlib import Path
import re
import subprocess as sp
import sys
import tempfile
import time
import tomllib


SOURCE = "supabase_db_award1212"
PROJECT = "award1212"
IMAGE = "public.ecr.aws/supabase/postgres:17.11.0.006"
PACKET = "docs/ops/hosted-install-windows/20261215-award-calendar"
HOSTED = "docs/ops/hosted-install-windows/20261216-award-calendar-hosted"
CHECK_PAIR = ("prechecks/10-award-calendar.sql", "postchecks.sql")
PROFILE_FILES = {*CHECK_PAIR, "verify_profile.py", "README.md"}
PROFILE_FUNCTIONS = (
    "guard_handoff_award", "guard_handoff_invoice", "handoff_statement_lock", "workspaces_require_iana_time_zone",
)
MIGRATIONS = (
    ("20261215000100", "measure_claim_decision_custody", "f86b09ff07ddfe7805f592b0ffc37e3aba4893e5d2a180823331ec1d3111c336"),
    ("20261215000200", "measure_allocation_cap_custody", "b019332389ff526e8269b2e6366a084b9016d343f2a1a1461abeadde69eb913d"),
    ("20261215000300", "award_workspace_payment_dates", "720cb75df3c352ddf22196ccef998e73123f0bfa529d395dd2cd47cb6a443a3c"),
)
PACKET_FILES = {
    "README.md", "VERIFICATION.md", "plan.template.json", "postchecks.sql", "allowed_differences.json",
    "prechecks/10-award-calendar.sql", "prechecks/60-live-traffic.sql", "probes/90-award-calendar.sql",
}
PRECHECK_LABELS = {
    "history count", "history newest", "all version and name pairs",
    "function metadata and complete bodies", "function direct and inherited EXECUTE ACL differences",
    "all overload census", "new helper name census", "enabled prior trigger definitions",
    "prior CHECK expressions and enforcement", "seven tables retain enabled unforced RLS",
    "API roles and trusted service bypass", "operator session and current user", "replication role",
    "isolation", "row security setting", "closure command GUC empty", "country fallback entries",
    "distinct fallback names", "complete country fallback map", "PostgreSQL missing fallback names including UTC",
}
SYNTHETIC_TABLES = {
    "auth.users", "public.workspaces", "public.workspace_members", "public.projects",
    "public.funding_opportunities", "public.funding_awards", "public.billing_invoice_records",
    "public.kb_documents", "storage.objects", "storage.buckets", "public.project_milestones",
    "public.funding_award_closure_receipts", "public.funding_award_handoff_revisions",
}
BUCKET_FIXTURE = ("INSERT INTO storage.buckets(id,name,public) "
                  "VALUES ('kb-documents','kb-documents',false);\n")


class RehearsalStopped(RuntimeError):
    """A bounded label safe for the parent receipt and Actions log."""


def _need(ok, label):
    if not ok:
        raise RehearsalStopped(label)


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _json_sha(value):
    return _sha(json.dumps(value, sort_keys=True, separators=(",", ":")).encode())


def input_paths():
    """Return the exact caller-supplied hash-manifest keys, relative to repo."""
    kit = "scripts/ops/hosted-install/"
    names = ("kitcommon.py", "sqllex.py", "restore_copy.py", "run_sql.py", "build_install.py",
             "postverify.py", "rehearse_copy.py", "catalog_keys.sql")
    return sorted([PACKET + "/" + name for name in PACKET_FILES]
                  + [HOSTED + "/" + name for name in PROFILE_FILES]
                  + [kit + name for name in names]
                  + ["openplan/supabase/migrations/" + v + "_" + n + ".sql" for v, n, _ in MIGRATIONS])


def _pinned_inputs(repo, receipt):
    pins = receipt.get("awardPacketPins")
    _need(isinstance(pins, dict) and set(pins) == set(input_paths()), "caller-input-pin-census")
    for name, digest in pins.items():
        path = repo / name
        _need(isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest)
              and path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(repo)
              and not any(parent.is_symlink() for parent in path.parents if parent.is_relative_to(repo))
              and _sha(path.read_bytes()) == digest, "caller-input-pin-mismatch")


def _replace_once(text, old, new):
    _need(text.count(old) == 1, "mutation-anchor")
    return text.replace(old, new, 1)


def _probe_contract(body):
    _need("Current programs writer required" not in body
          and body.count("Current award administrator required") == 1,
          "probe-stale-authority-message")
    for anchor in ("phase := 'service command denies non-authority actor'",
                   "FOREACH actor IN ARRAY ARRAY[member_id,viewer_id,outsider_id]",
                   "FOR lane IN 1..3 LOOP"):
        _need(anchor in body, "probe-authority-coverage")
    _need("close_actor := CASE direction" in body and "'owner' ELSE 'admin' END" in body,
          "probe-owner-admin-positive-coverage")


def _exact_delta(delta):
    expected = {
        "fn:public.reimbursement_workspace_zone(p_workspace uuid)": "added",
        "fn:public.check_award_payment_dates(p_award uuid, p_day date)": "added",
        "fn:public.guard_reimbursement_request_status()": "changed",
        "fn:public.funding_award_closeout_command(p_actor uuid, p_award uuid, p_event text, p_note text, p_calendar_date date, p_reopen_spending_status text)": "changed",
        "fn:public.managed_award_closeout(p_actor uuid, p_award uuid, p_expected uuid, p_event text, p_note text, p_reopen_spending_status text)": "changed",
        "hist:20261215000300": "added",
    }
    _need(isinstance(delta, dict) and set(delta) == set(expected), "six-key-delta-census")
    for name, kind in expected.items():
        change = delta[name]
        _need(isinstance(change, dict) and re.fullmatch(r"[0-9a-f]{32}", change.get("after") or "")
              and ((change.get("before") is None) if kind == "added" else
                   bool(re.fullmatch(r"[0-9a-f]{32}", change.get("before") or "")))
              and change.get("before") != change["after"], "six-key-delta-values")


def _function_definitions(migration, lexer):
    definitions = {}
    for stmt in lexer.split_statements(migration):
        hit = re.search(r"CREATE OR REPLACE FUNCTION public\.([a-z_]+)\(", stmt.text)
        if hit:
            _need(hit.group(1) not in definitions, "mutation-function-census")
            definitions[hit.group(1)] = stmt.text + ("" if stmt.text.rstrip().endswith(";") else ";") + "\n"
    _need(len(definitions) == 5, "mutation-five-functions")
    return definitions


def _behavior_cases(definitions):
    zone = definitions["reimbursement_workspace_zone"]
    status = definitions["guard_reimbursement_request_status"]
    chronology = definitions["check_award_payment_dates"]
    ordinary = definitions["funding_award_closeout_command"]
    managed = definitions["managed_award_closeout"]
    cases = [
        ("baseline", "", None),
        ("harmless", "SET LOCAL application_name = 'award-calendar-harmless';\n", None),
        ("country-fallback", _replace_once(zone, '"JP":"Asia/Tokyo"', '"JP":"UTC"'),
         "workspace resolver precedence and fallback"),
        ("future-payment", _replace_once(status,
            "IF NEW.paid_date > (clock_timestamp() AT TIME ZONE payment_zone)::date THEN", "IF false THEN"),
         "future and pre-invoice payment refusals"),
        ("pre-invoice-payment", _replace_once(status, "OR NEW.paid_date < NEW.invoice_date", "OR false"),
         "future and pre-invoice payment refusals"),
        ("recorded-payment-chronology", _replace_once(chronology, "i.paid_date > p_day", "false"),
         "closeout rejects payment future in changed workspace calendar"),
        ("ordinary-stale-day", _replace_once(ordinary,
            "IF p_calendar_date IS DISTINCT FROM closure_day THEN", "IF false THEN"),
         "ordinary stale workspace-day refusal"),
        ("ordinary-member-close", _replace_once(ordinary, "role IN ('owner', 'admin')", "role IN ('owner', 'admin', 'member')"),
         "service command denies non-authority actor"),
        ("managed-member-close", _replace_once(managed, "role IN ('owner','admin')", "role IN ('owner','admin','member')"),
         "service command denies non-authority actor"),
        ("restored-baseline", "", None),
    ]
    return cases


def _profile_checks(repo, hosted_shape):
    """Reconstruct the fixed profile independently of its offline comparator."""
    variant = repo / HOSTED
    _need({f.relative_to(variant).as_posix() for f in variant.rglob("*") if f.is_file()} == PROFILE_FILES
          and not any(f.is_symlink() for f in variant.rglob("*")), "hosted-profile-inventory")
    for filename in CHECK_PAIR:
        expected = (repo / PACKET / filename).read_bytes()
        for fn in PROFILE_FUNCTIONS:
            start = ("    ('public." + fn + "()',").encode()
            lines = [line for line in expected.splitlines() if line.startswith(start)]
            _need(len(lines) == 1 and lines[0].count(b",false,false)") == 1, "profile-flag-anchor")
            expected = expected.replace(lines[0], lines[0].replace(b",false,false)", b",true,false)"))
        _need(expected == (variant / filename).read_bytes(), "profile-flag-delta")
    return variant if hosted_shape else repo / PACKET


def _catalog_cases(precheck, after, hosted_shape):
    """Faults change only a private restored database inside a rollback probe."""
    metadata = "function metadata and complete bodies"
    acl = "function direct and inherited EXECUTE ACL differences"
    old = "public.funding_award_closeout_command(uuid,uuid,text,text,date,text)"
    helper = "public.reimbursement_workspace_zone(uuid)" if after else old
    cases = [
        ("harmless", "-- Same predicates, different session calendar\nSET LOCAL TimeZone = 'Pacific/Pago_Pago';\n", set()),
        ("history-name", "UPDATE supabase_migrations.schema_migrations SET name=name||'_synthetic' WHERE version=(SELECT min(version) FROM supabase_migrations.schema_migrations);\n", {"all version and name pairs"}),
        ("history-missing", "DELETE FROM supabase_migrations.schema_migrations WHERE version=(SELECT min(version) FROM supabase_migrations.schema_migrations);\n", {"history count", "all version and name pairs"}),
        ("definer", "ALTER FUNCTION " + old + " SECURITY DEFINER;\n", {metadata}),
        ("search-path", "ALTER FUNCTION " + old + " SET search_path = public;\n", {metadata}),
        ("client-execute", "GRANT EXECUTE ON FUNCTION " + helper + " TO authenticated;\n", {acl}),
        ("public-execute", "GRANT EXECUTE ON FUNCTION " + helper + " TO PUBLIC;\n", {acl}),
        ("service-execute", "REVOKE EXECUTE ON FUNCTION " + helper + " FROM service_role;\n", {acl}),
        ("overload", "CREATE FUNCTION public.managed_award_closeout(p_synthetic integer) RETURNS integer LANGUAGE sql AS 'SELECT 1';\n", {"all overload census"}),
        ("rls-disabled", "ALTER TABLE public.billing_invoice_records DISABLE ROW LEVEL SECURITY;\n", {"seven tables retain enabled unforced RLS"}),
        ("rls-forced", "ALTER TABLE public.billing_invoice_records FORCE ROW LEVEL SECURITY;\n", {"seven tables retain enabled unforced RLS"}),
        ("row-security-setting", "SET LOCAL row_security = off;\n", {"row security setting"}),
        ("closure-guc", "DO $guc$ BEGIN PERFORM pg_catalog.set_config('openplan.award_closure_command','synthetic',true); END $guc$;\n", {"closure command GUC empty"}),
    ]
    for name in PROFILE_FUNCTIONS:
        signature = "public." + name + "()"
        if hosted_shape:
            cases.append(("missing-service-" + name,
                          "REVOKE EXECUTE ON FUNCTION " + signature + " FROM service_role;\n", {acl}))
        else:
            cases.append(("unexpected-service-" + name,
                          "GRANT EXECUTE ON FUNCTION " + signature + " TO service_role;\n", {acl}))
        for role in ("authenticated", "anon", "PUBLIC", "service_role WITH GRANT OPTION"):
            cases.append(("extra-" + role.split()[0] + "-" + name,
                          "GRANT EXECUTE ON FUNCTION " + signature + " TO " + role + ";\n", {acl}))
    signatures = [old, "public.managed_award_closeout(uuid,uuid,uuid,text,text,text)",
                  "public.guard_reimbursement_request_status()"]
    if after:
        signatures.extend(["public.reimbursement_workspace_zone(uuid)",
                           "public.check_award_payment_dates(uuid,date)"])
    for index, signature in enumerate(signatures):
        # Preserve behavior and metadata while changing a complete-body hash.
        # The exact deparser delimiter is checked before any replacement.
        prefix = ("DO $body_fault$ DECLARE definition text; opener text := 'AS $function$'; BEGIN\n"
                  "definition := pg_catalog.pg_get_functiondef('" + signature + "'::regprocedure);\n"
                  "IF (length(definition)-length(replace(definition,opener,'')))/length(opener) <> 1 "
                  "THEN RAISE EXCEPTION 'Body mutation delimiter differs'; END IF;\n"
                  "EXECUTE replace(definition,opener,opener||E'\\n-- synthetic body pin fault\\n');\n"
                  "END $body_fault$;\n")
        cases.append(("body-pin-" + str(index), prefix, {metadata}))
    # Parse only the two literal fixture censuses; exact counts refuse source drift.
    triggers = precheck.split("expected_triggers(rel,name,kind,fn,cols) AS (VALUES", 1)[1].split(
        "), trigger_differences AS", 1)[0]
    constraints = precheck.split("expected_constraints(rel,name,expression) AS (VALUES", 1)[1].split(
        "), constraint_differences AS", 1)[0]
    for kind, fragment in (("trigger", triggers), ("check", constraints)):
        pairs = re.findall(r"\('([a-z_.]+)','([a-z_]+)'", fragment)
        _need(len(pairs) == 9 and len(set(pairs)) == 9, "catalog-control-census")
        for index, (table, name) in enumerate(pairs):
            if kind == "trigger":
                prefix = "ALTER TABLE " + table + " DISABLE TRIGGER " + name + ";\n"
                failed = "enabled prior trigger definitions"
            else:
                prefix = ("ALTER TABLE " + table + " DROP CONSTRAINT " + name + ";\n"
                          "ALTER TABLE " + table + " ADD CONSTRAINT " + name + " CHECK (true);\n")
                failed = "prior CHECK expressions and enforcement"
            cases.append((kind + "-" + str(index), prefix, {failed}))
    return cases


def _history(installed, expected):
    _need(installed.splitlines() == expected, "migration-history-identity")
    return _sha("\n".join(expected).encode())


def _precheck_rows(text):
    rows = [line.split("|") for line in text.strip().splitlines()]
    _need(len(rows) == len(PRECHECK_LABELS) and all(len(row) == 4 for row in rows), "precheck-shape")
    _need({row[0] for row in rows} == PRECHECK_LABELS, "precheck-labels")
    _need(all(expected == actual and result == "pass" for _, expected, actual, result in rows), "precheck-failed")
    return len(rows)


def _probe_outcome(code, envelope, phase, sentinel):
    tail = envelope.get("stderrTail", "")
    _need(envelope.get("exitCode") == 3 and "ERROR:" in tail and "FATAL:" not in tail
          and "connection to server was lost" not in tail, "probe-transaction-ending")
    if phase is None:
        _need(code == 0 and envelope.get("status") == "probe-complete"
              and sentinel in tail and "AWARD CALENDAR PROBE FAILED" not in tail, "probe-baseline")
    else:
        marker = "AWARD CALENDAR PROBE FAILED at " + phase + " (SQLSTATE P0001); no behavior pass"
        _need(code == 1 and envelope.get("status") == "probe-failed" and marker in tail
              and sentinel not in tail, "probe-wrong-failure-phase")


def _role_flags(roles):
    _need(all(isinstance(name, str) and re.fullmatch(r"[a-zA-Z0-9_]+", name)
              and isinstance(flags, list) and len(flags) == 7
              and all(type(flag) is bool for flag in flags) for name, flags in roles.items()), "role-shape")
    _need({"postgres", "supabase_admin", "anon", "authenticated", "service_role"} <= roles.keys(), "roles-missing")
    _need(not roles["postgres"][0] and roles["postgres"][4]
          and roles["supabase_admin"][0] and roles["supabase_admin"][4], "operator-role-flags")
    for name in ("anon", "authenticated", "service_role"):
        flags = roles[name]
        _need(not any(flags[i] for i in (0, 2, 3, 4, 5))
              and flags[6] == (name == "service_role"), "caller-role-flags")


def _restored_roles(roles, copy_roles, created):
    # The kit deliberately gives an absent service identity NOLOGIN and never copies a password.
    # Only this specific built-in, when created by this restore, needs that narrowing here.
    expected = dict(roles)
    name = "supabase_functions_admin"
    if name in created:
        _need(roles.get(name) == [False, False, True, False, True, False, False], "function-admin-source-flags")
        expected[name] = [False, False, True, False, False, False, False]
    _need(copy_roles == expected, "restored-role-flags")


def _boundary(repo, checks, output, receipt):
    _need(sys.platform == "linux" and sys.version_info[:2] == (3, 12), "python-linux-boundary")
    expected = {
        "GITHUB_ACTIONS": "true", "GITHUB_REPOSITORY": "nfredmond/openplan",
        "GITHUB_REF": "refs/heads/work/rehearsal-runner-20261213",
        "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_ACTOR": "nfredmond", "SCOPE": "awardsql",
    }
    _need(all(os.environ.get(key) == value for key, value in expected.items()), "manual-operator-boundary")
    _need(all(re.fullmatch(r"[0-9]{1,20}", os.environ.get(key, ""))
              for key in ("GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT")), "run-identity")
    _need(receipt.get("acceptanceClaim") is False and receipt.get("model") is None
          and receipt.get("operator") == os.environ.get("GITHUB_SHA")
          and re.fullmatch(r"[0-9a-f]{40}", receipt.get("operator", ""))
          and re.fullmatch(r"[0-9a-f]{40}", receipt.get("app", ""))
          and re.fullmatch(r"[0-9a-f]{40}", receipt.get("tree", "")), "receipt-pin-boundary")
    _need(checks == Path(__file__).resolve().parent and repo == checks.parent / "application"
          and output == checks.parent / "evidence", "operator-path-boundary")
    _need(output.is_dir() and not (output.stat().st_mode & 0o077), "protected-evidence-boundary")
    _need(not any(os.environ.get(key) for key in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "PGSERVICE", "PGHOST")),
          "remote-client-settings")
    stack_config = tomllib.loads((checks / "stack/supabase/config.toml").read_text())
    _need(stack_config.get("project_id") == PROJECT and stack_config.get("db", {}).get("port") == 58592,
          "stack-config-identity")


def rehearse(repo, checks, output, receipt, record, require):
    """Use two fresh schema-only copies and keep both independent results."""
    standard = _rehearse_profile(repo, checks, output, receipt, record, require, hosted_shape=False)
    variant = _rehearse_profile(repo, checks, output, receipt, record, require, hosted_shape=True)
    require(standard["profile"] == "owner-only" and variant["profile"] == "service-execute"
            and standard["complete"] and variant["complete"]
            and standard["profileSetup"]["changed"] == 0 and variant["profileSetup"]["changed"] == 4
            and standard["deltaKeys"] == variant["deltaKeys"]
            and standard["historyBeforeSha256"] == variant["historyBeforeSha256"]
            and standard["historyAfterSha256"] == variant["historyAfterSha256"]
            and standard["physicalRollback"] == variant["physicalRollback"],
            "two calendar profiles")
    receipt["bothProfilesChecked"] = True
    return standard


def _rehearse_profile(repo, checks, output, receipt, record, require, *, hosted_shape):
    """Leave each profile in a separate receipt and output file.

    The clean source pin comes from the parent receipt, not a moving branch.
    All kit operations use CopyTarget after network-free restore. Exceptions
    are replaced by fixed stage labels so SQL, paths and library error text
    cannot reach the parent's error reporter.
    """
    repo, checks, output = (Path(path).resolve() for path in (repo, checks, output))
    stage = "invocation"
    result = dict(complete=False, acceptanceClaim=False, controls=[], blindSpots=[
        "sequential-synthetic-sql", "no-http-or-browser", "no-concurrency-evidence",
        "no-hosted-permission-or-history-reconciliation", "no-storage-recovery",
        "no-sequence-or-nontransactional-rollback-claim",
    ])
    old_umask = None
    try:
        _boundary(repo, checks, output, receipt)
        old_umask = os.umask(0o077)
        result["profile"] = "service-execute" if hosted_shape else "owner-only"
        receipt["awardServiceSql" if hosted_shape else "awardsql"] = result
        env = {key: os.environ[key] for key in ("PATH", "HOME", "USER", "LANG", "TMPDIR", "XDG_RUNTIME_DIR") if key in os.environ}
        env.update(CI="true", TZ="UTC", PYTHONDONTWRITEBYTECODE="1")

        def command(*args, data=None, timeout=95):
            completed = sp.run([str(arg) for arg in args], input=data, capture_output=True,
                               env=env, cwd=repo, timeout=timeout)
            _need(completed.returncode == 0, "local-command-failed")
            return completed.stdout

        def git(*args):
            return command("git", "--no-optional-locks", "-C", repo, *args).decode().strip()

        def source_identity():
            _need(git("rev-parse", "HEAD") == receipt["app"]
                  and git("rev-parse", "HEAD^{tree}") == receipt["tree"]
                  and not git("status", "--porcelain", "--untracked-files=all"), "clean-pinned-source")

        stage = "source"
        source_identity()
        _need(not any(path for path in (repo / "openplan").glob(".env*")
                      if not path.name.endswith(".example")), "environment-files")
        _pinned_inputs(repo, receipt)
        _need(command("docker", "context", "show").decode().strip() == "default", "docker-context")
        endpoint = json.loads(command("docker", "context", "inspect", "default", "--format", "{{json .Endpoints.docker.Host}}"))
        _need(endpoint == "unix:///var/run/docker.sock", "docker-local-socket")
        migration_dir = repo / "openplan/supabase/migrations"
        expected = sorted(path.stem for path in migration_dir.glob("*.sql"))
        _need(all(path.is_file() and not path.is_symlink() for path in migration_dir.glob("*.sql")), "migration-file-kind")

        _need(len(expected) == 462 and len({name[:14] for name in expected}) == 462
              and all(re.fullmatch(r"[0-9]{14}_[a-z0-9_]+", name) for name in expected)
              and expected[-4].startswith("20261212022752_"), "source-migration-set")
        _need(expected[-3:] == [version + "_" + name for version, name, _ in MIGRATIONS], "source-latest-versions")
        for version, name, digest in MIGRATIONS:
            _need(_sha((migration_dir / (version + "_" + name + ".sql")).read_bytes()) == digest, "source-migration-hash")
        packet = repo / PACKET
        profile = _profile_checks(repo, hosted_shape)
        result["checkHashes"] = {key: _sha((profile / key).read_bytes()) for key in CHECK_PAIR}
        files = {path.relative_to(packet).as_posix() for path in packet.rglob("*") if path.is_file()}
        _need(files == PACKET_FILES and not any(path.is_symlink() for path in packet.rglob("*")), "eight-file-packet")
        _need(json.loads((packet / "allowed_differences.json").read_bytes()) == {"allowed": []}, "no-difference-waivers")
        result["source"] = dict(commit=receipt["app"], tree=receipt["tree"], migrationCount=462,
                                packetFiles=len(files), packetSha256=_json_sha({name: _sha((packet / name).read_bytes()) for name in sorted(files)}))
        _probe_contract((packet / "probes/90-award-calendar.sql").read_text())
        kit = repo / "scripts/ops/hosted-install"
        module_names = ("kitcommon", "sqllex", "restore_copy", "run_sql", "build_install", "postverify")
        # Refuse a previously imported kit from another checkout.
        for name in module_names:
            if name in sys.modules:
                _need(Path(sys.modules[name].__file__).resolve().parent == kit, "kit-import-identity")
        sys.path.insert(0, str(kit))
        sys.dont_write_bytecode = True
        try:
            kc, lex, rc, sql, builder, postverify = [importlib.import_module(name) for name in module_names]
        finally:
            sys.path.remove(str(kit))

        # Inspect only these projections. Config.Env contains credentials.
        projection = ('{"id":{{json .Id}},"name":{{json .Name}},"running":{{json .State.Running}},'
                      '"image":{{json .Config.Image}},"imageId":{{json .Image}},'
                      '"labels":{{json .Config.Labels}},"ports":{{json .NetworkSettings.Ports}}}')

        def inspect_source():
            info = json.loads(command("docker", "inspect", "--format", projection, SOURCE))
            image_name = info["image"]
            result["sourceChecks"] = dict(name=info["name"] == "/" + SOURCE, running=info["running"] is True,
                project=info["labels"].get("com.supabase.cli.project") == PROJECT,
                image=image_name if re.fullmatch(r"(?:[a-z0-9./_-]+/)?supabase/postgres:\d+(?:\.\d+){2,4}", image_name) else "unrecognized",
                imageTagMatches=image_name==IMAGE, imageDigest=_sha(image_name.encode()),
                loopback=all(binding["HostIp"] in ("127.0.0.1", "::1") and binding["HostPort"]=="58592"
                             for binding in (info["ports"].get("5432/tcp") or [{}]) if "HostIp" in binding))
            _need(info["name"] == "/" + SOURCE and info["running"] is True
                  and info["image"] == IMAGE
                  and info["labels"].get("com.supabase.cli.project") == PROJECT, "source-container-identity")
            ports = info["ports"]
            _need({key for key, val in ports.items() if val} == {"5432/tcp"} and ports["5432/tcp"]
                  and all(binding["HostIp"] in ("127.0.0.1", "::1") and binding["HostPort"] == "58592"
                          for binding in ports["5432/tcp"]), "source-loopback-only")
            return info

        source_info = inspect_source()

        def source_read(body):
            lex.check_read_only(body, label="source-read")
            return command("docker", "exec", "-i", SOURCE, "psql", "-XqAt", "-U", "postgres", "-d", "postgres",
                           "-v", "ON_ERROR_STOP=1", "-f", "-",
                           data=("BEGIN READ ONLY;\n" + kc.TIMEOUTS + body + "\nCOMMIT;\n").encode()).decode().strip()

        history_sql = "SELECT version || '_' || coalesce(name,'') FROM supabase_migrations.schema_migrations ORDER BY version;"
        roles_sql = ("SELECT json_object_agg(rolname,json_build_array(rolsuper,rolinherit,rolcreaterole,"
                     "rolcreatedb,rolcanlogin,rolreplication,rolbypassrls)) FROM pg_catalog.pg_roles WHERE rolname !~ '^pg_';")
        source_history = source_read(history_sql)
        result["historyBeforeSha256"] = _history(source_history, expected[:-1])
        roles = json.loads(source_read(roles_sql))
        _role_flags(roles)
        result["sourceRoleFlagsSha256"] = _json_sha(roles)
        _need(source_read("SELECT count(*) FROM auth.users; SELECT count(*) FROM public.workspaces;") == "0\n0", "fresh-source-stack")
        server = source_read("SHOW server_version;")
        _need(rc.major_minor(server) == "17.11", "source-postgres-image-version")
        record("Verified award calendar SQL source boundary")

        stage = "restore"
        started = time.monotonic()
        # Temporary kit output is not an Actions artifact. Its parent is outside
        # evidence, and TemporaryDirectory removes files even after a refusal.
        with tempfile.TemporaryDirectory(prefix="openplan-awardsql-") as scratch:
            private = Path(scratch)
            _need(not private.is_relative_to(output), "internal-output-boundary")
            capture = private / "schema-only"
            capture.mkdir()
            # pg_dump runs in the source's installed matching Supabase image.
            dump = command("docker", "exec", SOURCE, "pg_dump", "-U", "postgres", "--schema-only",
                           "--lock-wait-timeout=750ms", "-Fc", "postgres")
            _need(dump[:5] == b"PGDMP", "schema-dump-format")
            (capture / "database.dump").write_bytes(dump)
            result["schemaDump"] = dict(bytes=len(dump), sha256=_sha(dump))
            (capture / "manifest.json").write_text(json.dumps(dict(developmentSchemaOnly=True,
                database=dict(serverVersion=server, sha256=_sha(dump)))))
            role_values = {"role:" + name: json.dumps(flags) for name, flags in roles.items()}
            role_path = private / "source-roles.json"
            role_path.write_text(json.dumps(dict(developmentSchemaOnly=True, result=dict(
                map={key: _sha(value.encode()) for key, value in role_values.items()}, roleValues=role_values))))
            name = ("openplan-install-copy-awardsql-" + os.environ["GITHUB_RUN_ID"] + "-"
                    + os.environ["GITHUB_RUN_ATTEMPT"] + ("-service" if hosted_shape else "-owner"))
            # Match the exact local image ID as well as the image tag. Docker run
            # may use its normal public pull only when the matching tag is absent.
            local_image_id = command("docker", "image", "inspect", IMAGE, "--format", "{{.Id}}").decode().strip()
            _need(local_image_id == source_info["imageId"], "installed-image-drift")
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                restored = rc.restore(argparse.Namespace(capture=str(capture), image=IMAGE, name=name,
                    source_catalog=str(role_path), evidence=str(private / "restore")))
            _need(restored["restoreExit"] == 0, "schema-restore")
            target = sql.CopyTarget(name)
            _need(command("docker", "inspect", name, "--format", "{{.Image}}").decode().strip() == local_image_id,
                  "restored-image-identity")
            listing = rc.in_container(name, "pg_restore -l /tmp/capture.dump").stdout
            _need(" TABLE DATA " not in listing and " SEQUENCE SET " not in listing, "schema-only-archive")
            history_dump = command("docker", "exec", SOURCE, "pg_dump", "-U", "postgres", "--data-only",
                                   "--table=supabase_migrations.schema_migrations", "--lock-wait-timeout=750ms", "postgres")
            _need(b"COPY supabase_migrations.schema_migrations" in history_dump, "history-export")
            replay = rc.in_container(name, "psql -XqAt -U supabase_admin -d restore_target -v ON_ERROR_STOP=1 -f -",
                                     input_text=history_dump.decode(), check=False)
            _need(replay.returncode == 0, "history-replay")

            def read(body):
                lex.check_read_only(body, label="copy-read")
                # Check copy network and label again before each direct read.
                sql.CopyTarget(name)
                code, stdout, stderr, _ = sql.run_psql(target, sql.read_wrapper(body), commit=True)
                _need(code == 0 and "ERROR:" not in stderr, "copy-read-failed")
                return stdout.strip()

            _history(read(history_sql), expected[:-1])
            copy_roles = json.loads(read(roles_sql))
            _role_flags(copy_roles)
            # Compare only role names from this synthetic image and boolean attributes, never login data.
            result["roleDifferences"] = {name: [roles.get(name), copy_roles.get(name)]
                for name in sorted(set(roles) | set(copy_roles)) if roles.get(name) != copy_roles.get(name)}
            result["sourcePgVersion"] = rc.major_minor(server)
            result["restore"] = dict(exit=0, seconds=round(time.monotonic() - started, 3),
                tocEntries=restored["tocEntries"], rolesCreated=len(restored["rolesCreated"]),
                eventTriggers=len(restored["eventTriggers"]), image=IMAGE)

            def execute(mode, file=None, bundle=None):
                sql.CopyTarget(name)
                args = argparse.Namespace(mode=mode, out=str(private / "sql"), var=[],
                    file=str(file) if file else None, bundle=str(bundle) if bundle else None, rtt=None, rehearsed=None)
                with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    return sql.execute(args, target)

            def catalog():
                code, envelope = execute("catalog")
                _need(code == 0 and envelope["status"] == "read"
                      and kc.map_digest(envelope["result"]["map"]) == envelope["result"]["digest"], "catalog-read")
                return envelope

            def counts():
                relations = read("SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname) FROM pg_catalog.pg_class c "
                    "JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth','storage') "
                    "AND c.relkind IN ('r','p') ORDER BY 1;").splitlines()
                _need(len(relations) > 100 and len(relations) == len(set(relations))
                      and all(re.fullmatch(r'(?:[a-z0-9_]+|"[a-zA-Z0-9_]+")\.(?:[a-z0-9_]+|"[a-zA-Z0-9_]+")', rel)
                              for rel in relations), "physical-row-coverage")
                body = " UNION ALL ".join("SELECT " + kc.sql_literal(rel) + " AS relation, count(*) AS n FROM " + rel for rel in relations)
                data = json.loads(read("SELECT json_object_agg(relation,n) FROM (" + body + ") counts;"))
                _need(set(data) == set(relations) and all(type(n) is int and n >= 0 for n in data.values()), "physical-count-shape")
                # Extensions can initialize reference rows, such as spatial_ref_sys.
                # Keep their baseline counts and require every probe fixture table empty.
                _need(SYNTHETIC_TABLES <= data.keys() and all(data[table] == 0 for table in SYNTHETIC_TABLES), "synthetic-rows-remain")
                return data

            def restored_after(snapshot, history, row_counts):
                # Always inspect rollback before interpreting an expected error.
                _need(catalog()["result"] == snapshot and counts() == row_counts,
                      "control-rollback-incomplete")
                _history(read(history_sql), history)

            def catalog_controls(after):
                context = "after" if after else "before"
                snapshot = catalog()["result"]
                history = expected if after else expected[:-1]
                row_counts = counts()
                pre_body = (profile / "prechecks/10-award-calendar.sql").read_text()
                post_body = (profile / "postchecks.sql").read_text()
                cases = _catalog_cases(pre_body, after, hosted_shape)
                for label, prefix, failures in cases:
                    result["activeControl"] = context + "-" + label
                    path = private / (context + "-" + label + ".sql")
                    # SET LOCAL search_path reproduces read-mode deparsing;
                    # postchecks keep the actual install entry search path.
                    search = "" if after else (
                        "DO $path$ BEGIN PERFORM pg_catalog.set_config('search_path','pg_catalog, pg_temp',true); END $path$;\n")
                    path.write_text(prefix + search + (post_body if after else first.text) + "\nROLLBACK;\n")
                    code, envelope = execute("probe", path)
                    restored_after(snapshot, history, row_counts)
                    if not after:
                        _probe_outcome(code, envelope, None, kc.PROBE_SENTINEL)
                        # GUC mutation uses a DO block below so it emits no extra row.
                        fields = [line.split("|") for line in
                                  (private / "sql" / envelope["output"]).read_text().strip().splitlines()]
                        _need(len(fields) == 20 and all(len(row) == 4 for row in fields)
                              and {row[0] for row in fields} == PRECHECK_LABELS, "mutated-precheck-census")
                        actual = {key for key, want, got, outcome in fields if want != got and outcome == "fail"}
                        if actual != failures:
                            result["catalogMismatch"]=dict(observed=sorted(actual),expected=sorted(failures))
                        _need(actual == failures and all(
                            (want == got and outcome == "pass") or (want != got and outcome == "fail")
                            for key, want, got, outcome in fields), "mutated-precheck-reason")
                    elif failures:
                        tail = envelope.get("stderrTail", "")
                        marker = "Award calendar installation checks differ: " + ", ".join(sorted(failures))
                        reason = re.search(r"ERROR:\s+Award calendar installation checks differ: ([^\n\r]*)", tail)
                        if reason and reason.group(0).split("ERROR:", 1)[1].strip() != marker:
                            result["catalogMismatch"]=dict(observed=[s for s in PRECHECK_LABELS if s in reason[1]],expected=sorted(failures))
                        _need(code == 1 and envelope.get("status") == "probe-failed"
                              and envelope.get("exitCode") == 3 and "ERROR:" in tail
                              and reason and reason.group(0).split("ERROR:", 1)[1].strip() == marker
                              and kc.PROBE_SENTINEL not in tail
                              and "FATAL:" not in tail and "connection to server was lost" not in tail,
                              "mutated-postcheck-reason")
                    else:
                        _probe_outcome(code, envelope, None, kc.PROBE_SENTINEL)
                    result.setdefault("catalogControls", []).append(dict(
                        when=context, case=label, expectedFailures=sorted(failures), passed=True,
                        sha256=_sha(path.read_bytes()), catalogRestored=True, syntheticRows=0))
                    record("Verified award catalog control " + context + "-" + label)
                _need(len(cases) == (56 if after else 54), "catalog-controls-complete")
                record("Verified award catalog controls " + context + " installation")

            def probe_controls():
                body = (packet / "probes/90-award-calendar.sql").read_text()
                _probe_contract(body)
                lex.prepare_probe(body, label="award-probe")
                migration = (migration_dir / (MIGRATIONS[-1][0] + "_" + MIGRATIONS[-1][1] + ".sql")).read_text()
                cases = _behavior_cases(_function_definitions(migration, lex))
                for label, prefix, phase in cases:
                    result["activeControl"] = "behavior-" + label
                    traffic()
                    _need(catalog()["result"] == final_catalog["result"] and counts() == baseline_counts,
                          "control-baseline-drift")
                    path = private / ("behavior-" + label + ".sql")
                    # A harmless note change exercises real writes while preserving
                    # financial values and the independently checked actor/day.
                    candidate = body.replace("Synthetic closeout", "Synthetic reviewed closeout") if label == "harmless" else body
                    # A schema-only capture omits migration-seeded bucket rows.
                    # Supply only this invented bucket in the same rollback
                    # transaction. No grant or trigger is bypassed for setup.
                    path.write_text(prefix + BUCKET_FIXTURE + candidate)
                    code, envelope = execute("probe", path)
                    restored_after(final_catalog["result"], expected, baseline_counts)
                    fault = re.search(r"AWARD CALENDAR PROBE FAILED at ([a-zA-Z0-9 -]+) \(SQLSTATE ([0-9A-Z]{5})", envelope.get("stderrTail", ""))
                    if fault and (fault[1]!=phase or fault[2]!="P0001") and "phase := '"+fault[1]+"'" in body:
                        result["probeMismatch"]=dict(phase=fault[1],sqlstate=fault[2])
                    _probe_outcome(code, envelope, phase, kc.PROBE_SENTINEL)
                    result["controls"].append(dict(label=label, expected="rejected" if phase else "complete",
                        phase=phase or "completion-sentinel", exit=envelope["exitCode"], elapsedMs=envelope["elapsedMs"],
                        passed=True, catalogRestored=True, syntheticRows=0, checkedTables=len(baseline_counts),
                        sha256=_sha(path.read_bytes())))
                    record("Verified award calendar SQL control " + label)
                _need(len(result["controls"]) == len(cases) == 10, "behavior-controls-complete")
                result.pop("activeControl", None)

            baseline_counts = counts()
            stage = "profile-setup"
            # Both databases start with the same owner-only predecessor.
            # Only this empty, labeled, disconnected synthetic restore may get fixture grants.
            original = lex.check_read_only((packet / CHECK_PAIR[0]).read_text(), label="owner-only")[0]
            _need(_precheck_rows(read(original.text)) == 20, "owner-only-start")
            initial = catalog()["result"]["map"]
            fixture_keys = {"fn:public." + fn + "()" for fn in PROFILE_FUNCTIONS}
            _need(fixture_keys <= initial.keys(), "profile-function-census")
            if hosted_shape:
                _need(sql.CopyTarget(name).describe() == target.describe() == "copy:" + name
                      and name.endswith("-service") and target.kind == "copy" and target.database == "restore_target"
                      and counts() == baseline_counts and all(baseline_counts[k] == 0 for k in SYNTHETIC_TABLES),
                      "synthetic-fixture-boundary")
                setup_sql = kc.TIMEOUTS + "\n" + "".join(
                    "GRANT EXECUTE ON FUNCTION public." + fn + "() TO service_role;\n" for fn in PROFILE_FUNCTIONS)
                code, _, diagnostic, _ = sql.run_psql(target, setup_sql, commit=True)
                _need(code == 0 and not diagnostic.strip(), "service-fixture-install")
            configured = catalog()["result"]["map"]
            changed = {key for key in initial if initial[key] != configured.get(key)}
            _need(initial.keys() == configured.keys() and changed == (fixture_keys if hosted_shape else set())
                  and counts() == baseline_counts, "fixture-delta")
            _history(read(history_sql), expected[:-1])
            # In both directions the opposite profile must fail for exactly four ACLs.
            other = packet if hosted_shape else repo / HOSTED
            wrong = lex.check_read_only((other / CHECK_PAIR[0]).read_text(), label="inverse-profile")[0]
            rows = [row.split("|") for row in read(wrong.text).splitlines()]
            label = "function direct and inherited EXECUTE ACL differences"
            _need(len(rows) == 20 and {r[0] for r in rows} == PRECHECK_LABELS
                  and [r for r in rows if r[0] == label] == [[label, "0", "4", "fail"]]
                  and all(a == b and state == "pass" for key, a, b, state in rows if key != label),
                  "inverse-profile-must-fail")
            result["profileSetup"] = dict(changed=len(changed), keys=sorted(changed), inverseAclFailures=4,
                                          before=_json_sha(initial), after=_json_sha(configured))
            record("Verified isolated calendar permission profile " + result["profile"])
            stage = "prechecks"
            code, pre = execute("read", profile / "prechecks/10-award-calendar.sql")
            _need(code == 0 and pre["status"] == "read", "packet-precheck-read")
            # Only the first result table supplies pass/fail criteria. The kit's
            # headerless output cannot otherwise distinguish aggregate context.
            first = lex.check_read_only((profile / "prechecks/10-award-calendar.sql").read_text(), label="prechecks")[0]
            values = read(first.text)
            result["failedPrerequisites"] = [row[0] for line in values.splitlines() if len(row := line.split("|")) == 4
                                             and row[0] in PRECHECK_LABELS and row[3] == "fail"]
            if result["failedPrerequisites"]:
                # These are the packet's own definitions on an empty synthetic copy.
                # Never include application rows, operator identifiers or SQL errors.
                focus = first.text.split("), checks AS (", 1)
                _need(len(focus)==2, "prerequisite-diagnostic-frame")
                metadata = read(focus[0] + """)
                  SELECT json_build_object(
                      'functions', (SELECT array_agg(signature) FROM actual_functions WHERE metadata_differs),
                      'rights', (SELECT array_agg(signature) FROM function_acl_differences),
                      'triggers', (SELECT array_agg(name) FROM trigger_differences),
                      'constraints', (SELECT json_object_agg(d.name, pg_catalog.pg_get_expr(c.conbin,c.conrelid,false))
                         FROM constraint_differences d JOIN expected_constraints e ON d.name=e.name
                         LEFT JOIN pg_catalog.pg_constraint c ON c.conrelid=e.rel::regclass AND c.conname=d.name)
                  );""")
                result["prerequisiteNames"] = json.loads(metadata)
                acl_focus = """SELECT json_object_agg(f.signature,json_build_object(
                 'direct', (SELECT json_agg(json_build_array(coalesce(grantee.rolname::text,'PUBLIC'), grantor.rolname, a.is_grantable, a.privilege_type) ORDER BY a.grantee)
                    FROM pg_catalog.aclexplode(coalesce(f.proacl,pg_catalog.acldefault('f',f.proowner))) a
                    LEFT JOIN pg_catalog.pg_roles grantee ON grantee.oid=a.grantee
                    LEFT JOIN pg_catalog.pg_roles grantor ON grantor.oid=a.grantor),
                 'service',has_function_privilege('service_role',f.oid,'EXECUTE'),
                 'anon',has_function_privilege('anon',f.oid,'EXECUTE'),
                 'auth',has_function_privilege('authenticated',f.oid,'EXECUTE')))
                 FROM actual_functions f JOIN function_acl_differences d ON d.signature=f.signature;"""
                for target_label, inspect in [('source',source_read),('copy',read)]:
                    result[target_label+'GrantDifferences'] = json.loads(inspect(focus[0]+") "+acl_focus))
            result["prechecksPassed"] = _precheck_rows(values)
            _restored_roles(roles, copy_roles, restored["rolesCreated"])

            stage = "catalog-prechecks"
            catalog_controls(False)

            def traffic():
                code, envelope = execute("read", packet / "prechecks/60-live-traffic.sql")
                _need(code == 0 and not (private / "sql" / envelope["output"]).read_text().strip(), "copy-traffic-present")

            traffic()
            stage = "rehearsal"
            plan = json.loads((packet / "plan.template.json").read_bytes())
            _need(plan["history"] == dict(count=461, newest="20261215000200")
                  and plan["postchecks"] == "postchecks.sql" and len(plan["files"]) == 1, "packet-plan-shape")
            plan.update(window="synthetic-awardsql-" + os.environ["GITHUB_RUN_ID"], purpose="rehearsal",
                        capture=dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ"), historyStatements="whole-file")
            for item, (version, short, digest) in zip(plan["files"], MIGRATIONS[-1:], strict=True):
                _need(item["version"] == version and item["name"] == short and item["sha256"] == digest
                      and item["path"] == "openplan/supabase/migrations/" + version + "_" + short + ".sql"
                      and item["selfWrapped"] is False, "packet-plan-migration")
                item["commit"] = receipt["app"]
            (private / "postchecks.sql").write_bytes((profile / "postchecks.sql").read_bytes())
            plan_path = private / "plan.json"
            plan_path.write_text(json.dumps(plan, indent=2) + "\n")
            source_identity()
            bundle_dir = private / "bundle"
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                built = builder.build(argparse.Namespace(mode="dryrun", plan=str(plan_path), repo=str(repo),
                    out=str(bundle_dir), pins=None))
            before_dry = catalog()["result"]
            traffic()
            code, dry_envelope = execute("dryrun", bundle=bundle_dir)
            # Check physical rows, full catalog and exact predecessor history
            # before building any install, even if the dry-run status is wrong.
            restored_after(before_dry, expected[:-1], baseline_counts)
            _need(code == 0 and dry_envelope.get("status") == "dry-run-complete"
                  and dry_envelope.get("exitCode") == 3
                  and kc.DRYRUN_SENTINEL in dry_envelope.get("stderrTail", "")
                  and "FATAL:" not in dry_envelope.get("stderrTail", ""), "kit-dryrun-completion")
            dry = dry_envelope["result"]
            _need(dry["before"] == before_dry["map"], "dryrun-before-map")
            _exact_delta(dry["delta"])
            result.update(digestUnchanged=True, historyAfterDryRun=461,
                dryrunSha256=built["dryrunSha256"], dryRunMs=dry_envelope["elapsedMs"],
                dryRunLockMs=dry_envelope["lockHeldMs"], changedKeys=len(dry["delta"]))
            pins_path = private / "dryrun-pins.json"
            pins_path.write_text(json.dumps(dry_envelope))
            stage = "install"
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                installed = builder.build(argparse.Namespace(mode="install", plan=str(plan_path), repo=str(repo),
                    out=str(bundle_dir), pins=str(pins_path)))
            kc.write_new(bundle_dir / "GO.json", json.dumps(dict(capture=plan["capture"],
                installSha256=installed["installSha256"], target="copy")))
            traffic()
            code, install_envelope = execute("install", bundle=bundle_dir)
            # Read once after any result. Never resend an uncertain install.
            final_catalog = catalog()
            _need(code == 0 and install_envelope.get("status") == "installed"
                  and install_envelope.get("exitCode") == 0
                  and not install_envelope.get("lockOverLimit"), "kit-install-completion")
            verification = postverify.check(dry_envelope, final_catalog)
            _need(verification["pass"] and verification["changedKeysChecked"] == 6, "kit-postverification")
            _need(postverify.expected_after(dry) == final_catalog["result"]["map"], "full-after-catalog")
            result.update(installSha256=installed["installSha256"], installMs=install_envelope["elapsedMs"],
                installLockMs=install_envelope["lockHeldMs"], postverifySha256=verification["postverifySha256"],
                historyAfterInstall=462, dryRunPhysicalRollback=True)
            result["historyAfterSha256"] = _history(read(history_sql), expected)
            result["deltaSha256"] = _json_sha(dry["delta"])
            result["deltaKeys"] = sorted(dry["delta"])

            result["finalCatalogSha256"] = _json_sha(final_catalog["result"]["map"])
            _need(counts() == baseline_counts, "install-business-data-change")
            record("Rehearsed award calendar SQL from 461 to 462 on isolated copy")

            stage = "catalog-postchecks"
            catalog_controls(True)
            stage = "probe-controls"
            probe_controls()
            result["physicalRollback"] = dict(tables=len(baseline_counts), syntheticRows=0,
                                              countsSha256=_json_sha(baseline_counts))
            traffic()
            stage = "source-recheck"
            source_identity()
            _pinned_inputs(repo, receipt)
            _need(inspect_source() == source_info and source_read(history_sql) == source_history
                  and json.loads(source_read(roles_sql)) == roles
                  and source_read("SELECT count(*) FROM auth.users; SELECT count(*) FROM public.workspaces;") == "0\n0",
                  "source-stack-changed")
            result.update(complete=True, finalMigrationCount=462, latest="20261215000300")
        stage = "receipt"
        destination = output / ("award-service-packet.json" if hosted_shape else "award-packet.json")
        with destination.open("x", encoding="utf-8") as handle:
            json.dump(result, handle, indent=2)
            handle.write("\n")
        record("Completed isolated award calendar SQL rehearsal")
        require(result["complete"], "award calendar SQL rehearsal incomplete")
        return result
    except Exception as error:
        import traceback
        frame = traceback.extract_tb(error.__traceback__)[-1]
        result.update(complete=False, stoppedAt=stage, errorType=type(error).__name__, stoppedLine=frame.lineno)
        if Path(frame.filename).name in {"run_sql.py", "restore_copy.py", "sqllex.py", "award_packet.py", "rehearse_copy.py", "build_install.py"}:
            result["module"] = Path(frame.filename).name
        if isinstance(error, RehearsalStopped):
            result["stoppedReason"] = str(error)
        # Do not propagate SQL, subprocess arguments, container records or kit
        # error strings. The parent can persist this fixed stage and line.
        raise RehearsalStopped("award-sql-stopped-" + stage) from None
    finally:
        if old_umask is not None:
            os.umask(old_umask)


if __name__ == "__main__":
    raise SystemExit("Import from the isolated operator; direct execution refused")
