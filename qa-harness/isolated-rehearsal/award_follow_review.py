"""Independent serialized assessment. Import and run only in the lead's private runner."""
from pathlib import Path
import copy
import hashlib
import itertools
import json
import re

APP = "2ccc3171a77435955ae873f50dc6a443ad532177"
OPERATOR_REFERENCE = "c7547483fd67be5028b27ff3e007a6215bc95e35"
VIEWS = ("grants-awards", "invoices-register")
FRAMES = set(itertools.product(VIEWS, (390, 1440), ("light", "dark")))
NUMBERS = ("INV-1", "INV-2", "INV-2A")
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z")
APP_SOURCES = {
    "../openplan/src/components/grants/grants-reimbursement-triage-section.tsx": "169e1b0e60cb84f272a0e8f213fe5a7e3813fea41d2963512a7d8344b38a6615",
    "../openplan/src/app/(app)/invoicing/_components/reimbursement-lane.tsx": "809b05c4254b96e0c03914492d5c9593ac060cd46f0691b9747f10ddd69707fa",
    "../openplan/src/lib/invoicing/invoice-records.ts": "78dba239b6ba02d2764080f1a558cc1f6f73de087521636aac2f4321504aba9a",
    "../openplan/src/components/invoicing/invoice-funding-award-linker.tsx": "63bed3c68a03dd4b2b1eeba6b28ec8e7fbb4b501235107f4b6200016ca683eba",
}
GRANTS_COPY = (
    "This list shows up to five invoice follow-ups, including unlinked drafts and possible award matches. "
    "Counts cover all invoices loaded for this page. Suggested matches still need a link. Drafts do not count as claims."
)
INVOICES_COPY = "Up to three follow-ups are shown. Paid and rejected invoices stay in the register."
CLAIMS = {
    "suggestion": re.compile(r"\bpossible\s+(?:award\s+)?(?:match|link)|\bsuggested award|\bexact award relink", re.I),
    "eligibility": re.compile(r"\beligib(?:le|ility)\b", re.I),
    "clearance": re.compile(r"\bqueue clear\b|\bno (?:active |reimbursement )?(?:invoices?|requests?|triage|follow-up) (?:items|records)|\ball (?:invoices|requests) (?:settled|paid|cleared)|\bnothing (?:left|to review)\b", re.I),
}


def require(ok, code):
    if not ok:
        raise RuntimeError(code)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def control_plan(surface, point):
    controls = [("whitespace", "pass"), ("row-order", "pass")]
    controls += [("title", "title"), ("copy", "copy"), ("count", "count"),
                 ("hide-row", "active-ids"), ("settled-row", "active-ids"),
                 ("number", "active-numbers"), ("probe-state", "probe-state"),
                 ("probe-scope", "probe-scope")]
    if surface == VIEWS[0]:
        controls += [("summary-counts", "summary-counts"), ("overdue-copy", "summary-copy"), ("awaiting-copy", "summary-copy"), ("summary-copy", "summary-copy")]
    else:
        controls += [("draft-status", "probe-state")]
        controls += [(name, name) for name in ("active-links", "history-ids", "history-numbers",
                     "history-state", "history-linkage", "history-scope", "history-resubmission")]
    if point == "open":
        if surface == VIEWS[1]:
            controls += [("submitted-status", "active-state")]
        controls += [("active-state", "active-state"), ("active-scope", "active-scope")]
    controls += [(name, name) for name in ("suggestion", "eligibility", "clearance", "structure")]
    return [dict(name=n, expected=code, observed=code, restored=True) for n, code in controls]


def assess(report, run, *, expected_sources, module_sha256, role, point):
    """Reject partial matrices and independently compare DOM facts to saved journey IDs.

    The completed run supplies the actual IDs, project name, award title and status
    history. Report booleans never substitute for identity and field comparisons.
    """
    require(report.get("schema") == "openplan.award_follow_review.v1"
            and report.get("app") == APP and report.get("operatorReference") == OPERATOR_REFERENCE
            and report.get("acceptanceClaim") is False and report.get("projectSuggestionExercised") is False
            and report.get("complete") is True and report.get("role") == role
            and report.get("point") == point and point in ("open", "closed"), "identity")
    require(report.get("moduleSha256") == module_sha256 and
            report.get("sourceSha256") == {**expected_sources, **APP_SOURCES}, "sources")
    require(all(name not in expected_sources or expected_sources[name] == digest
                for name, digest in APP_SOURCES.items()), "sources")
    require(run["expectedCommit"] == APP and run["mode"] == "rehearsal"
            and run["baseUrl"] == "http://localhost:3590" and run["stoppedAt"] is None, "journey")
    journey = run["journey"]
    require(journey["role"] == role and journey.get("closeOut") is not None, "journey")
    requests = journey["requests"]
    ids = run["ids"]
    award = journey["award"]
    require(len(requests) == 3 and [r["number"] for r in requests] == list(NUMBERS)
            and [r["history"][-1]["status"] for r in requests] == ["paid", "rejected", "paid"]
            and any(h["status"] == "submitted" for h in requests[2]["history"]), "journey-requests")
    actual_ids = [r["invoiceId"] for r in requests] + [ids["overCeilingDraftId"]]
    require(len(set(actual_ids)) == 4 and all(UUID.fullmatch(s) for s in actual_ids)
            and UUID.fullmatch(award["awardId"]) and UUID.fullmatch(award["projectId"])
            and ids["awardId"] == award["awardId"] and ids["projectId"] == award["projectId"], "journey-ids")
    open_point = point == "open"
    statuses = ["paid", "rejected", "submitted" if open_point else "paid"]
    expected_refs = dict(probeId=actual_ids[3], projectId=award["projectId"], awardId=award["awardId"],
                         requests=[dict(id=r["invoiceId"], number=r["number"], status=statuses[i])
                                   for i, r in enumerate(requests)])
    require(report["refs"] == expected_refs, "refs")
    observations = report["observations"]
    require(len(observations) == 8 and {(f["surface"], f["width"], f["theme"]) for f in observations} == FRAMES, "frames")
    expected_active = {"invoice-record-" + actual_ids[3]}
    if open_point:
        expected_active.add("invoice-record-" + actual_ids[2])
    project_label = "Project " + journey["projectName"]
    total_controls = 0
    for frame in observations:
        grants = frame["surface"] == VIEWS[0]
        require(frame["restored"] is True and "code" not in frame and frame["baseline"]["ok"] is True, "state")
        require(frame["navigation"] == dict(via="visible existing link or tab", width=frame["width"]), "navigation")
        f = frame["baseline"]["facts"]
        require(f["title"] == ("Reimbursements to review" if grants else "Invoices to review"), "title")
        require(f["copy"] == (GRANTS_COPY if grants else INVOICES_COPY), "copy")
        count = 2 if open_point else 1
        require(f["countLabel"] == (f"{count} follow-up{'s' if open_point else ''} shown" if grants else f"Top {count}"), "count")
        active = f["active"]
        require(len(active) == count and {r["id"] for r in active} == expected_active, "active-ids")
        require(all(r["number"] == ("PROBE-OVER-CEILING" if r["id"] == "invoice-record-" + actual_ids[3] else "INV-2A") for r in active), "active-numbers")
        probe = next(r for r in active if r["id"] == "invoice-record-" + actual_ids[3])
        current = next((r for r in active if r is not probe), None)
        if grants:
            require(probe["badges"][0] == "Draft", "probe-state")
            require("Project Not linked" in probe["chips"] and "Award Not linked" in probe["chips"], "probe-scope")
            if current:
                require(current["badges"][0] == "Submitted" and award["title"] in current["badges"], "active-state")
                require(project_label in current["chips"] and "Award " + award["title"] in current["chips"], "active-scope")
            summary = f["summary"]
            require(set(summary) == {"Award-linked invoices", "Overdue", "Drafting", "Awaiting review or payment", "Possible award links"}
                    and {key: summary[key]["value"] for key in ("Award-linked invoices", "Drafting", "Awaiting review or payment", "Possible award links")}
                    == {"Award-linked invoices": "3", "Drafting": "0", "Awaiting review or payment": "1" if open_point else "0", "Possible award links": "0"}, "summary-counts")
            require(summary["Award-linked invoices"]["detail"] == "Invoices with a saved award link, including drafts."
                    and summary["Overdue"]["detail"] == "Linked invoices past their due date."
                    and summary["Awaiting review or payment"]["detail"] == "Linked invoices in internal review, submitted or approved for payment."
                    and summary["Drafting"]["detail"] == "Draft invoices linked to awards. These amounts remain unclaimed."
                    and summary["Possible award links"]["detail"] == "Invoices with one possible award on the same project. The link still needs confirmation.", "summary-copy")
            require(f["history"] == [], "history-ids")
        else:
            require(probe["badges"][0] == "Draft" and "Unlinked" in probe["badges"] and "Award-linked" not in probe["badges"] and "Outstanding" not in probe["badges"], "probe-state")
            require(probe["scope"] == "Workspace-level record", "probe-scope")
            for row in active:
                is_probe = row is probe
                require(row["target"] == dict(origin="http://localhost:3590", path="/invoicing", id=row["id"],
                        focus=row["id"].removeprefix("invoice-record-"), linkage="unlinked" if is_probe else "linked",
                        project=None if is_probe else award["projectId"]), "active-links")
            if current:
                require(current["badges"][0] == "Submitted" and "Award-linked" in current["badges"] and "Outstanding" in current["badges"] and "Unlinked" not in current["badges"], "active-state")
                require(current["scope"].startswith(project_label), "active-scope")
            history = f["history"]
            require(len(history) == 4 and {r["id"] for r in history} == {"invoice-record-" + i for i in actual_ids}, "history-ids")
            for row in history:
                index = actual_ids.index(row["id"].removeprefix("invoice-record-"))
                require(row["number"] == ("PROBE-OVER-CEILING" if index == 3 else NUMBERS[index]), "history-numbers")
                require(row["status"] == (["Paid", "Rejected", "Submitted" if open_point else "Paid", "Draft"][index]), "history-state")
                require(row["savedAwardValue"] == ("" if index == 3 else award["awardId"]), "history-linkage")
                require((row["scope"] == "Workspace-level record") if index == 3 else
                        (row["scope"] == project_label or row["scope"].startswith(project_label + " · ")), "history-scope")
                require(row["resubmits"] == (["Resubmits INV-2"] if index == 2 else []), "history-resubmission")
        for field in ("suggestion", "eligibility", "clearance"):
            def no_claim(row):
                raw = row["claims"]["text"]
                require(isinstance(raw, str) and len(raw) <= 16000, "claim-text")
                text = raw.replace("A project match does not establish reimbursement eligibility.", "").replace(
                    "Reimbursement eligibility remains unassessed.", "")
                return row["claims"][field] is False and CLAIMS[field].search(text) is None
            require(all(no_claim(row) for row in [*active, *f["history"]])
                    and (field != "clearance" or (f["clearance"] is False and CLAIMS["clearance"].search(f["queueText"]) is None)), field)
        expected_controls = control_plan(frame["surface"], point)
        require(frame["controls"] == expected_controls, "controls")
        total_controls += len(expected_controls)
    rows = report["rows"]
    prefix = "follow-review-" + point + "-"
    require(len(rows) == 8 and {(r["screen"].removeprefix(prefix), r["width"], r["mode"]) for r in rows} == FRAMES
            and all(r["screen"].startswith(prefix) for r in rows), "scan-frames")
    require(report["rules"] == [] and all(r["consoleErrors"] == 0 and r["horizontalScroll"] is False
            and r["paneUnrolled"] is True and r["axe"]["serious"] == 0 and r["axe"]["critical"] == 0 for r in rows), "scan-quality")
    return dict(frames=8, domControls=total_controls, projectSuggestionExercised=False, acceptanceClaim=False)


def assess_with_controls(report, run, **context):
    """Lead-executed Python controls use actual observed records, never invented fixtures."""
    result = assess(report, run, **context)
    harmless = copy.deepcopy(report)
    harmless["unrelatedNote"] = "Harmless extra metadata"
    for frame in harmless["observations"]:
        frame["baseline"]["facts"]["active"].reverse()
        frame["baseline"]["facts"]["history"].reverse()
    require(assess(harmless, run, **context) == result, "python-harmless")
    grants = next(i for i, f in enumerate(report["observations"]) if f["surface"] == VIEWS[0])
    invoices = next(i for i, f in enumerate(report["observations"]) if f["surface"] == VIEWS[1])
    g = ["observations", grants, "baseline", "facts"]
    inv = ["observations", invoices, "baseline", "facts"]
    probe_index = next(i for i, r in enumerate(report["observations"][invoices]["baseline"]["facts"]["active"]) if r["number"] == "PROBE-OVER-CEILING")
    mutations = [
        (["complete"], False, "identity"), (["moduleSha256"], "0" * 64, "sources"),
        (["refs", "probeId"], report["refs"]["requests"][0]["id"], "refs"),
        (["observations"], report["observations"][:-1], "frames"),
        (["observations", grants, "restored"], False, "state"),
        (["observations", grants, "navigation", "via"], "address bar", "navigation"),
        (g + ["title"], "Queue clear", "title"), (g + ["copy"], "All eligible", "copy"),
        (g + ["countLabel"], "0 follow-ups shown", "count"),
        (g + ["active", 0, "id"], "invoice-record-" + report["refs"]["requests"][0]["id"], "active-ids"),
        (g + ["active", 0, "number"], "WRONG", "active-numbers"),
        (g + ["summary", "Award-linked invoices", "value"], "4", "summary-counts"),
        (g + ["summary", "Drafting", "detail"], "Drafts are claimed", "summary-copy"),
        (g + ["summary", "Overdue", "detail"], "Paid invoices", "summary-copy"),
        (g + ["summary", "Awaiting review or payment", "detail"], "Unlinked invoices", "summary-copy"),
        (inv + ["active", probe_index, "badges", 0], "Paid", "probe-state"),
        (inv + ["active", probe_index, "badges"], ["Draft", "Award-linked"], "probe-state"),
        (inv + ["active", probe_index, "scope"], "Wrong project", "probe-scope"),
        (inv + ["active", probe_index, "target", "linkage"], "linked", "active-links"),
        (inv + ["history", 0, "id"], "invoice-record-00000000-0000-0000-0000-000000000000", "history-ids"),
        (inv + ["history", 0, "number"], "WRONG", "history-numbers"),
        (inv + ["history", 0, "status"], "Unknown", "history-state"),
        (inv + ["history", 0, "savedAwardValue"], "wrong", "history-linkage"),
        (inv + ["history", 0, "scope"], "wrong", "history-scope"),
        (inv + ["history", 0, "resubmits"], ["Resubmits WRONG"], "history-resubmission"),
        (g + ["active", 0, "claims", "text"], "Possible award match", "suggestion"),
        (g + ["active", 0, "claims", "text"], "Reimbursement eligibility confirmed", "eligibility"),
        (g + ["active", 0, "claims", "text"], "Queue clear", "clearance"),
        (g + ["queueText"], "Queue clear", "clearance"),
        (g + ["clearance"], True, "clearance"),
        (["observations", grants, "controls", 0, "observed"], "failure", "controls"),
        (["rows"], report["rows"][:-1], "scan-frames"),
        (["rows", 0, "consoleErrors"], 1, "scan-quality"),
    ]
    if context["point"] == "open":
        active_index = next(i for i, r in enumerate(report["observations"][invoices]["baseline"]["facts"]["active"]) if r["number"] == "INV-2A")
        mutations += [(inv + ["active", active_index, "badges", 0], "Draft", "active-state"),
                      (inv + ["active", active_index, "badges"], ["Submitted", "Award-linked"], "active-state"),
                      (inv + ["active", active_index, "scope"], "Wrong project", "active-scope")]
    for keys, value, reason in mutations:
        changed = copy.deepcopy(report)
        node = changed
        for key in keys[:-1]:
            node = node[key]
        node[keys[-1]] = value
        try:
            assess(changed, run, **context)
        except RuntimeError as error:
            require(str(error) == reason, "python-wrong-refusal:" + reason)
        else:
            raise RuntimeError("python-missed:" + reason)
    return {**result, "pythonHarmless": 1, "pythonBroken": len(mutations)}


def verify_files(folder, role, *, expected_sources, expected_module_sha256):
    """Read only these synthetic reports and journey. Return JSON-serializable results.

    The caller must retain these files in its existing hashed manifest. This
    function adds no writes, runtime operations or claim of complete acceptance.
    """
    folder = Path(folder)
    run_raw = (folder / ("journey-" + role + ".json")).read_bytes()
    run = json.loads(run_raw)
    module_sha = sha(Path(__file__).with_suffix(".cjs").read_bytes())
    require(module_sha == expected_module_sha256 and re.fullmatch(r"[0-9a-f]{64}", module_sha), "module-file")
    results = {}
    for point in ("open", "closed"):
        filename = "pages/award-follow-review-" + point + ".json"
        raw = (folder / filename).read_bytes()
        require(0 < len(raw) <= 196608, "report-size")
        report = json.loads(raw)
        result = assess_with_controls(report, run, expected_sources=expected_sources,
                                      module_sha256=module_sha, role=role, point=point)
        results[point] = {**result, "file": filename, "sha256": sha(raw)}
    return dict(role=role, app=APP, moduleSha256=module_sha, journeySha256=sha(run_raw), points=results,
                acceptedHosted=False, projectSuggestionExercised=False)
