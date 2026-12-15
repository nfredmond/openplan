"""Rehearse the measure packet on a synthetic, network-free schema copy.

Only the isolated operator's manual ``SCOPE=measuresql`` run may call
``rehearse(repo, checks, output, receipt, record, require)``. The caller owns
the clean application pin and starts award1212 at 459. This module never
starts, changes or stops that source stack. It leaves the disposable restored
container running. No hosted target, application server or browser is used.

The install kit has no separate schema-only capture command. Following the
finance-schema precedent, pg_dump from the installed image supplies schema
and migration history only to the kit's restore_copy. Raw kit envelopes and
maps remain in a mode-0700 temporary directory, never the artifact directory.

Limits: sequential synthetic SQL, not concurrency, HTTP/RLS integration,
production permissions, historical reconciliation, Storage recovery or v1
acceptance. Counts establish absence of synthetic rows after rollback, not
rollback of sequence values, statistics or other nontransactional effects.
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
PACKET = "docs/ops/hosted-install-windows/20261215-measure-controls"
MIGRATIONS = (
    ("20261215000100", "measure_claim_decision_custody",
     "f86b09ff07ddfe7805f592b0ffc37e3aba4893e5d2a180823331ec1d3111c336"),
    ("20261215000200", "measure_allocation_cap_custody",
     "b019332389ff526e8269b2e6366a084b9016d343f2a1a1461abeadde69eb913d"),
)
PACKET_FILES = {
    "README.md", "plan.template.json", "postchecks.sql", "allowed_differences.json",
    "prechecks/10-measure-custody.sql", "prechecks/60-live-traffic.sql",
    "probes/90-measure-custody.sql",
}
PRECHECK_LABELS = {
    "history count", "history newest", "all predecessor names and versions",
    "planned versions absent", "origin triggers enabled",
    "allocation procedure body signature settings and callers", "one allocation procedure",
    "guard functions absent", "guard triggers absent", "new keys absent",
    "existing period keys", "row security on financial tables",
    "claim and document grant discrepancies", "exact claim and supporting record policies",
}
SYNTHETIC_TABLES = {
    "auth.users", "public.workspaces", "public.workspace_members", "public.programs",
    "public.measure_funds", "public.measure_fund_periods", "public.measure_recipients",
    "public.kb_documents", "public.measure_claims", "public.measure_claim_documents",
    "public.measure_allocation_rules", "public.measure_allocations",
    "public.measure_period_off_the_top", "public.measure_period_reserve",
}
# Mutations never run on the source stack. Each uses a fresh rollback-only copy transaction.
POLICY_LABEL = "exact claim and supporting record policies"
GRANT_LABEL = "claim and document grant discrepancies"
WIDE_DELETE = ("ALTER POLICY measure_claims_delete ON public.measure_claims "
               "USING (public.workspace_member_can_write(workspace_id) AND (status='draft' OR true));\n")
EXTRA_DELETE = "CREATE POLICY synthetic_delete ON public.measure_claims FOR DELETE TO authenticated USING (true);\n"
POLICY_CASES = (
    ("comment", "-- No change to the policies\n", None),
    ("broad-delete", WIDE_DELETE, POLICY_LABEL),
    ("extra-delete", EXTRA_DELETE, POLICY_LABEL),
    ("missing-delete", "DROP POLICY measure_claim_documents_delete ON public.measure_claim_documents;\n", POLICY_LABEL),
    ("changed-role", "ALTER POLICY measure_claims_delete ON public.measure_claims TO authenticated;\n", POLICY_LABEL),
    ("link-update", "GRANT UPDATE (document_role) ON public.measure_claim_documents TO authenticated;\n", GRANT_LABEL),
    ("claim-truncate", "GRANT TRUNCATE ON public.measure_claims TO authenticated;\n", GRANT_LABEL),
    ("disabled-rls", "ALTER TABLE public.measure_claims DISABLE ROW LEVEL SECURITY;\n", "row security on financial tables"),
)
# Each DDL change and the unmodified probe share one kit rollback transaction.
# The two FKs cover different relationships despite sharing a probe phase.
CONTROLS = (
    ("baseline", "", None),
    ("harmless", "SET LOCAL application_name = 'measure-harmless';\n", None),
    ("cap-disabled", "ALTER TABLE public.measure_period_off_the_top DISABLE TRIGGER measure_cap_take_custody;\n",
     "Q1 correction 80.01 refused by later limit, P0CAP"),
    ("claim-disabled", "ALTER TABLE public.measure_claims DISABLE TRIGGER measure_claim_decision_custody;\n",
     "member files and edits own draft"),
    ("document-disabled", "ALTER TABLE public.measure_claim_documents DISABLE TRIGGER measure_claim_document_custody;\n",
     "draft document workspace and attribution, 23514"),
    ("period-fk-removed", "ALTER TABLE public.measure_claims DROP CONSTRAINT measure_claims_period_fund_fk;\n",
     "claim year and recipient integrity, 23503"),
    ("recipient-fk-removed", "ALTER TABLE public.measure_claims DROP CONSTRAINT measure_claims_recipient_fund_fk;\n",
     "claim year and recipient integrity, 23503"),
    ("broad-delete", WIDE_DELETE, "authenticated submitted claim deletion returns zero and preserves link"),
    ("extra-delete", EXTRA_DELETE, "authenticated submitted claim deletion returns zero and preserves link"),
    ("outsider-read", "CREATE POLICY synthetic_read ON public.measure_claims FOR SELECT TO authenticated USING (true);\n",
     "outside-workspace user cannot read or write claims and links"),
    ("restored-baseline", "", None),
)


class RehearsalStopped(RuntimeError):
    """A bounded label safe for the parent receipt and Actions log."""


def _need(ok, label):
    if not ok:
        raise RehearsalStopped(label)


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _json_sha(value):
    return _sha(json.dumps(value, sort_keys=True, separators=(",", ":")).encode())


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
              and sentinel in tail and "MEASURE PROBE FAILED" not in tail, "probe-baseline")
    else:
        marker = "MEASURE PROBE FAILED at " + phase + " (SQLSTATE P0001); no behavior pass"
        _need(code == 1 and envelope.get("status") == "probe-failed" and marker in tail
              and sentinel not in tail, "probe-wrong-failure-phase")


def _control_body(label, prefix, body):
    if label == "harmless":
        # A different valid draft amount must survive the same custody checks.
        # Change the write and both expected reads together, only in the private
        # rollback probe. Refuse source drift rather than guessing at anchors.
        _need(body.count("amount=120") == 3, "harmless-amount-anchors")
        body = body.replace("amount=120", "amount=119")
    return prefix + body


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
        "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_ACTOR": "nfredmond", "SCOPE": "measuresql",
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
    """Leave a bounded measuresql result in receipt and measure-packet.json.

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
        receipt["measuresql"] = result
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
        _need(command("docker", "context", "show").decode().strip() == "default", "docker-context")
        endpoint = json.loads(command("docker", "context", "inspect", "default", "--format", "{{json .Endpoints.docker.Host}}"))
        _need(endpoint == "unix:///var/run/docker.sock", "docker-local-socket")
        migration_dir = repo / "openplan/supabase/migrations"
        expected = sorted(path.stem for path in migration_dir.glob("*.sql"))
        _need(len(expected) == 461 and len({name[:14] for name in expected}) == 461
              and all(re.fullmatch(r"[0-9]{14}_[a-z0-9_]+", name) for name in expected)
              and expected[-3].startswith("20261212022752_"), "source-migration-set")
        _need(expected[-2:] == [version + "_" + name for version, name, _ in MIGRATIONS], "source-latest-versions")
        for version, name, digest in MIGRATIONS:
            _need(_sha((migration_dir / (version + "_" + name + ".sql")).read_bytes()) == digest, "source-migration-hash")
        packet = repo / PACKET
        files = {path.relative_to(packet).as_posix() for path in packet.rglob("*") if path.is_file()}
        _need(files == PACKET_FILES and not any(path.is_symlink() for path in packet.rglob("*")), "seven-file-packet")
        _need(json.loads((packet / "allowed_differences.json").read_bytes()) == {"allowed": []}, "no-difference-waivers")
        result["source"] = dict(commit=receipt["app"], tree=receipt["tree"], migrationCount=461,
                                packetFiles=len(files), packetSha256=_json_sha({name: _sha((packet / name).read_bytes()) for name in sorted(files)}))
        kit = repo / "scripts/ops/hosted-install"
        module_names = ("kitcommon", "sqllex", "restore_copy", "run_sql", "build_install", "postverify", "rehearse_copy")
        # Refuse a previously imported kit from another checkout.
        for name in module_names:
            if name in sys.modules:
                _need(Path(sys.modules[name].__file__).resolve().parent == kit, "kit-import-identity")
        sys.path.insert(0, str(kit))
        sys.dont_write_bytecode = True
        try:
            kc, lex, rc, sql, builder, postverify, rehearsal = [importlib.import_module(name) for name in module_names]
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
        result["historyBeforeSha256"] = _history(source_history, expected[:-2])
        roles = json.loads(source_read(roles_sql))
        _role_flags(roles)
        result["sourceRoleFlagsSha256"] = _json_sha(roles)
        _need(source_read("SELECT count(*) FROM auth.users; SELECT count(*) FROM public.workspaces;") == "0\n0", "fresh-source-stack")
        server = source_read("SHOW server_version;")
        _need(rc.major_minor(server) == "17.11", "source-postgres-image-version")
        record("Verified measure SQL source boundary")

        stage = "restore"
        started = time.monotonic()
        # Temporary kit output is not an Actions artifact. Its parent is outside
        # evidence, and TemporaryDirectory removes files even after a refusal.
        with tempfile.TemporaryDirectory(prefix="openplan-measuresql-") as scratch:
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
            name = "openplan-install-copy-measuresql-" + os.environ["GITHUB_RUN_ID"] + "-" + os.environ["GITHUB_RUN_ATTEMPT"]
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

            _history(read(history_sql), expected[:-2])
            copy_roles = json.loads(read(roles_sql))
            _role_flags(copy_roles)
            # Compare only role names from this synthetic image and boolean attributes, never login data.
            result["roleDifferences"] = {name: [roles.get(name), copy_roles.get(name)]
                for name in sorted(set(roles) | set(copy_roles)) if roles.get(name) != copy_roles.get(name)}
            comparison = ("SELECT json_agg(json_build_array(p.polname, pg_catalog.pg_get_expr(p.polqual,p.polrelid,false),"
                          "pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid,false)) ORDER BY p.polname) "
                          "FROM pg_catalog.pg_policy p WHERE p.polrelid IN "
                          "('public.measure_claims'::regclass,'public.measure_claim_documents'::regclass);")
            expected_census = json.loads(read(comparison))
            if (len(expected_census)==7 and all(all(item is None or
                    re.fullmatch(r"[a-z_0-9 .:()'=\n\t,]+", item, re.I) and len(item)<350
                    for item in row) for row in expected_census)):
                result["syntheticPolicies"] = expected_census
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

            baseline_counts = counts()
            stage = "prechecks"
            code, pre = execute("read", packet / "prechecks/10-measure-custody.sql")
            _need(code == 0 and pre["status"] == "read", "packet-precheck-read")
            # Only the first result table supplies pass/fail criteria. The kit's
            # headerless output cannot otherwise distinguish aggregate context.
            first = lex.check_read_only((packet / "prechecks/10-measure-custody.sql").read_text(), label="prechecks")[0]
            values = read(first.text)
            result["failedPrerequisites"] = [row[0] for line in values.splitlines() if len(row := line.split("|")) == 4
                                             and row[0] in PRECHECK_LABELS and row[3] == "fail"]
            result["prechecksPassed"] = _precheck_rows(values)
            _restored_roles(roles, copy_roles, restored["rolesCreated"])

            def policy_checks(after):
                context = "after" if after else "before"
                initial = catalog()["result"]
                post = (packet / "postchecks.sql").read_text()
                for label, prefix, refused in POLICY_CASES:
                    mutation = private / (context + "-" + label + ".sql")
                    mutation.write_text(prefix + (post if after else first.text) + "\nROLLBACK;\n")
                    code, env = execute("probe", mutation)
                    if not after:
                        _probe_outcome(code, env, None, kc.PROBE_SENTINEL)
                        rows = (private / "sql" / env["output"]).read_text().strip().splitlines()
                        fields = [x.split("|") for x in rows]
                        _need(len(fields) == 14 and all(len(row) == 4 for row in fields)
                              and {row[0] for row in fields} == PRECHECK_LABELS, "mutated-precheck-census")
                        failures = [name for name, want, got, outcome in fields if outcome == "fail" and want != got]
                        _need(failures == ([refused] if refused else [])
                              and all((got == want and outcome == "pass") or (got != want and outcome == "fail")
                                      for _, want, got, outcome in fields), "mutated-precheck-reason")
                    elif refused:
                        reason = ("Measure claim policy census, commands, roles or full expressions differ"
                                  if refused == POLICY_LABEL else "Measure row security, grants or replication role differ")
                        tail = env.get("stderrTail", "")
                        _need(code == 1 and env["exitCode"] == 3 and env["status"] == "probe-failed"
                              and "ERROR:" in tail and reason in tail and kc.PROBE_SENTINEL not in tail
                              and "FATAL:" not in tail, "mutated-postcheck-reason")
                    else:
                        _probe_outcome(code, env, None, kc.PROBE_SENTINEL)
                    _need(catalog()["result"] == initial, "policy-check-rollback")
                    result.setdefault("catalogControls", []).append(dict(when=context, case=label, rejectedFor=refused))
                _need(counts() == baseline_counts, "policy-data-rollback")
                record("Verified measure policy controls " + context + " installation")

            stage = "policy-prechecks"
            policy_checks(False)

            def traffic():
                code, envelope = execute("read", packet / "prechecks/60-live-traffic.sql")
                _need(code == 0 and not (private / "sql" / envelope["output"]).read_text().strip(), "copy-traffic-present")

            traffic()
            stage = "rehearsal"
            plan = json.loads((packet / "plan.template.json").read_bytes())
            _need(plan["history"] == dict(count=459, newest="20261212022752")
                  and plan["postchecks"] == "postchecks.sql" and len(plan["files"]) == 2, "packet-plan-shape")
            plan.update(window="synthetic-measuresql-" + os.environ["GITHUB_RUN_ID"], purpose="rehearsal",
                        capture=dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ"), historyStatements="whole-file")
            for item, (version, short, digest) in zip(plan["files"], MIGRATIONS, strict=True):
                _need(item["version"] == version and item["name"] == short and item["sha256"] == digest
                      and item["path"] == "openplan/supabase/migrations/" + version + "_" + short + ".sql"
                      and item["selfWrapped"] is False, "packet-plan-migration")
                item["commit"] = receipt["app"]
            (private / "postchecks.sql").write_bytes((packet / "postchecks.sql").read_bytes())
            plan_path = private / "plan.json"
            plan_path.write_text(json.dumps(plan, indent=2) + "\n")

            # Same custom-archive listing used in the scheduled backup. Only the
            # disposable schema plus its migration history are present here.
            def archive_entries():
                import collections
                sql.CopyTarget(name)
                probe = rc.in_container(name, "pg_dump --format=custom --no-password -U postgres -d restore_target | pg_restore --list")
                _need(not probe.stderr.strip(), "copy-archive-diagnostic")
                _need(";     Dumped from database version: 17.11" in probe.stdout, "copy-archive-version")
                entries = [line for line in probe.stdout.splitlines() if line and not line.startswith(";")]
                _need(len(entries) > 3000 and any(" TABLE DATA supabase_migrations schema_migrations " in v for v in entries), "copy-archive-index")
                def normalize(lines):
                    labels = []
                    for value in lines:
                        match = re.fullmatch(r"\d+;\s+\d+\s+\d+ (.+)", value)
                        _need(match is not None, "copy-archive-label")
                        labels.append(match.group(1))
                    return collections.Counter(labels)
                counted = normalize(entries)
                _need(normalize(list(reversed(entries))) == counted and normalize(entries[:-1]) != counted and
                      normalize(entries + [entries[0]]) != counted, "copy-archive-controls")
                return counted
            stage = "copy-archive-predecessor"
            first_listing = archive_entries()
            _need(first_listing == archive_entries(), "copy-archive-baseline")

            source_identity()
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                rehearsed = rehearsal.run(argparse.Namespace(plan=str(plan_path), repo=str(repo),
                    container=name, window=str(private)))
            _need(rehearsed["digestUnchanged"] is True and rehearsed["historyAfterDryRun"] == 459
                  and rehearsed["historyAfterInstall"] == 461 and rehearsed["newest"] == "20261215000200", "rehearsal-catalog-result")
            for key in ("dryrunSha256", "installSha256", "dryRunMs", "dryRunLockMs", "installMs", "installLockMs", "changedKeys", "postverifySha256"):
                result[key] = rehearsed[key]
            result["historyAfterSha256"] = _history(read(history_sql), expected)
            final_catalog = catalog()
            result["finalCatalogSha256"] = _json_sha(final_catalog["result"]["map"])
            _need(counts() == baseline_counts, "install-business-data-change")
            record("Rehearsed measure SQL from 459 to 461 on isolated copy")


            stage = "copy-archive-successor"
            final_listing = archive_entries()
            plus = sorted((final_listing-first_listing).elements())
            minus = sorted((first_listing-final_listing).elements())
            result["archiveDifference"] = dict(
                before=first_listing.total(), after=final_listing.total(), added=plus, removed=minus,
                archiveType="full custom, synthetic restored copy", sourceVersions=[459, 461],
                beforeSha256=_json_sha(first_listing), afterSha256=_json_sha(final_listing),
                controls={"harmless":3,"rejected":6})
            _need(0 < len(plus) < 80 and len(minus)<16 and final_listing == archive_entries()
                  and all("measure_" in key and "public" in key for key in plus+minus), "inspect-archive-delta")
            _need(all(any(word in key for key in plus) for word in ("measure_claim_decision_custody",
                  "measure_cap_take_custody","measure_allocation_cap_write_lock","measure_claims_period_fund_fk")), "copy-archive-missing")

            stage = "policy-postchecks"
            policy_checks(True)
            _need(len(result["catalogControls"]) == 2 * len(POLICY_CASES), "policy-coverage")
            stage = "probe-controls"
            probe_body = (packet / "probes/90-measure-custody.sql").read_text()
            lex.prepare_probe(probe_body, label="measure-probe")
            for label, prefix, phase in CONTROLS:
                traffic()
                _need(catalog()["result"] == final_catalog["result"] and counts() == baseline_counts, "control-baseline-drift")
                stage = "probe-" + label
                mutation = private / (label + ".sql")
                mutation.write_text(_control_body(label, prefix, probe_body))
                code, envelope = execute("probe", mutation)
                failure = re.search(r"MEASURE PROBE FAILED at ([a-zA-Z0-9 ,._/-]+) \(SQLSTATE ([0-9A-Z]{5})\);", envelope.get("stderrTail", ""))
                if failure and failure.group(1) in probe_body:
                    result["lastPhase"] = [label, failure.group(1), failure.group(2)]
                # Always check physical rollback and schema restoration, including
                # after a failure at an unexpected phase.
                restored_catalog = catalog()["result"]
                restored_counts = counts()
                _need(restored_catalog == final_catalog["result"] and restored_counts == baseline_counts, "control-rollback-incomplete")
                _history(read(history_sql), expected)
                _probe_outcome(code, envelope, phase, kc.PROBE_SENTINEL)
                result["controls"].append(dict(label=label, expected="rejected" if phase else "complete",
                    phase=phase or "completion-sentinel", exit=envelope["exitCode"], elapsedMs=envelope["elapsedMs"],
                    passed=True, catalogRestored=True, physicalRows=0, checkedTables=len(restored_counts),
                    sha256=_sha(mutation.read_bytes())))
                record("Verified measure SQL control " + label)
            result["physicalRollback"] = dict(tables=len(baseline_counts), rows=0, countsSha256=_json_sha(baseline_counts))
            traffic()
            stage = "source-recheck"
            source_identity()
            _need(inspect_source() == source_info and source_read(history_sql) == source_history
                  and json.loads(source_read(roles_sql)) == roles
                  and source_read("SELECT count(*) FROM auth.users; SELECT count(*) FROM public.workspaces;") == "0\n0",
                  "source-stack-changed")
            _need(len(result["controls"]) == len(CONTROLS), "control-completeness")
            result.update(complete=True, finalMigrationCount=461, latest="20261215000200")
        stage = "receipt"
        destination = output / "measure-packet.json"
        with destination.open("x", encoding="utf-8") as handle:
            json.dump(result, handle, indent=2)
            handle.write("\n")
        record("Completed isolated measure SQL rehearsal")
        require(result["complete"], "measure SQL rehearsal incomplete")
        return result
    except Exception as error:
        import traceback
        frame = traceback.extract_tb(error.__traceback__)[-1]
        result.update(complete=False, stoppedAt=stage, errorType=type(error).__name__, stoppedLine=frame.lineno)
        if Path(frame.filename).name in {"run_sql.py", "restore_copy.py", "sqllex.py", "measure_packet.py", "rehearse_copy.py", "build_install.py"}:
            result["module"] = Path(frame.filename).name
        if isinstance(error, RehearsalStopped):
            result["stoppedReason"] = str(error)
        # Do not propagate SQL, subprocess arguments, container records or kit
        # error strings. The parent can persist this fixed stage and line.
        raise RehearsalStopped("measure-sql-stopped-" + stage) from None
    finally:
        if old_umask is not None:
            os.umask(old_umask)


if __name__ == "__main__":
    raise SystemExit("Import from the isolated operator; direct execution refused")
