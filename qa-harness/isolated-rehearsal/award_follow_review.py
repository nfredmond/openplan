"""Independent serialized assessment. Import and run only in the lead's private runner."""
from pathlib import Path
from datetime import date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import copy
import hashlib
import itertools
import json
import math
import re
from decimal import Decimal

APP = "64f89d5ba534fc4b337b114f1db7f82be32e2c19"
OPERATOR_REFERENCE = "c7547483fd67be5028b27ff3e007a6215bc95e35"
VIEWS = ("grants-awards", "invoices-register")
FRAMES = set(itertools.product(VIEWS, (390, 1440), ("light", "dark")))
NUMBERS = ("INV-1", "INV-2", "INV-2A")
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z")
APP_SOURCES = {
    "../openplan/src/components/grants/grants-reimbursement-triage-section.tsx": "79faab7d72e1233cf20598cffc433550b7b6ac984c6a52566604a7bf4baf37e1",
    "../openplan/src/app/(app)/invoicing/_components/reimbursement-lane.tsx": "0b6ee82f934a264f2455eed3874dded836a30e245a1b49208f91d64bb236f108",
    "../openplan/src/lib/invoicing/invoice-records.ts": "78dba239b6ba02d2764080f1a558cc1f6f73de087521636aac2f4321504aba9a",
    "../openplan/src/components/invoicing/invoice-funding-award-linker.tsx": "63bed3c68a03dd4b2b1eeba6b28ec8e7fbb4b501235107f4b6200016ca683eba",
    "../openplan/src/components/grants/grants-awards-reimbursement-section.tsx": "1b254694ead39586c38565a85fa832e7b95438b953cb7bc9c08a3d1cdb5a8e01",
    "../openplan/src/components/invoicing/invoice-status-advance-button.tsx": "1ea5eabdedd7f3bbf73db6efe2e672f77f079c1e66bd72f55c5f4565733441f1",
    "../openplan/src/components/invoicing/invoice-register-amounts.tsx": "ea180e32c31eb614ee10c678160f10243a319f199fa1d5710474cba78c44f680",
    "../openplan/src/lib/operations/workspace-summary.ts": "5fdeee1771f092701e10d9ecb575a9743801f348635c8c6567dd38167d684625",
}
CLOCK_SOURCES = {'../openplan/src/components/grants/funding-award-closeout-control.tsx': '3243db096f5b2ac51abdb70312a756bde0f5a6cebc57fc30dd682dc57f5c548f', '../openplan/src/lib/time/workspace-calendar.ts': '78fc2ad2ee005a3a132bc20ac842da54ab5d74d757b2d15ed13f731c6396f293'}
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

RESTORATION = dict(dom=True, nodeIdentity=True, properties=True, focus=True,
                   selection=True, scroll=True, url=True)


def box(value, code):
    require(isinstance(value, list) and len(value) == 4 and
            all(type(n) in (int, float) and math.isfinite(n) for n in value) and
            value[2] > value[0] and value[3] > value[1], code)
    return value


def fits(inner, outer, code):
    inner, outer = box(inner, code), box(outer, code)
    require(inner[0] >= outer[0] - 2 and inner[1] >= outer[1] - 2 and
            inner[2] <= outer[2] + 2 and inner[3] <= outer[3] + 2, code)


def unclipped(witness, code):
    if witness is None:
        return
    require(isinstance(witness, dict) and witness.get("axis") in ("x", "y"), code)
    measured, limit = box(witness["box"], code), box(witness["limit"], code)
    a, b = (0, 2) if witness["axis"] == "x" else (1, 3)
    require(measured[a] >= limit[a] - 2 and measured[b] <= limit[b] + 2, code)


def cents(value):
    require(isinstance(value, str) and re.fullmatch(r"-?\d+\.\d{2}", value), "journey-money")
    return int(Decimal(value) * 100)


def currency(value):
    return f"${Decimal(value) / 100:,.2f}"


MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August",
          "September", "October", "November", "December")


def clock_moment(value, zone):
    """Use the standard-library timezone database, never browser-derived parts.

    Refuse missing IANA timezone data, including on Windows.
    """
    require(isinstance(zone, str) and 0 < len(zone) <= 128, "clock-calendar")
    require(isinstance(value, str) and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:?\d{2})", value), "clock-instant")
    try:
        instant = datetime.fromisoformat(value.replace("Z", "+00:00"))
        require(instant.tzinfo is not None, "clock-instant")
    except ValueError:
        raise RuntimeError("clock-instant") from None
    try:
        local = instant.astimezone(ZoneInfo(zone))
    except ZoneInfoNotFoundError:
        raise RuntimeError("calendar-zone-unavailable") from None
    except ValueError:
        raise RuntimeError("clock-calendar") from None
    return local.date().isoformat(), (f"{MONTHS[local.month - 1]} {local.day}, {local.year} "
                                     f"at {local.hour:02d}:{local.minute:02d} ({zone})")


def clock_basis(report, run):
    zone = run.get("workspacePlace", {}).get("timeZone")
    require(report.get("workspaceTimeZone") == run["journey"].get("workspaceTimeZone") == zone, "clock-calendar")
    close = run["journey"]["closeOut"]
    require(isinstance(close, dict), "clock-instant")
    closed_day, _ = clock_moment(close.get("closedAt"), zone)
    require(close.get("closedOn") == closed_day and
            ("workspaceTimeZone" not in close or close["workspaceTimeZone"] == zone), "clock-calendar")
    # The journey stores whole seconds. The database response also retains fractions.
    raw = run.get("clock", {}).get("closedAt")
    clock_moment(raw, zone)
    require(datetime.fromisoformat(raw.replace("Z", "+00:00")).replace(microsecond=0)
            == datetime.fromisoformat(close["closedAt"].replace("Z", "+00:00")), "clock-instant")
    # The source runner records createdAt for INV-2A only.
    clock_moment(run.get("clock", {}).get("createdAt"), zone)
    return zone


def assess_clock(facts, frame, run, point):
    observed = facts.get("clock")
    if frame["surface"] != VIEWS[0]:
        require(observed is None, "clock-identity")
        return
    award = run["journey"]["award"]
    require(isinstance(observed, dict) and set(observed) == {"awardId", "title", "status", "closed"}
            and observed["awardId"] == award["awardId"] and observed["title"] == award["title"], "clock-identity")
    require(observed["status"] == ("Closed out" if point == "closed" else "Open"), "clock-state")
    if point == "open":
        require(observed["closed"] is None, "clock-stamp")
    else:
        require(isinstance(observed["closed"], str) and bool(observed["closed"]), "clock-stamp")
        zone = run["workspacePlace"]["timeZone"]
        _, expected = clock_moment(run["journey"]["closeOut"]["closedAt"], zone)
        require(observed["closed"] == "Closed " + expected, "clock-value")


def paid_label(request):
    value = request.get("paidDate")
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value), "invoice-paid")
    try:
        require(date.fromisoformat(value).isoformat() == value, "invoice-paid")
    except ValueError:
        raise RuntimeError("invoice-paid") from None
    return "Paid " + value


def assess_geometry(facts, frame, run, point):
    """Recompute fits and expected labels from raw DOM measurements and saved IDs.

    Extrema include every visible descendant and every direct text Range in each
    named card. They are observations, not a second browser implementation.
    """
    geometry = facts["geometry"]
    page = geometry["page"]
    require(all(type(page[k]) in (int, float) and math.isfinite(page[k]) and page[k] > 0
                for k in ("viewport", "document", "body")) and
            page["viewport"] <= frame["width"] and page["document"] <= page["viewport"] + 2 and
            page["body"] <= page["viewport"] + 2, "page-geometry")
    grants = frame["surface"] == VIEWS[0]
    requests, award = run["journey"]["requests"], run["journey"]["award"]
    probe_id = "invoice-record-" + run["ids"]["overCeilingDraftId"]
    current_id = "invoice-record-" + requests[2]["invoiceId"]
    active_ids = {probe_id} | ({current_id} if point == "open" else set())
    sentence = (f"1 project needs reimbursement review. Check {run['journey']['projectName']} first. "
                "Outstanding requests total $45,000.00. The uninvoiced balance is $95,000.00.")
    guidance = facts["guidance"]
    if grants:
        require(isinstance(guidance, list) and (len(guidance) == 1 and guidance[0]["text"] == sentence
                if point == "open" else len(guidance) == 0), "guidance-copy")
        if point == "open":
            g = guidance[0]
            require((g["placement"], g["heading"]) in (("page-header", "Where to start"),
                    ("reimbursement-callout", "Where to start on reimbursements")) and
                    g["target"] == dict(origin="http://localhost:3590", path="/invoicing",
                        focus=requests[2]["invoiceId"], project=award["projectId"], linkage="linked", id=current_id),
                    "guidance-place")
    else:
        require(guidance is None, "guidance-copy")
    cards = geometry["cards"]
    wanted = {"active:" + i for i in active_ids}
    if grants:
        wanted |= {"summary:" + key for key in facts["summary"]} | {"award-stack"}
        if point == "open":
            wanted.add("guidance")
    else:
        wanted |= {"history:" + row["id"] for row in facts["history"]}
    require(isinstance(cards, list) and len(cards) == len(wanted) and {c["key"] for c in cards} == wanted,
            "geometry-content")
    for card in cards:
        parent = box(card["box"], "geometry-fit")
        require(type(card["elements"]) is int and 1 <= card["elements"] <= 1024 and
                type(card["fragments"]) is int and 1 <= card["fragments"] <= 4096, "geometry-fit")
        tokens = card["tokens"]
        for token in tokens:
            require(type(token["fragments"]) is int and 1 <= token["fragments"] <= 4096, "text-geometry")
            fits(token["textBox"], token["box"], "text-geometry")
            fits(token["box"], parent, "text-geometry")
            unclipped(token["clip"], "text-geometry")
        fits(card["descendants"], parent, "geometry-fit")
        fits(card["textBox"], parent, "geometry-fit")
        require(parent[0] >= -2 and parent[2] <= page["viewport"] + 2, "geometry-fit")
        unclipped(card["clip"], "geometry-fit")
        for axis in ("x", "y"):
            sizes = card["overflow"][axis]
            require(isinstance(sizes, dict) and all(type(sizes[k]) in (int, float) and math.isfinite(sizes[k])
                    for k in ("client", "scroll")) and sizes["client"] >= 0 and
                    0 <= sizes["scroll"] <= sizes["client"] + 2, "geometry-fit")
        expected = {}
        if card["key"].startswith(("active:", "history:")):
            record_id = card["key"].split(":", 1)[1]
            request = next((r for r in requests if "invoice-record-" + r["invoiceId"] == record_id), None)
            expected["number"] = request["number"] if request else "PROBE-OVER-CEILING"
            expected["amount"] = currency(cents(request["gross"]) - cents(request["retention"])) if request else None
            if grants and request:
                expected.update({"award-badge": award["title"], "award-chip": "Award " + award["title"]})
            elif card["key"].startswith("history:") and request:
                expected["award-badge"] = "Award " + award["title"]
            if card["key"].startswith("history:") and request:
                if request["number"] == "INV-2A":
                    _, created = clock_moment(run["clock"]["createdAt"], run["workspacePlace"]["timeZone"])
                    expected["recorded"] = "Recorded " + created
                is_paid = request["number"] == "INV-1" or (request["number"] == "INV-2A" and point == "closed")
                if is_paid:
                    expected["paid-date"] = paid_label(request)
        elif card["key"] == "award-stack":
            expected = {"project": run["journey"]["projectName"], "award": "Conditions: " + award["title"],
                        "outstanding": "Outstanding $45,000.00" if point == "open" else "Outstanding $0.00",
                        "uninvoiced": "Uninvoiced $95,000.00" if point == "open" else "Uninvoiced $0.00"}
            expected.update({"close-award": award["title"], "close-state": "Open" if point == "open" else "Closed out"})
            if point == "closed":
                _, closed = clock_moment(run["journey"]["closeOut"]["closedAt"], run["workspacePlace"]["timeZone"])
                expected["closed"] = "Closed " + closed
        elif card["key"] == "guidance":
            expected = {"copy": sentence}
        require(len(tokens) == len(expected) and {t["key"] for t in tokens} == set(expected), "geometry-content")
        for token in tokens:
            value = token["text"]
            require(isinstance(value, str) and 0 < len(value) <= 4096 and
                    (value == expected[token["key"]] if expected[token["key"]] is not None else
                     re.fullmatch(r"\$\d[\d,]*\.\d{2}", value) is not None), "geometry-content")
    if grants:
        outstanding = cents(requests[2]["gross"]) - cents(requests[2]["retention"])
        remaining = cents(award["ceiling"]) - cents(requests[0]["gross"]) - cents(requests[2]["gross"])
        require((outstanding, remaining) == (4500000, 9500000), "journey-money")
        require(facts["amountSplit"] == dict(stackId="award-stack-" + award["projectId"],
                outstanding="Outstanding $45,000.00" if point == "open" else "Outstanding $0.00",
                uninvoiced="Uninvoiced $95,000.00" if point == "open" else "Uninvoiced $0.00"), "amount-split")
    else:
        require(facts["amountSplit"] is None, "amount-split")
    action = facts["rejectAction"]
    if point == "closed":
        require(action is None, "reject-action")
    else:
        require(isinstance(action, dict) and action.get("id") == current_id and
                action.get("label") == "Mark rejected" and action.get("disabled") is False and
                action.get("ariaDisabled") != "true" and type(action.get("tabIndex")) is int and
                action["tabIndex"] >= 0 and action.get("hit") is True and
                action.get("scrollRestored") is True and action.get("measurement") == "scrolled-center-hit-test",
                "reject-action")
        viewport = action["viewport"]
        require(isinstance(viewport, list) and len(viewport) == 2 and
                all(type(n) in (int, float) and math.isfinite(n) and n > 0 for n in viewport) and
                viewport[0] == page["viewport"] and viewport[1] == 900, "reject-action")
        fits(action["box"], [0, 0, *viewport], "reject-action")
        unclipped(action["clip"], "reject-action")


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
    controls += [("geometry-metadata", "pass"), ("child-clip", "text-geometry"),
                 ("text-box", "text-geometry"), ("card-escape", "geometry-fit"), ("page-overflow", "page-geometry")]
    if surface == VIEWS[0]:
        controls += [("amount-split", "amount-split"), ("amount-uninvoiced", "amount-split")]
        controls += ([("guidance-whitespace", "pass"), ("guidance-split", "guidance-copy"),
                      ("guidance-remove", "guidance-copy"), ("guidance-target", "guidance-place")] if point == "open"
                     else [("guidance-stale", "guidance-copy")])
    if surface == VIEWS[1] or point == "open":
        controls += [("geometry-value", "geometry-content")]
    controls += ([("action-remove", "reject-action"), ("action-disabled", "reject-action")] if point == "open"
                 else [("action-unexpected", "reject-action")])
    if surface == VIEWS[0]:
        controls += [("clock-metadata", "pass"), ("clock-identity", "clock-identity"),
                     ("clock-duplicate", "clock-identity"), ("clock-state", "clock-state")]
        controls += ([("clock-whitespace", "pass"), ("clock-missing", "clock-stamp"),
                      ("clock-date", "clock-value"), ("clock-zone", "clock-value"), ("clock-clip", "text-geometry")]
                     if point == "closed" else [("clock-unexpected", "clock-stamp")])
    else:
        controls += [("invoice-clock-metadata", "pass"), ("invoice-recorded", "invoice-recorded"),
                     ("invoice-recorded-zone", "invoice-recorded"), ("invoice-paid", "invoice-paid")]
        if point == "open":
            controls += [("invoice-paid-unexpected", "invoice-paid")]
    return [dict(name=n, expected=code, observed=code, restored=True, restoration=RESTORATION.copy()) for n, code in controls]


def assess(report, run, *, expected_sources, module_sha256, role, point):
    """Reject partial matrices and independently compare DOM facts to saved journey IDs.

    The completed run supplies the actual IDs, project name, award title and status
    history. Report booleans never substitute for identity and field comparisons.
    """
    require(report.get("schema") == "openplan.award_follow_review.v1"
            and report.get("app") == APP and report.get("operatorReference") == OPERATOR_REFERENCE
            and report.get("acceptanceClaim") is False and report.get("projectSuggestionExercised") is False
            and report.get("complete") is True and report.get("role") == role
            and report.get("point") == point and point in ("open", "closed")
            and role in ("county", "city", "tribal-area"), "identity")
    require(report.get("moduleSha256") == module_sha256 and
            report.get("sourceSha256") == {**expected_sources, **APP_SOURCES, **CLOCK_SOURCES}, "sources")
    require(all(name not in expected_sources or expected_sources[name] == digest
                for name, digest in {**APP_SOURCES, **CLOCK_SOURCES}.items()), "sources")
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
    clock_basis(report, run)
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
        assess_clock(f, frame, run, point)
        assess_geometry(f, frame, run, point)
        expected_controls = control_plan(frame["surface"], point)
        require(frame["controls"] == expected_controls and all(c["restored"] is True and
                set(c["restoration"]) == set(RESTORATION) and
                all(v is True for v in c["restoration"].values()) for c in frame["controls"]), "controls")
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
        frame["baseline"]["facts"]["geometry"]["cards"].reverse()
        for card in frame["baseline"]["facts"]["geometry"]["cards"]:
            card["tokens"].reverse()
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
    # Exercise each surface, width and theme. Reports cannot replace a missing
    # measurement with a success flag, nor retain a stale restoration receipt.
    for index, frame in enumerate(report["observations"]):
        f = frame["baseline"]["facts"]
        at = ["observations", index, "baseline", "facts"]
        geom = at + ["geometry"]
        card_index = next(i for i, c in enumerate(f["geometry"]["cards"]) if c["key"].startswith("active:"))
        c = f["geometry"]["cards"][card_index]
        card_path = geom + ["cards", card_index]
        token_index = next(i for i, t in enumerate(c["tokens"]) if t["key"] == "number")
        t = c["tokens"][token_index]
        token_path = card_path + ["tokens", token_index]
        escaped = c["descendants"].copy()
        escaped[3] = c["box"][3] + 20
        text_escape = t["textBox"].copy()
        text_escape[2] = t["box"][2] + 20
        clip = {"axis": "x", "box": [0, 0, 30, 20], "limit": [0, 0, 1, 20]}
        mutations += [
            (geom + ["page", "document"], frame["width"] + 100, "page-geometry"),
            (geom + ["cards"], f["geometry"]["cards"][:-1], "geometry-content"),
            (card_path + ["descendants"], escaped, "geometry-fit"),
            (card_path + ["clip"], clip, "geometry-fit"),
            (card_path + ["overflow", "x"], dict(client=10, scroll=100), "geometry-fit"),
            (token_path + ["textBox"], text_escape, "text-geometry"),
            (token_path + ["clip"], clip, "text-geometry"),
            (token_path + ["text"], "WRONG-INVOICE", "geometry-content"),
            (card_path + ["tokens"], [], "geometry-content"),
        ]
        mutations += [(["observations", index, "controls", 0, "restoration", flag], False, "controls")
                      for flag in RESTORATION]
        mutations += [(["observations", index, "controls", 0, "restoration", "dom"], 1, "controls")]
        if frame["surface"] == VIEWS[0]:
            mutations += [(at + ["amountSplit", "outstanding"], "Outstanding $95,000.00", "amount-split"),
                          (at + ["amountSplit", "uninvoiced"], "Uninvoiced $45,000.00", "amount-split")]
            if context["point"] == "open":
                mutations += [(at + ["guidance"], [], "guidance-copy"),
                              (at + ["guidance", 0, "text"], "Outstanding requests total $95,000.00.", "guidance-copy"),
                              (at + ["guidance", 0, "placement"], "other", "guidance-place"),
                              (at + ["guidance", 0, "target", "focus"], report["refs"]["probeId"], "guidance-place")]
            else:
                mutations += [(at + ["guidance"], [dict(text="Stale reimbursement review")], "guidance-copy")]
        if context["point"] == "open":
            mutations += [(at + ["rejectAction"], None, "reject-action"),
                          (at + ["rejectAction", "id"], "invoice-record-" + report["refs"]["probeId"], "reject-action"),
                          (at + ["rejectAction", "disabled"], True, "reject-action"),
                          (at + ["rejectAction", "ariaDisabled"], "true", "reject-action"),
                          (at + ["rejectAction", "label"], "Reject", "reject-action"),
                          (at + ["rejectAction", "tabIndex"], -1, "reject-action"),
                          (at + ["rejectAction", "hit"], False, "reject-action"),
                          (at + ["rejectAction", "scrollRestored"], False, "reject-action"),
                          (at + ["rejectAction", "clip"], clip, "reject-action"),
                          (at + ["rejectAction", "box"], [-100, 0, -50, 20], "reject-action")]
        else:
            mutations += [(at + ["rejectAction"], dict(label="Mark rejected"), "reject-action")]
    for index, frame in enumerate(report["observations"]):
        facts = frame["baseline"]["facts"]
        at = ["observations", index, "baseline", "facts"]
        if frame["surface"] == VIEWS[0]:
            mutations += [(at + ["clock", "awardId"], report["refs"]["probeId"], "clock-identity"),
                          (at + ["clock", "title"], "WRONG AWARD", "clock-identity"),
                          (at + ["clock", "status"], "Unknown", "clock-state"),
                          (at + ["clock", "closed"], "Closed stale date" if context["point"] == "open" else None, "clock-stamp")]
            if context["point"] == "closed":
                value = facts["clock"]["closed"]
                mutations += [(at + ["clock", "closed"], re.sub(r"\d{4}", "1900", value), "clock-value"),
                              (at + ["clock", "closed"], value.replace(report["workspaceTimeZone"], "Invalid/Zone"), "clock-value")]
        for card_index, card in enumerate(facts["geometry"]["cards"]):
            for token_index, token in enumerate(card["tokens"]):
                if token["key"] in {"closed", "close-award", "close-state", "recorded", "paid-date"}:
                    token_at = at + ["geometry", "cards", card_index, "tokens", token_index]
                    mutations += [(token_at + ["text"], "WRONG CLOCK VALUE", "geometry-content"),
                                  (token_at + ["clip"], {"axis": "x", "box": [0, 0, 30, 20], "limit": [0, 0, 1, 20]}, "text-geometry")]
    mutations += [(["workspaceTimeZone"], "Invalid/Zone", "clock-calendar")]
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
    bad_run = copy.deepcopy(run)
    bad_run["journey"]["requests"][0]["gross"] = "not-money"
    try:
        assess(report, bad_run, **context)
    except RuntimeError as error:
        require(str(error) == "journey-money", "python-wrong-refusal:journey-money")
    else:
        raise RuntimeError("python-missed:journey-money")
    # Mutate the independent journey, keeping all report observations intact.
    run_mutations = [
        (["workspacePlace", "timeZone"], "Etc/GMT+12" if report["workspaceTimeZone"] != "Etc/GMT+12" else "Etc/GMT-14", "clock-calendar"),
        (["journey", "workspaceTimeZone"], "Invalid/Zone", "clock-calendar"),
        (["clock", "closedAt"], "1900-01-01T00:00:00Z", "clock-instant"),
        (["journey", "closeOut", "closedOn"], "1900-01-01", "clock-calendar"),
        (["journey", "closeOut", "closedAt"], "not-an-instant", "clock-instant"),
        (["clock", "createdAt"], "1900-01-01T00:00:00Z", "geometry-content"),
        (["journey", "requests", 0, "paidDate"], "1900-01-01", "geometry-content"),
        (["journey", "requests", 0, "paidDate"], "2026-02-30", "invoice-paid"),
    ]
    if context["point"] == "closed":
        run_mutations += [(["journey", "requests", 2, "paidDate"], "1900-01-01", "geometry-content")]
    for keys, value, reason in run_mutations:
        changed = copy.deepcopy(run)
        node = changed
        for key in keys[:-1]:
            node = node[key]
        node[keys[-1]] = value
        try:
            assess(report, changed, **context)
        except RuntimeError as error:
            require(str(error) == reason, "python-wrong-refusal:" + reason)
        else:
            raise RuntimeError("python-missed:" + reason)
    # A mutually consistent forged calendar must still disagree with the DOM.
    changed_run, changed_report = copy.deepcopy(run), copy.deepcopy(report)
    zone = "Etc/GMT+12" if report["workspaceTimeZone"] != "Etc/GMT+12" else "Etc/GMT-14"
    changed_run["workspacePlace"]["timeZone"] = zone
    changed_run["journey"]["workspaceTimeZone"] = zone
    changed_report["workspaceTimeZone"] = zone
    close = changed_run["journey"]["closeOut"]
    close["closedOn"] = clock_moment(close["closedAt"], zone)[0]
    if "workspaceTimeZone" in close:
        close["workspaceTimeZone"] = zone
    try:
        assess(changed_report, changed_run, **context)
    except RuntimeError as error:
        require(str(error) == ("clock-value" if context["point"] == "closed" else "geometry-content"),
                "python-wrong-refusal:paired-calendar")
    else:
        raise RuntimeError("python-missed:paired-calendar")
    # Change a valid close instant and its date together, without touching DOM.
    changed_run = copy.deepcopy(run)
    close = changed_run["journey"]["closeOut"]
    close["closedAt"] = "1900-01-01T00:00:00Z"
    changed_run["clock"]["closedAt"] = close["closedAt"]
    close["closedOn"] = clock_moment(close["closedAt"], report["workspaceTimeZone"])[0]
    if context["point"] == "closed":
        try:
            assess(report, changed_run, **context)
        except RuntimeError as error:
            require(str(error) == "clock-value", "python-wrong-refusal:paired-date")
        else:
            raise RuntimeError("python-missed:paired-date")
    return {**result, "pythonHarmless": 1,
            "pythonBroken": len(mutations) + 1 + len(run_mutations) + 1 + (context["point"] == "closed")}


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
