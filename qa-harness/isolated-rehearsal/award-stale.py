"""Read-only independent verifier for the additional synthetic stale-link scope.

No entry point, network, subprocess, application imports, or writes. The operator
supplies its existing scalar callback for the disposable synthetic database.
"""
from pathlib import Path
from decimal import Decimal
import copy
import hashlib
import json
import re
import struct

ORIGIN = "http://localhost:3590"
ERROR = "The request or award link has changed. Review the current project and award before saving."
RECOVERY = "Reload the invoice and review the saved link before trying again."
CONSOLE = "Failed to load resource: the server responded with a status of 409 (Conflict)"
UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\Z")
SHA = re.compile(r"[a-f0-9]{64}\Z")
COMMIT = re.compile(r"[a-f0-9]{40}\Z")
APP_FILES = {
    "qa-harness/award-job-journey.js": "7cf1701db3c72ffdf7ce879c90ae804c0183f5fed6d107541e74f01fe38af8e1",
    "qa-harness/award-job-navigation.js": "73f31641a801c1961d5777cd307d1a27024098128f68bee5169d3351c4c5138f",
    "qa-harness/journey-browser-lib.js": "aa5462d5aa3e5049f4c7337361908eb8e16e1174fb6a6a3ac4aa8e2d6ad7067a",
    "openplan/src/components/invoicing/invoice-funding-award-linker.tsx": "63bed3c68a03dd4b2b1eeba6b28ec8e7fbb4b501235107f4b6200016ca683eba",
    "openplan/src/app/api/invoicing/invoices/[invoiceId]/route.ts": "3c645fe765981845fc928e2022e00e055e0d6431c708d205ee5a15f55537f263",
    "openplan/src/lib/invoicing/invoice-records.ts": "78dba239b6ba02d2764080f1a558cc1f6f73de087521636aac2f4321504aba9a",
}
OPERATOR_FILES = {
    "project-suggestion.cjs": "a01c291fafad9d66f7821b9a201a7ba8356a85df2a2080eabedd5e46b55d56d9",
    "project-run.cjs": "f072999bba833206ca65a71c414d0f60ad4145461d85d0fe5d30a2677a31eb45",
    "project-suggestion.py": "13d357d3bcca00518a30932047cb30454a061528466a21794daa5ef2f39b1c19",
    "run.py": "3a76dcf5a39fb2f44e718a1fc0f51b8c2ff5687663c57fef9557ef94cdf6f65b",
    "award.cjs": "09be38539887122d1ae33b1b90ea8bdd404e03484698f98fda8bdf7adb1762cd",
}
def frame_order(role):
    width = 1440 if role == "city" else 390
    return [("prepared", 1440), ("prepared", 390), ("before-save", width),
            ("refused", width), ("refused", 390 if width == 1440 else 1440), ("reloaded", 1440), ("reloaded", 390)]


def visible_text(evidence, lines=1):
    return (evidence["clear"] is True and lines <= evidence["fragments"] <= 14
            and 0 <= evidence["top"] < evidence["bottom"] <= 900)


def check_frame(frame, index):
    stage = frame["stage"]
    require(frame["direct"] is (index == 3), "frame-direct")
    g = frame["geometry"]
    if stage == "reloaded":
        require(g is None, "frame-reloaded")
        return
    require(all(g[key] is True for key in ("safe", "blocked", "restored")), "geometry-controls")
    facts = g["baseline"]
    require(facts["manual"] is True and visible_text(facts["title"], 2 if frame["width"] == 390 else 1), "frame-selection")
    require(facts["locked"] is (stage == "refused"), "frame-lock")
    if stage == "refused":
        require(facts["focused"] is True and facts["message"] is True, "frame-focus")
        require(visible_text(facts["notice"]) and visible_text(facts["recovery"])
                and facts["notice"]["bottom"] <= facts["recovery"]["top"] + 1, "frame-uncovered")
    else:
        require(facts["notice"] is None and facts["recovery"] is None and not facts["message"], "early-refusal")


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def money(value):
    text = str(value)
    require(re.fullmatch(r"\d+(?:\.\d{1,2})?", text) is not None, "money")
    return int(Decimal(text) * 100)


def checked_ids(ids):
    require(set(ids) == {"workspaceId", "projectId", "awardId", "probeId", "requestIds"}, "ids")
    values = [ids[k] for k in ("workspaceId", "projectId", "awardId", "probeId")] + ids["requestIds"]
    require(len(values) == 7 and len(set(values)) == 7 and all(UUID.fullmatch(v) for v in values), "ids")


def snapshot_sql(ids):
    """One SELECT, checked UUID interpolation only, no database mutation.

    Full business rows retain unknown/new columns so the comparison cannot omit
    a payment, exception, or date column because this verifier did not name it.
    Workspace-only synthetic rows must stay bounded and contain no real data.
    """
    checked_ids(ids)
    ws = ids["workspaceId"]
    # Owners are hashed in SQL. Tokens, Auth identities and password columns are
    # never selected. The callback's connection and its custody are lead-owned.
    return f"""SELECT jsonb_build_object(
      'schema','openplan.award_stale_db.v1',
      'database',current_database(),
      'migrationCount',(SELECT count(*) FROM supabase_migrations.schema_migrations),
      'migrationLatest',(SELECT max(version) FROM supabase_migrations.schema_migrations),
      'owners',(SELECT coalesce(jsonb_agg(jsonb_build_object(
        'subject',encode(sha256(convert_to(u.id::text,'UTF8')),'hex'),
        'email',encode(sha256(convert_to(u.email,'UTF8')),'hex'),
        'confirmed',u.email_confirmed_at IS NOT NULL) ORDER BY u.id),'[]'::jsonb)
        FROM public.workspace_members m JOIN auth.users u ON u.id=m.user_id
        WHERE m.workspace_id='{ws}' AND m.role='owner'),
      'invoices',(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id),'[]'::jsonb)
        FROM public.billing_invoice_records i WHERE i.workspace_id='{ws}'),
      'awards',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb)
        FROM public.funding_awards a WHERE a.workspace_id='{ws}'),
      'milestones',(SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]'::jsonb)
        FROM public.project_milestones m JOIN public.projects p ON p.id=m.project_id WHERE p.workspace_id='{ws}'),
      'closureHistory',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.id),'[]'::jsonb)
        FROM public.funding_award_closure_receipts h WHERE h.workspace_id='{ws}'),
      'audit',(SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]'::jsonb)
        FROM public.assistant_action_executions e WHERE e.workspace_id='{ws}')
    ) WHERE current_database()='postgres'"""


def snapshot(read_scalar, ids):
    """Called by the operator bridge at each named, paused browser checkpoint.

    Returns JSON data, writes nothing. Pass only the existing disposable callback,
    never a URL, credential, shell command, production connection, or new client.
    """
    require(callable(read_scalar), "scalar-callback")
    raw = read_scalar(snapshot_sql(ids))
    require(isinstance(raw, str) and 0 < len(raw.encode("utf-8")) <= 524288, "db-size")
    data = json.loads(raw)
    require(data.get("schema") == "openplan.award_stale_db.v1" and data.get("database") == "postgres" and
            data.get("migrationCount") == 462 and data.get("migrationLatest") == "20261215000300", "db-stack")
    return data


def assess_db(data, point, ids, owner_hashes, run):
    require(set(data) == {"schema", "database", "migrationCount", "migrationLatest", "owners", "invoices",
                          "awards", "milestones", "closureHistory", "audit"}, "db-shape")
    require(data["schema"] == "openplan.award_stale_db.v1" and data["database"] == "postgres" and
            data["migrationCount"] == 462 and data["migrationLatest"] == "20261215000300", "db-stack")
    require(data["owners"] == [dict(subject=owner_hashes["ownerSubject"], email=owner_hashes["ownerEmail"], confirmed=True)], "db-owner")
    invoices = {i["id"]: i for i in data["invoices"]}
    require(len(invoices) == len(data["invoices"]) == 4 and set(invoices) == {*ids["requestIds"], ids["probeId"]}, "db-invoices")
    require(all(i["workspace_id"] == ids["workspaceId"] for i in invoices.values()), "db-workspace")
    probe = invoices[ids["probeId"]]
    require(probe["project_id"] == (None if point == "before-original" else ids["projectId"]) and
            probe["funding_award_id"] is None and probe["status"] == "draft" and
            probe["invoice_number"] == "PROBE-OVER-CEILING" and money(probe["amount"]) == 25000000 and
            money(probe["net_amount"]) == 25000000 and money(probe["retention_amount"]) == 0 and
            probe.get("paid_date") is None and probe.get("award_handoff_revision_id") is None and
            probe.get("handoff_applicable_revision_id") is None and probe.get("currency_code") is None, "db-probe")
    require(len(data["awards"]) == 1, "db-award")
    award = data["awards"][0]
    require(award["id"] == ids["awardId"] and award["workspace_id"] == ids["workspaceId"] and
            award["project_id"] == ids["projectId"] and money(award["awarded_amount"]) == 20000000 and
            money(award["match_amount"]) == 5000000 and award["match_posture"] == "partial" and
            award.get("latest_handoff_revision_id") is None and award.get("current_handoff_revision_id") is None, "db-award")
    closed = point == "closed"
    require(award["spending_status"] == ("fully_spent" if closed else "active"), "db-award-status")
    if closed:
        require(award["closure_basis"] == "reconciled_with_balance" and money(award["closure_released_amount"]) == 9500000 and
                award["closed_at"] is not None and digest(award["closed_by"]) == owner_hashes["ownerSubject"], "db-closeout")
    for n, request_id in enumerate(ids["requestIds"]):
        inv = invoices[request_id]
        request = run["journey"]["requests"][n]
        require(inv["project_id"] == ids["projectId"] and inv["funding_award_id"] == ids["awardId"] and
                inv["invoice_number"] == ["INV-1", "INV-2", "INV-2A"][n] and
                inv["status"] == ["paid", "rejected", "paid" if closed else "submitted"][n] and
                money(inv["amount"]) == money(request["gross"]) and
                money(inv["retention_amount"]) == money(request["retention"]) and
                money(inv["net_amount"]) == money(request["gross"]) - money(request["retention"]), "db-requests")
        if n == 0 or (closed and n == 2):
            require(inv["paid_date"] == request["paidDate"], "db-payment")
        else:
            require(inv.get("paid_date") is None, "db-payment")
    require(invoices[ids["requestIds"][2]]["resubmits_invoice_id"] == ids["requestIds"][1], "db-replacement")
    return invoices


def assess_dom(d, stage, width, context):
    recovered = stage == "reloaded"
    require(d["url"] == ORIGIN + "/invoicing" and d["width"] == width and d["height"] == 900, "frame-route")
    require(d["workspace"] == context["workspaceName"] and d["number"] == "PROBE-OVER-CEILING" and
            d["status"] == "Draft" and d["amountCents"] == d["netCents"] == 25000000, "frame-identity")
    require(d["scope"] == ("Project " + context["projectName"] if recovered else "Workspace-level record"), "frame-project")
    require(d["selected"] == ("" if recovered else context["awardId"]) and d["saved"] == [] and
            d["assignment"] is (not recovered) and d["unmanaged"] is (not recovered), "frame-link")
    require(d["saveDisabled"] is (stage == "refused" or recovered), "frame-disabled")
    require(d["alerts"] == ([ERROR] if stage == "refused" else []) and
            d["recovery"] == ([RECOVERY] if stage == "refused" else []), "frame-refusal")
    require(d["caveat"] is True and d["exceptions"] == d["reviewDetails"] == 0 and d["overflow"] is False, "frame-safety")
    require(sorted(d["options"], key=lambda x: x["value"]) == sorted([
        dict(value="", disabled=False, text="No linked funding award"),
        dict(value=context["awardId"], disabled=False, text=context["awardTitle"])], key=lambda x: x["value"]), "frame-options")


def assess(report, run, projects, *, context):
    ids = context["ids"]
    checked_ids(ids)
    require(context["app"] == context["ciAppSha"] and all(COMMIT.fullmatch(context[k]) for k in ("app", "operator", "ciAppSha")), "pins")
    require(all(SHA.fullmatch(context[k]) for k in ("moduleSha256", "verifierSha256")), "pins")
    require(set(context["ownerHashes"]) == {"ownerSubject", "ownerEmail"} and
            all(SHA.fullmatch(v) for v in context["ownerHashes"].values()), "pins")
    require(report.get("schema") == "openplan.award_stale.v1" and report.get("scope") == "award-stale462" and
            report.get("mode") == "rehearsal" and report.get("origin") == ORIGIN and report.get("complete") is True and
            report.get("acceptanceClaim") is False and report.get("role") == context["role"], "identity")
    for key in ("app", "operator", "ciAppSha", "moduleSha256", "verifierSha256", "machine"):
        require(report[key] == context[key], "pins")
    machine = context["machine"]
    require(machine["database"] == "supabase_db_award1212" and machine["migrationCount"] == 462 and
            machine["migrationLatest"] == "20261215000300" and
            re.fullmatch(r"\d+", machine["runId"]) and re.fullmatch(r"\d+", machine["attempt"]) and
            re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", machine["buildId"]), "machine")
    require(report["sources"] == APP_FILES and report["operatorSources"] == OPERATOR_FILES, "source-pins")
    refs = {**context["ownerHashes"], **{k: digest(ids[k]) for k in ("workspaceId", "projectId", "awardId", "probeId")}}
    require(report["refs"] == refs and report["originalEvidenceUnchanged"] is True, "refs")
    require(report["navigation"] == dict(bootstrap="/projects", path="/invoicing", via="visible existing link or tab"), "navigation")
    require(report.get("foreground") == [dict(step=step, visible=True, focused=True)
            for step in ("prepare","link-and-unlink","older-save","continue")], "foreground")
    traffic = report["traffic"]
    route = ORIGIN + "/api/invoicing/invoices/" + ids["probeId"]
    require(traffic["blocked"] == traffic["failures"] == traffic["pageErrors"] == [], "traffic-other")
    require(traffic["requests"] == [dict(method="PATCH", url=route, body=dict(
        workspaceId=ids["workspaceId"], fundingAwardId=ids["awardId"],
        reviewedLink=dict(projectId=None, fundingAwardId=None, awardProjectId=ids["projectId"])))], "stale-operation")
    require(traffic["responses"] == [dict(url=route, status=409, body=dict(error=ERROR))] and
            traffic["httpErrors"] == [dict(url=route, status=409)], "stale-response")
    require(traffic["consoleErrors"] == [dict(text=CONSOLE, url=route)], "stale-console")
    require(len(traffic["policyReports"]) <= 32 and all(x.get("surface") in ("projects","invoices") and x == dict(surface=x["surface"], disposition="report", directive="script-src", blocked="eval")
            for x in traffic["policyReports"]), "policy")
    require([(f["stage"], f["width"]) for f in report["frames"]] == frame_order(context["role"]), "frames")
    for index, frame in enumerate(report["frames"]):
        check_frame(frame, index)
        assess_dom(frame["facts"], frame["stage"], frame["width"], {**context, "awardId": ids["awardId"]})
        require(frame["file"] == "pages/award-stale-" + frame["stage"] + "-" + str(frame["width"]) + ".png" and SHA.fullmatch(frame["sha256"]), "frame-file")
    require(run.get("mode") == "rehearsal" and run.get("baseUrl") == ORIGIN and run.get("expectedCommit") == context["app"] and
            run.get("stoppedAt") is None and run.get("unexpectedConsoleErrors") == 0 and
            run.get("harness", {}).get("clean") is True and run["harness"]["commit"] == context["app"], "original-journey")
    journey = run["journey"]
    require(journey["role"] == context["role"] and journey["closeOut"] is not None and
            journey["award"]["awardId"] == ids["awardId"] and journey["award"]["projectId"] == ids["projectId"] and
            run["ids"]["overCeilingDraftId"] == ids["probeId"] and run["ids"]["projectId"] == ids["projectId"] and
            run["ids"]["awardId"] == ids["awardId"] and refs["workspaceId"] == projects["open"]["refs"]["workspaceId"] and
            [r["invoiceId"] for r in journey["requests"]] == ids["requestIds"] and
            [r["history"][-1]["status"] for r in journey["requests"]] == ["paid", "rejected", "paid"], "original-state")
    require(all(any(h["point"] == point and h["commit"] == context["app"][:12] and h["status"] == "ok" and
                    h["migrationsExpected"] == 462 and h["migrationsLatest"] == "20261215000300" for h in journey["health"])
                for point in ("start", "end")), "original-build")
    require([x["point"] for x in report["checkpoints"]] == ["open", "closed"], "checkpoints")
    for point, cp in zip(("open", "closed"), report["checkpoints"]):
        original = projects[point]
        require(original["complete"] is True and original["originalStateUnchanged"] is True and original["point"] == point and
                original["app"] == context["app"] and original["operator"] == context["operator"] and
                original["ciAppSha"] == context["ciAppSha"] and original["role"] == context["role"] and
                original["origin"] == ORIGIN and original["mode"] == "rehearsal" and original["acceptanceClaim"] is False and
                original["refs"] == refs and original["consoleErrors"] == original["unexpectedWriteCount"] == 0 and
                original["staleConflict"] == "separate-task", "original-supplement")
        require(cp["closed"] is (point == "closed") and cp["requestStatuses"] == ["paid", "rejected", "paid" if point == "closed" else "submitted"] and
                cp["writes"] == (2 if point == "open" else 0), "original-checkpoint")
        histories = copy.deepcopy([r["history"] for r in journey["requests"]])
        if point == "open":
            statuses = [h["status"] for h in histories[2]]
            require(statuses.count("submitted") == 1 and statuses[-2:] == ["approved_for_payment", "paid"], "original-history")
            histories[2] = histories[2][:statuses.index("submitted") + 1]
        require(digest(json.dumps(histories, ensure_ascii=False, separators=(",", ":"))) == cp["historySha256"], "original-history")
        writes = original["writes"]
        require([(w["action"], w["status"]) for w in writes] == ([] if point == "closed" else [("link", 200), ("unlink", 200)]), "original-writes")
        if point == "open":
            for n, write in enumerate(writes):
                require(write["invoiceId"] == refs["probeId"] and write["workspaceId"] == refs["workspaceId"] and
                        write["projectId"] == refs["projectId"] and write["awardId"] == (refs["awardId"] if n == 0 else None) and
                        write["invoiceStatus"] == "draft" and write["number"] == "PROBE-OVER-CEILING" and
                        write["amountCents"] == write["netCents"] == 25000000 and
                        write["payloadFields"] == ["fundingAwardId", "reviewedLink", "workspaceId"] and
                        write["reviewedProjectId"] == (None if n == 0 else refs["projectId"]) and
                        write["reviewedAwardId"] == (None if n == 0 else refs["awardId"]) and
                        write["reviewedAwardProjectId"] == (refs["projectId"] if n == 0 else None), "original-write-body")
    require(set(report["db"]) == {"before-original", "before-stale", "after-stale", "closed"}, "db-checkpoints")
    for label, data in report["db"].items():
        assess_db(data, label, ids, context["ownerHashes"], run)
    before, after = report["db"]["before-stale"], report["db"]["after-stale"]
    require(before == after, "stale-db-unchanged")
    baseline = copy.deepcopy(report["db"]["before-original"])
    final_open = copy.deepcopy(before)
    # The two original writes may assign only this draft's project and touch its
    # update timestamp. Their exact two audit receipts are checked separately.
    for value in (baseline, final_open):
        for inv in value["invoices"]:
            if inv["id"] == ids["probeId"]:
                inv.pop("project_id")
                inv.pop("updated_at")
    prior_audits = baseline.pop("audit")
    later_audits = final_open.pop("audit")
    require(baseline == final_open, "original-financial-history")
    prior_ids = {e["id"] for e in prior_audits}
    require([e for e in later_audits if e["id"] in prior_ids] == prior_audits, "original-audit-history")
    added = [e for e in later_audits if e["id"] not in prior_ids]
    require(len(added) == 2 and {e["input_summary"]["fundingAwardId"] for e in added} == {None, ids["awardId"]} and
            all(e["action_kind"] == "link_billing_invoice_funding_award" and e["outcome"] == "succeeded" and
                e["input_summary"] == {"invoiceId": ids["probeId"], "fundingAwardId": e["input_summary"]["fundingAwardId"]} and
                e["execution_source"] == "manual" and e["actor_kind"] == "user" and
                digest(e["user_id"]) == context["ownerHashes"]["ownerSubject"] for e in added), "original-audit-writes")
    return dict(scope="award-stale462", staleOperations=1, staleStatus=409, successfulSupplementWrites=2,
                frames=len(frame_order(context["role"])), submittedWidth=report["frames"][3]["width"], checkedViews=5, closed=True, acceptedHosted=False, acceptanceClaim=False)


def assess_with_controls(report, run, projects, *, context):
    """Apply changes to copies of the actual serialized observations."""
    result = assess(report, run, projects, context=context)
    harmless = copy.deepcopy(report)
    harmless["extraMetadata"] = "ignored"
    require(assess(harmless, run, projects, context=context) == result, "control-harmless")
    changes = [(["complete"], False, "identity"), (["app"], "0" * 40, "pins"),
               (["foreground", 1, "focused"], False, "foreground"),
               (["foreground", 2, "step"], "link-and-unlink", "foreground"),
               (["navigation", "via"], "address bar", "navigation"),
               (["traffic", "requests"], [], "stale-operation"),
               (["traffic", "requests"], report["traffic"]["requests"] * 2, "stale-operation"),
               (["traffic", "requests", 0, "body", "reviewedLink", "projectId"], context["ids"]["projectId"], "stale-operation"),
               (["traffic", "requests", 0, "body", "status"], "paid", "stale-operation"),
               (["traffic", "responses", 0, "status"], 200, "stale-response"),
               (["traffic", "responses", 0, "body", "error"], "Other conflict", "stale-response"),
               (["traffic", "httpErrors"], [], "stale-response"),
               (["traffic", "consoleErrors"], [], "stale-console"),
               (["traffic", "blocked"], ["off-domain"], "traffic-other"),
               (["traffic", "policyReports"], [dict(surface="projects", disposition="enforce", directive="script-src", blocked="eval")], "policy"),
               (["frames"], report["frames"][:-1], "frames"),
               (["frames", 0, "facts", "scope"], "Project " + context["projectName"], "frame-project"),
               (["frames", 3, "direct"], False, "frame-direct"),
               (["frames", 2, "geometry", "baseline", "manual"], False, "frame-selection"),
               (["frames", 1, "geometry", "baseline", "title", "fragments"], 1, "frame-selection"),
               (["frames", 0, "geometry", "baseline", "title", "clear"], False, "frame-selection"),
               (["frames", 3, "geometry", "baseline", "focused"], False, "frame-focus"),
               (["frames", 3, "geometry", "baseline", "locked"], False, "frame-lock"),
               (["frames", 3, "geometry", "baseline", "recovery", "bottom"], 910, "frame-uncovered"),
               (["frames", 4, "geometry", "baseline", "notice", "clear"], False, "frame-uncovered"),
               (["frames", 2, "geometry", "restored"], False, "geometry-controls"),
               (["frames", 3, "geometry", "blocked"], False, "geometry-controls"),
               (["frames", 3, "facts", "alerts"], [], "frame-refusal"),
               (["frames", 3, "facts", "recovery"], [], "frame-refusal"),
               (["frames", 3, "facts", "saveDisabled"], False, "frame-disabled"),
               (["frames", 5, "facts", "selected"], context["ids"]["awardId"], "frame-link"),
               (["db", "after-stale", "audit"], report["db"]["after-stale"]["audit"] + [{}], "stale-db-unchanged"),
               (["db", "after-stale", "closureHistory"], report["db"]["after-stale"]["closureHistory"] + [{}], "stale-db-unchanged"),
               (["db", "before-original", "milestones"], report["db"]["before-original"]["milestones"] + [{}], "original-financial-history"),
               (["checkpoints", 0, "writes"], 3, "original-checkpoint"),
               (["checkpoints", 0, "historySha256"], "0" * 64, "original-history"),
               (["db", "closed", "awards", 0, "spending_status"], "active", "db-award-status")]
    probe_index = next(n for n, inv in enumerate(report["db"]["after-stale"]["invoices"])
                       if inv["id"] == context["ids"]["probeId"])
    changes += [(["db", "after-stale", "invoices", probe_index, "funding_award_id"], context["ids"]["awardId"], "db-probe"),
                (["db", "after-stale", "invoices", probe_index, "amount"], 250000.01, "db-probe")]
    for keys, value, reason in changes:
        broken = copy.deepcopy(report)
        node = broken
        for key in keys[:-1]:
            node = node[key]
        node[keys[-1]] = value
        try:
            assess(broken, run, projects, context=context)
        except RuntimeError as error:
            require(str(error) == reason, "control-wrong-reason:" + reason)
        else:
            raise RuntimeError("control-missed:" + reason)
    for point, count in (("open", 1), ("closed", 1)):
        changed = copy.deepcopy(projects)
        changed[point]["writes"] = changed[point]["writes"][:count] if point == "open" else [copy.deepcopy(projects["open"]["writes"][0])]
        try:
            assess(report, run, changed, context=context)
        except (RuntimeError, KeyError) as error:
            require(isinstance(error, RuntimeError) and str(error) == "original-writes", "control-original-reason")
        else:
            raise RuntimeError("control-original-missed")
    return {**result, "pythonHarmless": 1, "pythonBroken": len(changes) + 2}


def read_artifact(folder, relative, maximum):
    require(not Path(relative).is_absolute() and ".." not in Path(relative).parts, "artifact-name")
    target = folder / relative
    require(not target.is_symlink() and target.resolve(strict=True).is_relative_to(folder), "artifact-path")
    raw = target.read_bytes()
    require(0 < len(raw) <= maximum, "artifact-size")
    return raw


def verify_files(folder, *, context, read_scalar):
    """Read the retained artifacts and actual final DB, returning no acceptance.

    Invoke only after the unchanged original journey and original independent
    project/grant verifiers have passed. Their full result remains separate.
    """
    folder = Path(folder).resolve(strict=True)
    require(folder.is_dir(), "artifact-folder")
    module = Path(__file__).with_suffix(".cjs")
    require(hashlib.sha256(module.read_bytes().replace(b"\r\n", b"\n")).hexdigest() == context["moduleSha256"] and
            hashlib.sha256(Path(__file__).read_bytes().replace(b"\r\n", b"\n")).hexdigest() == context["verifierSha256"], "verifier-files")
    raw = read_artifact(folder, "pages/award-stale.json", 1048576)
    report = json.loads(raw)
    run_raw = read_artifact(folder, "journey-" + context["role"] + ".json", 2097152)
    run = json.loads(run_raw)
    projects = {}
    artifacts = {"pages/award-stale.json": hashlib.sha256(raw).hexdigest(),
                 "journey-" + context["role"] + ".json": hashlib.sha256(run_raw).hexdigest()}
    for n, point in enumerate(("open", "closed")):
        relative = "pages/project-suggestion-" + point + ".json"
        project_raw = read_artifact(folder, relative, 262144)
        projects[point] = json.loads(project_raw)
        require(project_raw.endswith(b"\n") and hashlib.sha256(project_raw[:-1]).hexdigest() == report["checkpoints"][n]["originalReportSha256"], "original-artifact-hash")
        artifacts[relative] = hashlib.sha256(project_raw).hexdigest()
    counts = json.loads(read_artifact(folder, 'pages/award-stale-controls.json', 2048))
    require(counts==dict(policyHarmless=1,policyBroken=4,sourceHarmless=2,sourceBroken=4,pinsHarmless=1,pinsBroken=5,bodyHarmless=1,bodyBroken=4,
                         domHarmless=1,domBroken=5,trafficHarmless=1,trafficBroken=5,interceptionBroken=6),'browser controls')
    result = assess_with_controls(report, run, projects, context=context)
    result['browserControls']=counts
    for frame in report["frames"]:
        image = read_artifact(folder, frame["file"], 8388608)
        require(image[:8] == b"\x89PNG\r\n\x1a\n" and image[12:16] == b"IHDR" and
                struct.unpack(">II", image[16:24]) == (frame["width"], 900) and
                hashlib.sha256(image).hexdigest() == frame["sha256"], "frame-bytes")
        artifacts[frame["file"]] = frame["sha256"]
    # Independent database observation, not an artifact-only success flag.
    live = snapshot(read_scalar, context["ids"])
    assess_db(live, "closed", context["ids"], context["ownerHashes"], run)
    require(live == report["db"]["closed"], "final-db-custody")
    sql = snapshot_sql(context["ids"])
    require(json.loads(read_scalar(sql + " AND true")) == live and read_scalar(sql + " AND false") == "", "db-controls")
    return {**result, "artifacts": artifacts, "database": True, "databaseHarmless": 1, "databaseBroken": 1,
            "originalFullVerification": "required separately", "acceptanceClaim": False}
