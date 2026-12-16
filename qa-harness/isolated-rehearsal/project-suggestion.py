"""Independent assessment of the Linux project-suggestion supplement.

No browser, service, imports of application code, network, subprocesses or writes.
The lead supplies the original completed journey and independently retained pins.
"""
from pathlib import Path
from decimal import Decimal
import copy
import hashlib
import itertools
import json
import re

REFERENCE_APP = "dae12200933ef9f558ed4f7c01968db2ba9f6723"
REFERENCE_OPERATOR = "420f78854efeae7faca4732f8b48ece7076090e7"
ORIGIN = "http://localhost:3590"
SURFACES = ("grants-awards", "invoices-register")
FRAMES = set(itertools.product(SURFACES, (1440, 390), ("light", "dark")))
NUMBERS = ["INV-1", "INV-2", "INV-2A"]
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z")
HEX = re.compile(r"[0-9a-f]{64}\Z")
CAVEAT = ("Choose an award, review its conditions, then save the link. "
          "A project match does not establish reimbursement eligibility.")
SOURCES = {
    "award-job-journey.js": "7cf1701db3c72ffdf7ce879c90ae804c0183f5fed6d107541e74f01fe38af8e1",
    "award-job-navigation.js": "73f31641a801c1961d5777cd307d1a27024098128f68bee5169d3351c4c5138f",
    "journey-browser-lib.js": "aa5462d5aa3e5049f4c7337361908eb8e16e1174fb6a6a3ac4aa8e2d6ad7067a",
    "../openplan/src/components/invoicing/invoice-funding-award-linker.tsx": "63bed3c68a03dd4b2b1eeba6b28ec8e7fbb4b501235107f4b6200016ca683eba",
    "../openplan/src/components/invoicing/invoice-register-amounts.tsx": "ea180e32c31eb614ee10c678160f10243a319f199fa1d5710474cba78c44f680",
    "../openplan/src/components/grants/grants-reimbursement-triage-section.tsx": "79faab7d72e1233cf20598cffc433550b7b6ac984c6a52566604a7bf4baf37e1",
    "../openplan/src/app/(app)/invoicing/_components/reimbursement-lane.tsx": "0b6ee82f934a264f2455eed3874dded836a30e245a1b49208f91d64bb236f108",
    "../openplan/src/lib/invoicing/invoice-records.ts": "78dba239b6ba02d2764080f1a558cc1f6f73de087521636aac2f4321504aba9a",
    "../openplan/src/lib/invoicing/triage-links.ts": "12393a45a62d67a2740ec1e8ee7177aa04867f54d0d6b21a7a9a5208a47a3d99",
    "../openplan/src/lib/grants/page-helpers.ts": "f52eca5ae8152b832cc97b1f67c028fe134496e99d0744fd1e0c8bc8a04377ad",
    "../openplan/src/app/api/invoicing/invoices/[invoiceId]/route.ts": "3c645fe765981845fc928e2022e00e055e0d6431c708d205ee5a15f55537f263",
}
OPERATOR_SOURCES = {
    "grant-screen-guard.cjs": "369145976bf5852a2ee1f740daefd88a8841e844bfda1dc23f26c20091032425",
    "award_follow_review.cjs": "7e2efb6e682b089b8470dac700fa18679b7eb58077ce1724162ed5d8e2938b04",
    "award_follow_review.py": "c60a7cf4ea07bafc17d91897d95cc338327ee2c866deff5f14c36eafbcd0c739",
}
WORKFLOW = ["initial", "manual-selected", "manual-reviewed", "linked-reloaded",
            "unlink-selected", "unlinked-reloaded"]


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def digest(value):
    if value is None:
        return None
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def cents(value):
    text = str(value)
    require(re.fullmatch(r"\d+(?:\.\d{1,2})?", text) is not None, "money-input")
    return int(Decimal(text) * 100)


def controls_for(surface):
    pairs = [("whitespace", "pass"), ("wrong-number", "number"),
             ("wrong-status", "status"), ("wrong-project", "project"),
             ("wrong-option", "award-option"), ("wrong-selection", "selection"),
             ("false-saved", "saved"), ("wrong-suggestion", "suggestion-copy"),
             ("missing-caveat", "eligibility"), ("wrong-queue-reason", "queue-reason")]
    if surface == "invoices-register":
        pairs.append(("wrong-total", "totals"))
    return [dict(name=name, expected=reason, observed=reason, restored=True)
            for name, reason in pairs]


def assess(report, run, *, point, role, module_sha256, owner_hashes,
           workspace_sha256, probe_amount_cents, expected_app, expected_operator,
           expected_ci_app_sha, expected_sources, expected_operator_sources):
    """Compare actual fields, matrices and write receipts to independent run pins.

    owner_hashes has ownerSubject and ownerEmail, independently hashed by the
    lead before attachment. Do not copy these expectations from the report.
    A report is supplementary evidence, never a hosted or whole-job acceptance.
    """
    require(point in ("open", "closed") and role in ("county", "city", "tribal-area"), "arguments")
    require(all(re.fullmatch(r"[0-9a-f]{40}", sha) for sha in
                (expected_app, expected_operator, expected_ci_app_sha)) and
            expected_ci_app_sha == expected_app, "commit-pins")
    require(report.get("schema") == "openplan.project_suggestion.v1" and
            report.get("app") == expected_app and report.get("operator") == expected_operator and
            report.get("ciAppSha") == expected_ci_app_sha and
            report.get("origin") == ORIGIN and report.get("mode") == "rehearsal" and
            report.get("role") == role and report.get("point") == point and
            report.get("complete") is True and report.get("acceptanceClaim") is False and
            report.get("projectSuggestionExercised") is (point == "open"), "identity")
    require(set(expected_sources) == set(SOURCES) and set(expected_operator_sources) == set(OPERATOR_SOURCES) and
            all(HEX.fullmatch(v) for v in [*expected_sources.values(), *expected_operator_sources.values()]) and
            HEX.fullmatch(module_sha256) and report.get("moduleSha256") == module_sha256 and
            report.get("sources") == expected_sources and report.get("operatorSources") == expected_operator_sources, "sources")
    require(run.get("expectedCommit") == expected_app and run.get("mode") == "rehearsal" and
            run.get("baseUrl") == ORIGIN and run.get("stoppedAt") is None and
            run.get("unexpectedConsoleErrors") == 0 and
            run.get("harness", {}).get("commit") == expected_app and run["harness"].get("clean") is True, "journey")
    j = run["journey"]
    require(j["role"] == role and j.get("closeOut") is not None and
            all(any(h["point"] == point and h["commit"] == expected_app[:12] for h in j["health"])
                for point in ("start", "end")), "journey")
    requests, award, ids = j["requests"], j["award"], run["ids"]
    require(len(requests) == 3 and [r["number"] for r in requests] == NUMBERS and
            [r["history"][-1]["status"] for r in requests] == ["paid", "rejected", "paid"] and
            any(h["status"] == "submitted" for h in requests[2]["history"]), "journey-requests")
    raw_ids = [r["invoiceId"] for r in requests] + [ids["overCeilingDraftId"], award["awardId"], award["projectId"]]
    require(len(set(raw_ids)) == 6 and all(UUID.fullmatch(s) for s in raw_ids) and
            ids["awardId"] == award["awardId"] and ids["projectId"] == award["projectId"], "journey-ids")
    require(set(owner_hashes) == {"ownerSubject", "ownerEmail"} and
            all(HEX.fullmatch(v) for v in owner_hashes.values()) and HEX.fullmatch(workspace_sha256), "owner-pins")
    expected_refs = dict(owner_hashes, workspaceId=workspace_sha256,
                         projectId=digest(award["projectId"]), awardId=digest(award["awardId"]),
                         probeId=digest(ids["overCeilingDraftId"]))
    require(report["refs"] == expected_refs and
            report["requestIds"] == [digest(r["invoiceId"]) for r in requests], "refs")
    require(report["originalCheckpoints"] == [f"read-{point}-screens", f"download-{point}-worksheet"] and
            report["originalStateUnchanged"] is True, "original-evidence")
    require(report["consoleErrors"] == 0 and report["unexpectedWriteCount"] == 0 and
            report["staleConflict"] == "separate-task", "side-effects")
    require(report["resume"] == dict(via="visible existing link or tab", tab="funding",
                                    project=expected_refs["projectId"], width=1440, height=1000), "resume")
    policies = report["policyReports"]
    require(isinstance(policies, list) and len(policies) <= 32 and
            all(entry in ({"surface": surface, "disposition": "report", "directive": "script-src", "blocked": "eval"}
                          for surface in ("invoices", "grants")) for entry in policies) and
            "refusedPolicy" not in report and "unexpectedKinds" not in report, "policy")
    require(isinstance(probe_amount_cents, int) and probe_amount_cents > 0, "probe-pin")
    closed = point == "closed"
    amounts = [cents(r["gross"]) - cents(r["retention"]) for r in requests]
    claimed = amounts[0] + amounts[2]
    totals = {"Net requested": claimed, "Paid": claimed if closed else amounts[0],
              "Outstanding": 0 if closed else amounts[2],
              "Net requested against awards": claimed, "Net requested without an award": 0}
    observations = report["observations"]
    workflow = [f for f in observations if f["stage"] in WORKFLOW]
    require([f["stage"] for f in workflow] == ([] if closed else WORKFLOW) and
            all(f["surface"] == "invoices-register" and f["width"] == 1440 for f in workflow), "workflow")
    frames = [f for f in observations if f["stage"] not in WORKFLOW]
    stage_names = ["neutral"] if closed else ["neutral", "suggested-selected", "selection-cleared", "no-write-reloaded"]
    require(len(frames) == len(FRAMES) * len(stage_names) and
            {(f["surface"], f["width"], f["theme"], f["stage"]) for f in frames} ==
            {(*frame, stage) for frame in FRAMES for stage in stage_names}, "frames")
    require(len(observations) == len(workflow) + len(frames), "frames")
    nav = report["navigation"]
    require(len(nav) == 8 and {(n["surface"], n["width"], n["theme"]) for n in nav} == FRAMES and
            all(n["via"] == "visible existing link or tab" for n in nav), "navigation")
    for frame in observations:
        stage, surface = frame["stage"], frame["surface"]
        grants = surface == "grants-awards"
        require(frame["baseline"]["ok"] is True and frame["restored"] is True and "code" not in frame, "state")
        f = frame["baseline"]["facts"]
        selected = stage in ("manual-selected", "manual-reviewed", "linked-reloaded", "suggested-selected")
        linked = stage in ("linked-reloaded", "unlink-selected")
        suggested = not closed and stage not in ("initial", "manual-selected", "manual-reviewed", "linked-reloaded", "unlink-selected")
        project = stage not in ("initial", "manual-selected", "manual-reviewed")
        require(f["number"] == "PROBE-OVER-CEILING" and f["status"] == "Draft", "probe-state")
        require(f["scope"] == digest("Project " + j["projectName"] if project else "Workspace-level record"), "project")
        require(f["selected"] == (digest(award["awardId"]) if selected else None), "selection")
        require(f["saved"] == (digest("Saved award: " + award["title"] + ".") if linked else None), "saved")
        expected_copy = (f"Suggested award selected: {award['title']}. Review its conditions and save to attach this invoice."
                         if selected else f"Suggested award: {award['title']}. Review its conditions before linking this invoice.")
        require(f["suggestion"] == (digest(expected_copy) if suggested else None) and
                f["possibleBadge"] == int(suggested) and f["useSuggested"] == int(suggested), "suggestion")
        queue_ids = [expected_refs["probeId"], *([] if closed else [digest(requests[2]["invoiceId"])])]
        require(len(f["queueIds"]) == len(queue_ids) and set(f["queueIds"]) == set(queue_ids), "queue-ids")
        expected_reason = (f"Review a possible award link: {award['title']} is the only award recorded on this project and has an open spending status. This invoice is the only active unlinked invoice on the project."
                           if suggested else "Award-linked invoice awaiting further review." if linked
                           else "Unlinked invoice still needs award attachment.")
        require(f["queueBadge"] == int(suggested) and f["queueReason"] == digest(expected_reason), "queue-suggestion")
        if grants:
            require(f["matchChip"] == (digest(f"Possible award match {award['title']} (not linked)") if suggested else None), "queue-match")
        require(f["queueTarget"] == dict(origin=ORIGIN, path="/invoicing", invoiceId=expected_refs["probeId"],
                workspaceId=workspace_sha256, projectId=expected_refs["projectId"] if project else None,
                linkage="linked" if linked else "unlinked"), "queue-target")
        require(f["caveat"] == digest(CAVEAT), "eligibility")
        require(f["assignmentNotice"] is (stage in ("manual-selected", "manual-reviewed")), "assignment")
        if stage != "manual-selected":
            require(f["saveDisabled"] is (stage not in ("manual-reviewed", "unlink-selected", "suggested-selected")), "save-state")
        else:
            require(type(f["saveDisabled"]) is bool, "save-state")
        if stage in ("manual-selected", "manual-reviewed", "suggested-selected"):
            require(f["reviewNone"] is True and f["reviewDetails"] == 0 and f["reviewed"] == 0, "review")
        options = f["options"]
        require(len(options) == 2 and {opt["value"] for opt in options} == {None, digest(award["awardId"])}, "options")
        target = next(opt for opt in options if opt["value"] is not None)
        require(target == dict(value=digest(award["awardId"]), label=digest(award["title"] + (" (closed)" if closed else "")), disabled=closed), "options")
        require(next(opt for opt in options if opt["value"] is None) ==
                dict(value=None, label=digest("No linked funding award"), disabled=False), "options")
        if grants:
            require(set(f["summary"]) == {"Award-linked invoices", "Overdue", "Drafting", "Awaiting review or payment", "Possible award links"} and
                    f["summary"]["Award-linked invoices"] == "3" and f["summary"]["Drafting"] == "0" and
                    f["summary"]["Awaiting review or payment"] == ("0" if closed else "1") and
                    f["summary"]["Possible award links"] == ("1" if suggested else "0"), "summary")
            require(f["other"] == [] and f["totals"] == {}, "grants-shape")
        else:
            require(f["amountCents"] == probe_amount_cents and f["netCents"] == probe_amount_cents, "draft-amount")
            require(f["totals"] == totals, "totals")
            require(len(f["other"]) == 3 and len({r["id"] for r in f["other"]}) == 3, "other-links")
            for i, request in enumerate(requests):
                row = next((r for r in f["other"] if r["id"] == digest(request["invoiceId"])), None)
                # This synthetic fixture's submitted_to is empty. Do not weaken
                # this exact comparison for an unexplained account or project.
                require(row is not None and row["selected"] == digest(award["awardId"]) and
                        row["number"] == NUMBERS[i] and row["status"] == ["Paid", "Rejected", "Paid" if closed else "Submitted"][i] and
                        row["scope"] == digest("Project " + j["projectName"]) and
                        row["saved"] == [digest("Saved award: " + award["title"] + (" (closed)" if closed else "") + ".")], "other-links")
        require(frame["controls"] == (controls_for(surface) if stage == "neutral" else []), "controls")
    writes = report["writes"]
    require(len(writes) == (0 if closed else 2), "writes")
    for i, receipt in enumerate(writes):
        require(receipt == dict(action="link" if i == 0 else "unlink", status=200,
                invoiceId=expected_refs["probeId"], workspaceId=workspace_sha256,
                projectId=expected_refs["projectId"], awardId=expected_refs["awardId"] if i == 0 else None,
                invoiceStatus="draft", number="PROBE-OVER-CEILING", amountCents=probe_amount_cents,
                netCents=probe_amount_cents, payloadFields=["fundingAwardId", "reviewedLink", "workspaceId"],
                reviewedProjectId=None if i == 0 else expected_refs["projectId"],
                reviewedAwardId=None if i == 0 else expected_refs["awardId"],
                reviewedAwardProjectId=expected_refs["projectId"] if i == 0 else None), "write-receipt")
    rows = report["rows"]
    prefix = "project-suggestion-" + point + "-"
    require(len(rows) == 8 and {(r["screen"].removeprefix(prefix), r["width"], r["mode"]) for r in rows} == FRAMES and
            all(r["screen"].startswith(prefix) for r in rows), "scan-frames")
    require(report["rules"] == [] and all(r["consoleErrors"] == 0 and r["horizontalScroll"] is False and
            r["paneUnrolled"] is True and r["axe"]["serious"] == 0 and r["axe"]["critical"] == 0 for r in rows), "scan-quality")
    return dict(point=point, frames=8, observations=len(observations),
                writes=len(writes), policyReports=len(policies), domControls=sum(len(f["controls"]) for f in frames), acceptanceClaim=False)


def assess_with_controls(report, run, **context):
    """Exercise this independent assessment against actual serialized observations.

    No synthetic passing report is created. Each broken control must fail for
    its declared reason. These controls run on the lead's Linux host only.
    """
    result = assess(report, run, **context)
    harmless = copy.deepcopy(report)
    harmless["extraMetadata"] = "harmless"
    harmless["rows"].reverse()
    harmless["navigation"].reverse()
    for frame in harmless["observations"]:
        frame["baseline"]["facts"]["other"].reverse()
        frame["baseline"]["facts"]["options"].reverse()
    require(assess(harmless, run, **context) == result, "python-harmless")
    gi = next(i for i, f in enumerate(report["observations"]) if f["surface"] == "grants-awards")
    ii = next(i for i, f in enumerate(report["observations"]) if f["surface"] == "invoices-register" and f["stage"] == "neutral")
    g = ["observations", gi, "baseline", "facts"]
    inv = ["observations", ii, "baseline", "facts"]
    changes = [(["complete"], False, "identity"), (["origin"], "https://example.invalid", "identity"),
               (["app"], "0" * 40, "identity"), (["operator"], "0" * 40, "identity"),
               (["ciAppSha"], "0" * 40, "identity"),
               (["moduleSha256"], "0" * 64, "sources"), (["refs", "projectId"], "0" * 64, "refs"),
               (["sources", "award-job-journey.js"], "0" * 64, "sources"),
               (["originalStateUnchanged"], False, "original-evidence"), (["consoleErrors"], 1, "side-effects"),
               (["resume","project"], "0" * 64, "resume"),
               (["resume","via"], "direct", "resume"),
               (["resume","height"], 900, "resume"),
               (["unexpectedWriteCount"], 1, "side-effects"),
               (["policyReports"], [{"surface": "invoices", "disposition": "enforce", "directive": "script-src", "blocked": "eval"}], "policy"),
               (["policyReports"], [{"surface": "invoices", "disposition": "report", "directive": "script-src", "blocked": "eval"}]*33, "policy"),
               (["navigation", 0, "via"], "address bar", "navigation"),
               (g + ["status"], "Paid", "probe-state"), (g + ["scope"], "0" * 64, "project"),
               (g + ["selected"], "0" * 64, "selection"), (g + ["saved"], "0" * 64, "saved"),
               (g + ["suggestion"], "0" * 64, "suggestion"), (g + ["caveat"], None, "eligibility"),
               (g + ["queueIds"], [], "queue-ids"), (g + ["queueReason"], "0" * 64, "queue-suggestion"),
               (g + ["matchChip"], "0" * 64, "queue-match"), (inv + ["queueTarget", "projectId"], None, "queue-target"),
               (g + ["assignmentNotice"], True, "assignment"), (g + ["saveDisabled"], False, "save-state"),
               (g + ["options", 1, "disabled"], not (context["point"] == "closed"), "options"),
               (g + ["summary", "Possible award links"], "9", "summary"),
               (inv + ["netCents"], 1, "draft-amount"), (inv + ["totals", "Paid"], 1, "totals"),
               (inv + ["other", 0, "selected"], None, "other-links"),
               (["observations", gi, "controls", 0, "observed"], "failure", "controls"),
               (["rows"], report["rows"][:-1], "scan-frames"), (["rows", 0, "consoleErrors"], 1, "scan-quality")]
    # Remove one final frame. For the open report this retains all workflow rows.
    changes += [(["observations"], report["observations"][:-1], "frames")]
    if context["point"] == "open":
        reviewed = next(i for i, f in enumerate(report["observations"]) if f["stage"] == "manual-reviewed")
        changes += [(["writes", 0, "projectId"], "0" * 64, "write-receipt"),
                    (["writes", 1, "awardId"], report["refs"]["awardId"], "write-receipt"),
                    (["observations", reviewed, "baseline", "facts", "reviewNone"], False, "review")]
    else:
        changes += [(["writes"], [{}], "writes")]
    for keys, value, reason in changes:
        changed = copy.deepcopy(report)
        node = changed
        for key in keys[:-1]:
            node = node[key]
        node[keys[-1]] = value
        try:
            assess(changed, run, **context)
        except RuntimeError as error:
            require(str(error) == reason, "python-wrong-reason:" + reason)
        else:
            raise RuntimeError("python-missed:" + reason)
    for path in (("journey", "health", 0, "commit"), ("journey", "health", 1, "commit"), ("harness", "commit"), ("expectedCommit",)):
        altered = copy.deepcopy(run)
        target = altered
        for key in path[:-1]:
            target = target[key]
        value = target[path[-1]]
        target[path[-1]] = value[:-1] + ("0" if value[-1] != "0" else "1")
        try:
            assess(report, altered, **context)
        except RuntimeError as error:
            require(str(error) == "journey", "wrong-commit-refusal")
        else:
            raise RuntimeError("commit-refusal-missed")
    return {**result, "pythonHarmless": 1, "pythonBroken": len(changes)+4}


def verify_files(folder, role, *, expected_module_sha256, owner_hashes,
                 workspace_sha256, probe_amount_cents, expected_app, expected_operator,
                 expected_ci_app_sha, expected_sources, expected_operator_sources):
    """Read bounded synthetic reports and the original run, write nothing.

    Retain the input files and this result in the lead's normal custody manifest.
    Report integrity still depends on that custody and the reviewed implementation.
    """
    folder = Path(folder).resolve(strict=True)
    module_path = Path(__file__).with_suffix(".cjs")
    actual_module = hashlib.sha256(module_path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
    require(actual_module == expected_module_sha256, "module-file")
    raw_run = (folder / ("journey-" + role + ".json")).read_bytes()
    require(0 < len(raw_run) <= 2_097_152, "journey-size")
    run = json.loads(raw_run)
    results = {}
    for point in ("open", "closed"):
        relative = "pages/project-suggestion-" + point + ".json"
        target = folder / relative
        require(not target.is_symlink() and target.resolve(strict=True).is_relative_to(folder), "report-path")
        raw = target.read_bytes()
        require(0 < len(raw) <= 262144, "report-size")
        report = json.loads(raw)
        results[point] = {**assess_with_controls(report, run, point=point, role=role,
                            module_sha256=expected_module_sha256, owner_hashes=owner_hashes,
                            workspace_sha256=workspace_sha256, probe_amount_cents=probe_amount_cents,
                            expected_app=expected_app, expected_operator=expected_operator,
                            expected_ci_app_sha=expected_ci_app_sha, expected_sources=expected_sources,
                            expected_operator_sources=expected_operator_sources),
                         "file": relative, "sha256": hashlib.sha256(raw).hexdigest()}
    return dict(role=role, app=expected_app, operator=expected_operator, moduleSha256=actual_module,
                journeySha256=hashlib.sha256(raw_run).hexdigest(), points=results,
                acceptedHosted=False, acceptanceClaim=False)
