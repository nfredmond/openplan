# OpenPlan known issues

What is open or accepted, one row each: 114 open and 189 accepted. **Open** means a change to OpenPlan
would fix it. **Accepted** means it stays, for the reason in the last column.
Closed rows, each row's dated history and its full earlier wording are in
[KNOWN_ISSUES_CLOSED.md](KNOWN_ISSUES_CLOSED.md). Work is scheduled only in
[the roadmap](../ROADMAP.md). OpenPlan also runs as a public hosted site (see
[the cutover record](HOSTED_LIVE_2026-10-11.md)), so a defect there affects real accounts.

Tidied December 29, 2026 (UTC) against the code, from the 458 KB register that stood before.
Rows are grouped by the module a user meets them in.

## Rules

- Add a row only from a test, browser journey, drill, primary-source review, or
  user report.
- A release blocker is data loss, tenant isolation failure, false consequential
  output, or an unverified required migration/recovery path.
- Close a finding only with linked evidence that could have failed.

## Keeping this file short

- One row per id, in one of the two files, never both. An id keeps its spelling for good and is never reused.
- A new row takes the day's next free number: `KI-YYYY-MM-DD-NNN` for a defect, `KL-YYYY-MM-DD-NNN` for a limit that is accepted as written.
- Severity is the rating the row was given: Critical, High, Medium or Low. `Limit` is a stated limit that was never rated. `Record` is a dated record of what ran, kept for the limits it states. "Was High" gives the earlier rating of a row that is now partly fixed.
- Say what a user meets in plain words, then what would fix it or why it stays. Keep code paths and proof for the closed file.
- To close a row, delete it here and lower the count in the first line. In [KNOWN_ISSUES_CLOSED.md](KNOWN_ISSUES_CLOSED.md), add one line to the top section saying what fixed it and the proof. If that file quotes the row's earlier wording, take the `> ` off that line and move it to the table above the quote. If it does not, move the row itself to a table there. If only part is fixed, shorten the row here to what remains and add the fixed part to that file's list of parts.
- `openplan/src/test/known-issues-ids-are-unique.test.ts` refuses an id that appears twice or in both files, a closing line for a row that is still here, and a count in the first line that does not match the rows.

## Projects

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-08-31-013 | Medium | Open | A project with an uploaded boundary can have its jurisdiction declared separately. Whether readiness then answers was not rechecked in a browser. | A browser check of readiness for a declared jurisdiction. |
| KI-2026-09-05-039 | Medium | Open | Some summaries can say a project has no study area while its maps use an uploaded or inherited one. The project page and campaign map step are fixed. The rest were not rechecked. | One study-area status used by every summary. |
| KI-2026-11-01-001 | Medium, was High | Open | Tribal areas and New England towns can be chosen as places, but tract data does not load for them, and tribal areas are not ranked by population in search. | Tract loading across counties is a large change. |
| KI-2026-11-02-020 | Medium, was Critical | Open | Large crash pulls now store. Other writes that touch a project with a large boundary, such as files, comments and model outputs, are still slow. | Stop the project trigger converting the whole row to JSON. Needs a migration. |
| KL-2026-09-04-003 | Medium | Accepted | Loading an exported project list back creates new projects and never updates the ones it came from. The preview now warns when a row matches a project OpenPlan already has. A project's place is not restored. | Stays: import only creates. Change an existing project on its own page. |
| KL-2026-09-04-004 | Medium | Open | The project GeoPackage leaves out model traffic links and land use designations. | Add both layers to the file. |
| KI-2026-08-31-016 | Low | Open | The project import preview warns that a name already exists but counts zero conflicts. | Count existing names in the summary. |
| KI-2026-09-05-033 | Low | Open | Saving straight after choosing a place can return a missing-area error. Saving again works. | Disable Save while the boundary loads. |
| KI-2026-09-05-050 | Low | Open | GDAL and QGIS warn about the creation date format in a project GeoPackage, then read it. | Write the date in the format the standard asks for. |
| KI-2026-11-16-036 | Low | Open | The new project form offers only plan kinds, so a capital project such as an ATP construction project has no fitting kind. | Offer a capital project kind. |
| KI-2026-09-05-053 | Medium | Accepted | In September a click on the project Evidence tab twice did nothing, then worked. The cause was never found. | Stays: cause unknown, nothing to fix from code. |
| KI-2026-11-14-230 | Medium | Accepted | Place search finds a tribal area by its full name. A name-only match can fall off a full page of 40 results. | Stays: rare, and the full label still finds the place. |
| KI-2026-09-05-075 | Low | Accepted | Selecting all rows in a project workbook import leaves out rows with an unknown price year. Each can be selected by hand. | Stays by design: an unknown price year is a warning the planner confirms row by row. |
| KI-2026-11-14-381 | Low | Accepted | A tribal area's readiness panel says "Not assessed here" for every job, with an honest reason. | Stays until a tribal-area row has assessed evidence behind it. |
| KI-2026-11-16-140 | Low, was Medium | Accepted | Completing the obligation milestone needs a date and clears the Funding scan. The scan prints the date as YYYY-MM-DD. | Stays: low. Print the date in words when the scan is next touched. |
| KI-2026-12-29-010 | Medium | Open | Forms that save a whole list can undo a colleague's change to that list: an aerial flight plan, a report's sections, a campaign's projects, the prices in a rate table and one survey question's settings. Two people changing the same single field are told about it, or the last save stands. | Save each item in a list on its own. |
| KL-2026-09-04-027 | Limit | Accepted | Contract baselines and forecasts are built. No practicing project manager has been watched using them for a week. | Stays: an observation, not a code change. |
| KL-2026-09-04-056 | Limit | Accepted | Milestone, submittal and invoice rows do not cover right-of-way, utilities, checked quantities, payroll or field evidence. | Stays: needs specialists and real packages (roadmap M10 and M14). |
| KL-2026-09-09-002 | Limit | Accepted | Delivery forecasts are measured up to 200 tasks, 100 staff and 731 days. Unknown currency and overlapping holds are left unassessed, and reminder email is not set up. No project manager or finance reviewer has accepted the workflow. | Stays: acceptance and email transport are outside decisions. |
| KI-2026-12-29-032 | Low | Open | A project funding need saved as 0 is counted as no need set. | Keep a recorded zero apart from a blank. |

## Reports

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-09-05-062 | Medium | Open | The disabled Generate PDF button was never measured for contrast in dark mode. The enabled text was fixed. | Measure the disabled state and fix it if it fails. |
| KI-2026-09-05-074 | Medium | Open | The report detail, Programs, regional plan, Scenarios and campaign pages and the Planner Agent still judge whether a report needs refreshing from their own inputs, so they can disagree with Reports, Projects, My Work and the workspace summary, which share one rule. | Use the shared freshness rule on those pages too. |
| KI-2026-09-05-077 | Medium | Open | Report previews on a narrow screen can show tiny maps or clipped paragraphs, and the Safety browser print has a low-contrast heading. Not rechecked since September. | A legibility pass on narrow previews and print. |
| KI-2026-09-06-083 | Medium | Open | At 390 px the empty report catalog card clips its title and badge. Not rechecked since September. | Let the card's contents wrap. |
| KI-2026-11-14-304 | Medium | Open | A safety action plan report is still titled as a project status report on its cover, and tied ranks are written two ways. Ranked segments are not named by cross street or milepost. | Use one title and one way to write ties. Cross streets need data OpenPlan does not store. |
| KI-2026-09-05-040 | Low | Open | A finished report PDF can keep an old status until the page is reloaded. Not rechecked since September. | Refresh the status when generation ends. |
| KI-2026-10-11-002 | Low | Open | At 390 px the Reports filters stack as a tall column of full-width chips above the list. Not rechecked since October. | A compact filter control for narrow screens. |
| KI-2026-11-14-010 | Critical | Accepted | The safety action plan section prints the project's engagement summary and benefit-cost result. A generated report has not been looked at in a browser. | Stays until the lead's browser look. |
| KI-2026-11-02-010 | High | Accepted | The project handoff packet lists the published response, its theme and the comments it answers. Not yet repeated in a browser or on hosted. | Stays until a hosted packet journey. |
| KI-2026-11-02-055 | Medium | Accepted | A self-hosted copy that once ran outside UTC can hold report narratives whose stored check no longer matches. | Stays: a zone label would change every stored hash. |
| KI-2026-11-14-021 | Medium | Accepted | A safety action plan is saved inside a Project Status report with its own title. There is no separate report type for it. | Stays: a new report type needs a migration and its own section design. |
| KI-2026-09-05-047 | Low | Accepted | A tester reported that the report Evidence tab opened slowly. The time was never measured. | Stays: never measured, nothing to fix from code. |
| KI-2026-11-14-015 | Low | Accepted | One em dash remains in fixed report text, and SS4A source lines print stored times as stored. | Stays: saved grant sections are checked against that exact text. |
| KI-2026-11-14-114 | Low | Accepted | The report PDF still says "Legacy study-place context", and rank markers can overlap on the map. | Stays: the wording feeds a stored hash, and the overlap is cosmetic. |
| KL-2026-12-29-015 | Limit | Accepted | A project report saved before December 29, 2026 can still ask for an obligation date when an award is already obligated or closed. | Stays: a saved report keeps what it held. Generate it again to update it. |
| KI-2026-12-29-055 | Low | Open | Home and Projects count a report packet as current when its funding was not compared, so they can show more than the Reports list. | Use the Reports list's rule there. |
| KI-2026-12-29-056 | Low | Open | Two people choosing a report's evidence, such as model runs or crash data, are not warned about each other. The later save replaces the earlier choice. | Compare the choices the planner started from before saving. |

## Regional plan (RTP)

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-11-02-053 | High | Open | On a public plan page, a link that points at another workspace's model run would show that run's title. Project reads are already limited to the plan's workspace. | Limit the run title read to the plan's own workspace. |
| KL-2026-09-04-031 | Limit | Accepted | A regional plan has a fixed chapter shell, no register of policy dispositions, and no complete frozen adopted revision. | Stays: a large adoption redesign on the roadmap (M12). |
| KI-2026-12-29-031 | Low | Open | A new board packet can print "Recorded match: 0 USD" when an award's match was left blank. The project page says the match is not recorded. | Read whether the match was entered. |
| KI-2026-12-29-043 | Low | Open | A plan's inflation rate does not say who set it or where it came from. | Add columns for both. Needs a migration. |
| KI-2026-12-29-061 | Low | Open | The plan picker on a project page lists at most 1,000 regional plans in a workspace. | Read the picker in pages, or search it. |

## Land use plans

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KL-2026-09-04-002 | High | Open | Every public draft must have a map change and an implementation action, so a text-only amendment cannot go to public review. The plan law read in September has not been refreshed. | Allow "not applicable" with a stated reason. Needs a migration. |
| KI-2026-09-05-066 | Medium | Open | A campaign whose online intake is off can be chosen for plan review, and the frozen review does not say whether comments were collected online, entered by staff or imported. | Record the collection mode with the review. |
| KI-2026-08-31-012 | Low | Open | Choosing a found study area replaces the plan-geography label a planner typed, without asking. Not rechecked since August. | Keep the typed label apart, or ask first. |
| KI-2026-09-05-038 | Low | Open | The public plan review page does not link to its comment campaign. | Add a visible link to the campaign. |
| KL-2026-09-04-001 | High | Accepted | Plan authority is recorded by staff. Plans that span several authorities, and tribal cases, are not modeled. | Stays: those cases need outside judgment. Place creation is KI-2026-10-12-025. |
| KI-2026-09-06-086 | Medium | Accepted | Copying a land use plan for an amendment resets implementation status, and the work queue reads across versions, so an obligation can appear twice or reopen. | Stays: carrying status across versions needs an adoption policy OpenPlan must not infer. |
| KI-2026-10-12-025 | Medium | Accepted | A land use plan can be created only for a US Census place. Desktop and phone journeys for the October fixes are not recorded. | Stays by design. Another country would need a new geography source. |
| KL-2026-10-16-001 | Limit | Accepted | The public land use designation map may leave out shapes on one side of a view that crosses the 180th meridian. Inferred from the code, never reproduced. | Stays until reproduced. It can only affect far western Alaska. |

## Programming cycles, work programs and local measure funds

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KL-2026-09-04-032 | High | Accepted | A local measure fund cannot give a city a login that sees only its own reporting work. | Stays: needs a new permission model (roadmap M4 and M13). |
| KI-2026-11-14-060 | Low, was High | Accepted | Two program pages show the not-found screen with a success status when the reader may not see the record. The reader sees nothing wrong. | Stays: no content leaks. Return 404 on those two pages when they are next touched. |
| KI-2026-11-14-280 | Low, was High | Accepted | Record pages now answer 404 for a missing or other-workspace record, except the two program pages in KI-2026-11-14-060. Not measured on the hosted build. | Stays with KI-2026-11-14-060. |
| KL-2026-09-04-034 | Limit | Accepted | Local measure reports and claims are not linked to project quantities, units or physical outputs. | Stays: a new reporting product (M13), and each agency decides what to count. |
| KL-2026-09-04-062 | Limit | Accepted | The work program workflow is built. No rural, MPO or non-California agency has been watched through a full two-year cycle. | Stays: an observation, not a code change. |
| KL-2026-09-07-001 | Limit | Accepted | Work program period reports are internal management reports. They do not establish fund eligibility or a funder's reimbursement forms. A CSV import needs record ids, not names, and unsaved form edits are not kept as drafts. | Stays: agency accounting and funder forms are outside decisions. |
| KL-2026-09-09-001 | Limit | Accepted | Work program reimbursement packets are not checked against a funder's prescribed forms or real eligibility decisions. A source belongs to one packet, and moving a reservation, reopening an accepted packet and final close-out are not built. | Stays: forms and eligibility are agency decisions. The unbuilt parts wait on the roadmap. |
| KI-2026-09-06-088 | Record | Accepted | Work program preparation passed its September exercise. A revision without a frozen source register keeps readable HTML only, and whole-cycle administration is not shown. | Stays as a recorded boundary, not a defect. |
| KI-2026-12-29-014 | Low | Open | A sales tax measure period does not store which edition of the population, road mile or revenue figures it used. A figure that was removed later can be named wrongly. | Store the edition with the period. Needs a migration. |
| KI-2026-12-29-028 | Low | Open | A saved measure period does not record which edition of population or road figures it used, so after a reload its row cannot say. | Save the edition with the period. Needs a migration. |
| KI-2026-12-29-044 | Medium | Open | Program settings do not refuse a save when a colleague changed the same field since the form opened. The later save wins. | Send the values the form opened with, as the award and funding call forms do. |

## Grants

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KL-2026-09-04-024 | High | Open | An award with award conditions cannot be closed out when it finishes under its ceiling with unused funds released. | Accept a reconciled close-out below the ceiling. Needs a migration. |
| KI-2026-11-16-080 | Medium | Open | An application has no field for the applicant's name, so every application PDF prints "Applicant not entered in OpenPlan". | Add an applicant name field. Needs a migration. |
| KI-2026-11-16-034 | Low | Open | The application PDF's checklist names an attached document, but a generated report is listed only as "Generated report artifact". | Name the report. |
| KI-2026-11-16-083 | Low | Open | The ATP packet's Markdown download uses older labels than the application PDF, such as "Lead agency" and "Location". | Use the PDF's words in the Markdown file. |
| KI-2026-11-16-084 | Low | Open | The template picker starts on the right program only while the opportunity keeps the catalog's exact title and agency. A renamed one starts on the blank scaffold. | Record the catalog key when a program is tracked. Needs a migration. |
| KI-2026-11-16-127 | Low | Open | The application checklist on screen says "Missing" for an optional item with nothing attached. The PDF says "Not attached". | Show "Not attached" for optional items on screen. |
| KI-2026-12-29-009 | Low | Open | A funding call's last day for questions shows in My Work, but no reminder email is sent for it. | Add a reminder for that date. Needs a migration. |
| KL-2026-09-04-039 | Limit | Open | A grant application cannot drop a seeded section, embed attachments or follow a funder's prescribed package. An unfinished section stamps the whole packet DRAFT. | Program-specific packages and embedded files. |
| KL-2026-09-04-040 | Limit | Open | OpenPlan cannot record that an application was submitted, when, or its confirmation number. | Add submission fields. Needs a migration. |
| KI-2026-11-02-040 | High | Accepted | The ATP report's equity eligibility line always reads "Not recorded". | Stays: nothing in OpenPlan supplies an equity lens, so that is the honest value. |
| KI-2026-11-14-012 | High | Accepted | SS4A Appendix E cites an approved staff review of community input. If that read fails it says "could not be checked". The read was not run against live permissions. | Stays: the wording is honest. A live permission run would finish it. |
| KI-2026-11-14-017 | High | Accepted | An approved staff review whose history imports a machine proposal reads as "could not be checked" in the SS4A engagement appendix. | Stays: this reader cannot verify that history, and it says so. |
| KI-2026-11-14-033 | High | Accepted | A treated segment whose road lines were stored again reads "could not be checked" and offers no count, even when the lines did not change in substance. | Stays: the strict match protects saved evidence. |
| KI-2026-11-14-200 | High | Accepted | The SS4A export names each finalizer by workspace role, not email. An address a planner types into a section still prints as typed. | Stays: typed text is the planner's, and there are no display names to use. |
| KI-2026-10-12-024 | Medium | Accepted | A benefit-cost analysis uses the project's place of record. Not yet shown: two saves at the same moment on a real database, review of analyses saved before the change, and export checks on desktop and phone. | Stays until those checks are run. |
| KI-2026-11-02-044 | Medium | Accepted | The application PDF names each finalizer from the workspace roster. Checked with route tests only. | Stays until a browser and live-permission check. |
| KI-2026-11-14-030 | Medium | Accepted | The benefit-cost workbench offers crash counts from a saved safety plan, for fatal and serious crashes only. Serious-injury persons are typed by hand. | Stays: persons injured are not stored. |
| KI-2026-11-14-031 | Medium | Accepted | The value picker has no per-crash dollar value for fatal or injury crashes, and values drawn from stored crashes carry a note to verify them. | Stays until a person reads Table A-1 of USDOT's 2026 guidance, which refuses automated reads. |
| KI-2026-11-14-112 | Medium, was High | Accepted | The benefit-cost workbench opens the latest saved version. A version a colleague saves later appears only after a reload. | Stays: a blank save is already refused. |
| KI-2026-11-14-302 | Medium | Accepted | In the SS4A packet the countermeasure appendix has a narrow link column, so six countermeasures take about two pages. | Stays: a wider column pushed long links off the page. |
| KI-2026-11-16-032 | Medium | Accepted | The ATP equity appendix has data for one of the six disadvantaged-community criteria. A Census tribal area is not the same as federally recognized Tribal Lands. | Stays: each further criterion is a California-only data-source decision. |
| KI-2026-11-16-033 | Medium | Accepted | The ATP template follows the 2027 Small Infrastructure application. Some section and attachment differences from the Commission's form remain. | Stays: wait for the next cycle's application, with KI-2026-11-16-070. |
| KI-2026-11-16-070 | Medium | Accepted | The ATP template has no sections for the extra scored questions of a Medium, Large, non-infrastructure or Plan application. The guidance says to add them by hand. | Stays: large, California only, and the 2027 call is closed. |
| KI-2026-11-16-075 | Medium | Accepted | The catalog does not say that the 2027 ATP statewide call has closed. | Stays: a dated line breaks the catalog's no-dates rule unless OpenPlan re-reads a source. |
| KI-2026-11-02-022 | Low, was High | Accepted | A benefit-cost or Safety comparison save can still be refused when someone changes the project between opening and saving. | Stays: the checks live in database functions, and the planner saves again. |
| KI-2026-11-14-116 | Low | Accepted | Some wording in exports saved before the fix stays as stored. | Stays: stored, hashed text is part of the record. |
| KI-2026-11-14-211 | Low | Accepted | An SS4A application says when a newer Safety report exists than the one it was seeded from. Not yet seen in a browser. | Stays until a browser look. |
| KI-2026-11-16-071 | Low | Accepted | A new ATP application counts 25 of 26 checklist items as required, so its PDF is stamped DRAFT until each "if applicable" item is answered. | Stays: a third requirement state needs a migration, and the count is tied to the third job's record. |
| KI-2026-11-16-072 | Low | Accepted | An ATP application started before the 2027 template stays on the earlier sections, and the screen does not say a newer template exists. | Stays by decision: a saved application does not change unless the planner starts a new one. |
| KI-2026-11-16-073 | Low | Accepted | Two ATP sections ask the applicant nothing. The guidance says to mark them final with a note. | Stays: the guidance covers it. |
| KI-2026-11-16-081 | Low | Accepted | In an application PDF's text, tables read cell by cell, so a copied row can come out of order. | Stays: a stated limit of the layout. The lines a checker needs print whole. |
| KI-2026-11-16-082 | Low | Accepted | An application PDF writes times two ways: workspace time on the cover and UTC in the appendices. | Stays until a rule says whose calendar appendix times follow. |
| KI-2026-11-16-126 | Low | Accepted | In an application PDF a tall section starts on a new page, so a page can end with white space. Not printed on hosted since. | Stays: a stated limit of the layout. |
| KI-2026-12-29-011 | Medium | Open | Once an award has recorded terms, its project's still unfunded, coverage, requested, paid and outstanding figures say they cannot be worked out, because the project's funding need does not record its currency or what it counts. | Record both on the funding need. |
| KI-2026-12-29-020 | Medium | Open | Reports, plan packets, exports, the Planner Agent and reimbursement worksheets count an award match that was never entered as $0.00. Grants and a project's Funding tab leave it out and say so. | Read whether a match was entered in every place that adds matches. |
| KI-2026-12-29-012 | Low | Open | Editing an award's dates and its obligation milestone are two saves, and a claim added between the check and the save can leave an award below its claimed total. The screen says when only one saved. | Save them in one step. Needs a migration. |
| KI-2026-12-29-013 | Low | Open | A submittal returned for revision has one date, so the resubmit day replaces the first due date. No reminder is sent for it. | Store the resubmit day. Needs a migration. |
| KL-2026-09-04-037 | Limit | Accepted | OpenPlan helps a consultant prepare a proposal. It does not run an agency's procurement with sealed receipt, evaluation, protests and award. | Stays: needs outside legal authority (roadmap M14). |
| KL-2026-09-04-055 | Limit | Accepted | Deadline templates do not establish which clock applies to a given phase, fund or project. | Stays: needs dated official sources and agency confirmation. |
| KL-2026-11-01-001 | Limit | Accepted | The high-injury network map in an SS4A export is drawn only when a fresh ranking matches the saved one exactly. After the stored road lines change, the saved table prints alone with the reason. | Stays by design: the export never draws a map that disagrees with its table. |
| KL-2026-11-01-002 | Limit | Accepted | An installation with no browser engine writes application PDFs with the built-in writer, which leaves out the drawn map. The ranked table and source lines stay as text. | Stays: the stated fallback. See KI-2026-11-14-301 for the notice. |
| KL-2026-11-01-003 | Limit | Accepted | Letters of support and other attachments are listed in the application checklist, not placed inside the file. The appendices name only the most recent Safety report used. | Stays with KL-2026-09-04-039: a whole application package is a larger piece of work. |
| KL-2026-11-01-004 | Limit | Accepted | An application PDF cannot be used as a source in the award handoff. A stored export's hash shows the file is unchanged, not who wrote it. The appendices have not been exported on the hosted site in an identified-build journey. | Stays: the handoff refusal is deliberate, and the hosted export waits for a hosted exercise. |
| KI-2026-12-29-029 | Medium | Open | For an award with recorded terms, the claims summary on the project Funding tab, regional plan totals, report funding figures and the dashboard still say reimbursement is not assessed. Grants and Invoicing give the totals by currency. | Use the same totals everywhere. |
| KI-2026-12-29-030 | Low | Open | After a funder rescinds an award, a report due under it can be a project's next date in the projects list with no word that the award was rescinded. Other lists say so. | Mark it there too. |
| KI-2026-12-29-045 | Medium | Open | After an obligation is withdrawn, no new obligation can be recorded on that award. The review step says so before the save. | Let the save command accept a new obligation after a withdrawn one. Needs a migration. |
| KI-2026-12-29-060 | Low | Open | In a proposal's details, only the dates are checked against a colleague's newer save. A changed title or agency still replaces theirs. | Compare every field the planner changed with the value the form opened with, as award details do. |

## Invoices and reimbursements

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-10-12-007 | High | Open | A workspace member can change or delete billed hours through the Data API, so the same hours could be billed twice. Invoice status rules are held in the database. | A database guard on billed time entries. Needs a migration. |
| KI-2026-11-17-010 | Medium | Open | An award with award conditions can close above its ceiling with no written basis, and an owner or admin can still change an approved request's award link through the Data API. | Require the note and hold the link in the database. Needs a migration. |
| KI-2026-11-17-013 | Medium | Open | Closing, reconciling or reopening an award without conditions leaves no closure history. | A closure history table for ordinary awards. Needs a migration. |
| KI-2026-12-29-008 | Low | Open | Deleting a draft reimbursement request leaves no record a planner can see, only a line in the server log. | Keep a record of the deletion. Needs a migration. |
| KI-2026-11-02-054 | Medium | Accepted | A Save click could once run a stale handler in guided forms. Fixed and tested for the invoice form. Other guided forms were not each checked. | Stays: no other form has shown a consequence. |
| KI-2026-11-16-131 | Low, was High | Accepted | A claim above an award's ceiling needs a written explanation. Awards bound to a handoff version are not assessed this way, and the form does not show the amount remaining. | Stays by design for version-bound awards. |
| KI-2026-11-16-135 | Low, was High | Accepted | A reimbursement request can be rejected and resubmitted from the Invoicing register. The Grants queue does not offer Resubmit. | Stays: the Invoicing register is the place for it. |
| KL-2026-09-04-022 | Limit | Accepted | Delivery and reimbursement records do not amount to full Caltrans phase and contract administration with its exact forms. | Stays: needs a permitted Caltrans case and finance review. |
| KL-2026-09-04-054 | Limit | Accepted | LAPM readiness helpers do not enforce real payment, quantity or approval requirements. | Stays: needs Caltrans source review (roadmap M10). |
| KL-2026-09-04-058 | Limit | Accepted | Some state manuals conflict or could not be read, so guidance drawn from them is partial. | Stays: the issuing agency must resolve them. |
| KL-2026-09-04-059 | Limit | Accepted | Reimbursement guidance outside California is generic. State rules, forms and retention periods are not encoded. | Stays: state rule research and practitioner cases. The guidance says so. |
| KL-2026-09-04-061 | Limit | Accepted | Several source manuals are drafts, out of date or unread, so their rules are not relied on. | Stays as a recorded research limit. |
| KL-2026-09-08-001 | Limit | Accepted | Contract reconciliation is tested with made-up agreements only. Full financial acceptance, scheduling, forecast finish dates and close-out are unproved, and older net receivables treat a payment as covering the whole invoice. | Stays: needs real finance review. |
| KL-2026-12-29-001 | Limit | Accepted | The sent and paid dates on a client invoice cannot be corrected once saved. OpenPlan asks for the date first and refuses a later day than today. | Stays: an issued invoice is kept as issued. Void it and issue a corrected one. |
| KI-2026-12-29-025 | Medium | Open | The files of a contract snapshot or closeout print an overpaid invoice as a negative open balance. The contract page shows money overpaid apart from money to collect. | Use the page's wording for new closeouts and leave saved ones as they are. |
| KI-2026-12-29-026 | Low | Open | A contract snapshot takes its cutoff from the clock of the browser that makes it. | Use the server's time. |
| KI-2026-12-29-027 | Low | Open | The not-to-exceed warning compares one new invoice and the sent ones with the limit. Several drafts that each fit but pass the limit together give no warning until some are sent. | Say when drafts and sent invoices together pass the limit. |
| KI-2026-12-29-035 | Low | Open | Two tabs open on the same contract share one place for an unfinished entry, so only the entry typed in last is kept after a reload. | Keep one unfinished entry for each tab. |
| KI-2026-12-29-036 | Medium | Open | A project's budget adds client invoices without checking their currency and shows the sum in dollars. Projects billed only in U.S. dollars are not affected. | Read each invoice's currency and leave out what cannot be added. |
| KI-2026-12-29-046 | Low | Open | The drawdown worksheet notice prints dates as stored, such as 2026-12-01. | Use the shared date words. The worksheet's fixed example then needs new hashes. |
| KI-2026-12-29-058 | Low | Open | A draft invoice billed from a contract with no due date cannot be given one later. It has to be voided and prepared again. The Billing tab now asks for the date first. | Let the database accept a first due date while the invoice is a draft. Needs a migration. |
| KI-2026-12-29-059 | Low | Open | When a client invoice PDF is refused because its payments could not be read, the browser shows a failed download without the reason. | Ask for the file from the page, and show the reason beside the button. |
| KI-2026-12-29-063 | Low | Open | The step-by-step form for a new reimbursement request still accepts typing while it saves, and clears it afterwards. | Lock the boxes until the save is answered, as the other invoicing forms do. |
| KL-2026-12-29-016 | Limit | Accepted | A contract entry corrected in the moment between the total check and the save is billed at the newer amount. The draft is saved and the page says both amounts. | Refusing it needs a change inside the database's billing function. |

## Travel modeling, scenarios and model validation

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-09-05-044 | Medium | Open | A finished model run can keep its waiting message, and a note opened before the run finished keeps showing no diagnostics. Not rechecked since September. | Refresh the run state and the note when the run ends. |
| KI-2026-09-05-063 | Medium | Open | At 390 px a saved model comparison is a 662 px grid inside a 292 px panel, so it scrolls sideways. Not rechecked since September. | A layout that stacks on narrow screens. |
| KI-2026-09-05-069 | Medium | Open | Model run columns and the zone badge are cramped on desktop and at 390 px. Not rechecked since September. | A responsive layout for the run table, with KI-2026-09-05-063. |
| KI-2026-09-06-084 | Medium | Open | A model page can say "Runs 0" at the top while the panel below lists finished runs, because the two counts mean different things. | Name the two counts: runs made here and runs linked. |
| KI-2026-11-02-050 | Medium | Open | The rule that keeps a running model job from being marked dead is tested as text only, never against a database. | Run the function against a local database in a test. |
| KL-2026-09-04-008 | Medium | Open | An operator loading a published model study could store a comparison record that omits a required check. Ordinary users cannot reach this. | Make the database refuse a record with a missing check. Needs a migration. |
| KI-2026-12-29-005 | Medium | Open | A travel model worker that reads Census figures with its own key gets none for Connecticut, because it still asks by the old counties. Runs that take their figures from the app are not affected. | Ask by the planning regions the Census now uses. |
| KI-2026-09-04-023 | Low | Open | The guided model launch can keep saying it is waiting for the worker after the run has started. Not rechecked since September. | Take the message from the run's current state. |
| KI-2026-09-04-024 | Low | Open | The scenario page shows an old "Baseline run missing" warning beside a complete four-run comparison. Not rechecked since September. | Hide the old panel when the four-run comparison is in use. |
| KI-2026-09-05-048 | Low, was Medium | Open | A saved scenario's assumptions are listed without a source beside each value, and a read-only member sees a nested value as JSON text. They no longer print as "[object Object]". | Show each value's source beside it, and print nested values in words. |
| KI-2026-09-05-049 | Low | Open | At 390 px the agreement map's callout partly covers the zoom controls. Not rechecked since September. | Move the callout on narrow screens. |
| KI-2026-09-05-054 | Low | Open | On desktop the model file list sits in a narrow column beside empty space. Not rechecked since September. | Use the available width. |
| KI-2026-08-24-001 | High | Accepted | County and dual-model outputs are screening evidence only. They have not passed a use-specific accuracy rule on an untouched holdout. | Stays as a scientific limit. Both model values and the caveats stay visible. |
| KI-2026-08-24-002 | High | Accepted | ActivitySim runs with behavior coefficients estimated for another region. A local population does not make its choices locally calibrated. | Stays as a scientific limit. Outputs stay below locally validated claims. |
| KI-2026-10-12-001 | High | Accepted | A county run's evidence label follows the current validation rules in code. That has not been checked on a real database or by downloading on desktop and phone. | Stays until a native database run and both download checks are recorded. |
| KI-2026-10-12-018 | High | Accepted | A model stage interrupted on the hosted site is marked Interrupted but cannot resume. The planner runs it again. | Stays: resuming from a stage is a large worker project. |
| KI-2026-11-02-048 | High | Accepted | County validation does not work on the hosted site, and the page says so. The app cannot read the worker's files there. | Stays: moving those files through Storage or a callback is a large redesign that needs a hosted exercise. |
| KL-2026-09-04-006 | High | Accepted | The nationwide validation plan is frozen and blocking. No run may be called accepted until its untouched holdout passes. | Stays as a scientific limit. The thresholds are protected. |
| KL-2026-09-04-013 | High | Accepted | A long, healthy model stage has not been watched end to end, and a quiet stall is caught only by the ActivitySim output check. | Stays with KI-2026-10-12-018. |
| KI-2026-09-06-085 | Medium | Accepted | The distributed-loading explanation does not let a reader confirm that no point cap or holdout access was used. | Stays as explanatory prose. Source-bound explanations beside the audit would close it. |
| KL-2026-09-04-007 | Medium | Accepted | Only the Models page checks published model files against their hashes. Reports and the assistant read database records. | Stays: sharing one loader has little practical value now. |
| KL-2026-09-04-009 | Medium | Accepted | Nothing in the app loads the older distributed-work study into its custody record. | Stays: the native-run custody path replaced it. |
| KL-2026-10-08-001 | Limit | Accepted | An ActivitySim run in a container can keep running after the program that started it is killed, unless the supervised mode is used. Full-population runs and other container tools are unverified. | Stays: the supervised mode exists, and the rest needs a Linux Docker exercise. |
| KI-2026-12-29-041 | Low | Open | Model pages show times in UTC, not in the workspace's time zone. | Use the workspace zone as other pages do. |

## Corridor analysis

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-11-16-122 | Low | Open | The tract hover note and some sentences describe the equity proxy in fixed words, not from its constants, and the benefit-cost memo prints "1 years". | Read the lines from the constants and fix the plural. |
| KI-2026-11-16-037 | Medium | Accepted | Without a Census key a corridor run has no tract data and withholds its equity score. Without a Mapbox key or an open map style address, the Safety and Corridor maps do not draw. | Stays: working as designed. A bundled default style is a tile-source decision. |
| KI-2026-12-29-015 | Low | Open | An older run that did not save which Census counts were withheld cannot tell a withheld count from a real 0 or 100 percent. | Run the analysis again to clear it. |
| KI-2026-12-29-021 | Low | Open | Model runs and representativeness results saved before December 29, 2026 do not state which census tracts they left out. Two such runs can still be compared even if their areas differed. | Run them again to clear it. |
| KL-2026-12-29-002 | Limit | Accepted | If one county's Census figures cannot be read, a corridor run shows no Census figures at all, even when that county touches only a corner of the area. | Stays: part of an area would read as the whole. Running again asks only for the county that failed. |
| KI-2026-12-29-040 | Medium | Open | "Reportable crash density" leaves out fatal crashes, so an area with only fatal crashes shows 0. | Count fatal crashes too. This changes stored figures and scores, so it needs a new method version and a note on older runs. |

## Safety

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-11-01-021 | High | Accepted | A drawn or metro study area gets national fatal-only crash data, and says so, until the planner picks a county or city. | Stays: guessing the state could pick the wrong source. |
| KI-2026-11-02-001 | High | Accepted | Outside the five places with state injury data, Safety reads fatal crashes only, so it cannot give a killed-or-seriously-injured figure there. It is labeled fatal-only. | Stays: each further state needs its data license read first. |
| KI-2026-11-02-021 | High | Accepted | Crash pulls made before November 2 count every crash in the place's bounding rectangle. New pulls count inside the boundary and label capped pulls as a lower bound. | Stays: an old pull changes only when a planner retrieves again. |
| KI-2026-11-16-060 | High | Accepted | A tribal area in one state reads that state's crash file. This has not been run on the hosted site, and the readiness panel still says "Not assessed here". | Stays until a hosted journey. |
| KI-2026-11-16-062 | High | Accepted | OpenPlan does not know how many crashes on tribal land a state's file holds. Every count says reports on tribal land may be missing. | Stays as a scientific limit. |
| KI-2026-08-24-003 | Medium | Accepted | OpenPlan gives no crash rate per modeled mile traveled where the modeled roads do not cover the crash network. | Stays as a scientific limit. Rates are withheld, not shown as zero. |
| KI-2026-08-31-015 | Medium | Accepted | A crash pull made without a project cannot be attached to one later. The page warns before the pull. | Stays: moving a pull crosses its custody rules, and retrieving again takes a minute. |
| KI-2026-11-01-023 | Medium | Accepted | Federal fatal-crash data has a few crashes with no coordinates and does not cover four territories. Each place's support panel says so. | Stays: limits of NHTSA's own files. |
| KI-2026-11-02-046 | Medium | Accepted | A crash row stored while the serious-injury join was down cannot be told from one stored when it ran. | Stays: recording whether the join ran needs a migration, and old rows cannot be detected. |
| KI-2026-11-14-051 | Medium | Accepted | A half-mile square can be named from a road on the Safety page and print "road name unavailable" in the report. | Stays: it affects only a square's name, and goes away as more places rank on named roads. |
| KI-2026-11-14-071 | Medium | Accepted | Four countermeasures FHWA dropped in 2026 stay in the list with a dated status. Seven items on FHWA's list are missing, and Roundabouts cites an older page. | Stays: FHWA refuses automated reads, so the live list cannot be confirmed here. |
| KI-2026-11-14-115 | Medium | Accepted | A Safety artifact frozen before November 14, 2026 prints its times as stored. | Stays: the frozen text is hashed. A new artifact prints plain dates. |
| KI-2026-11-14-210 | Medium | Accepted | Saving a plan over one saved against grid squares asks before replacing it. Not yet seen in a browser. | Stays until the next Safety browser look. |
| KI-2026-11-14-290 | Medium | Accepted | Countermeasure notes cite CMF Clearinghouse entries read on November 14, 2026. A saved report keeps its older notes until it is generated again. | Stays: the Clearinghouse can revise an entry, and regenerating updates the report. |
| KI-2026-11-16-061 | Medium | Accepted | A tribal area's state is looked up from the Census Bureau at each crash pull, not saved with the place. If the Census Bureau does not answer, the pull uses the national fatal-crash file and says why. | Stays by design. Saving the state with the place would need a migration. |
| KI-2026-11-14-052 | Low | Accepted | High-injury network lines and their legend entry are fixed in code and not yet seen in a browser. | Stays until the next Safety browser look. |
| KI-2026-11-14-212 | Low | Accepted | Coverage wording and the countermeasure card layout are fixed in code and not yet seen in a browser. | Stays until a browser look. |
| KI-2026-11-14-213 | Low | Accepted | Network markers for some places draw as faint rings on the map. | Stays: small visual polish for the next Safety browser look. |
| KL-2026-12-29-003 | Limit | Accepted | The before-and-after panel gives both crash counts but no difference when the source states no publication cutoff and the after period ended less than six months before the crashes were retrieved. | Stays: late reports would read as a drop. The six months is OpenPlan's own rule. Retrieve again later. |
| KI-2026-12-29-038 | Low | Open | Where many neighboring places fail or hold over 4,000 roads each, the healthy places around them can take many Safety views to finish. The page counts the crashes that wait. | Look roads up in the background instead of during a page view. |
| KI-2026-12-29-039 | Low | Open | A saved safety stream shows a newer road edition or crash count only after the planner counts again. A changed plan shows at once. | Compare the stored count with the current data when the Evidence tab opens. |
| KL-2026-12-29-011 | Limit | Accepted | A safety stream saved before December 29, 2026 is listed as one to check, because it does not say which plan and roads were counted. A plan that treated a half-mile square touching 180 degrees shows it as unresolved until the countermeasures are saved again. | Stays: old records are not rewritten. |

## Engagement

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-10-12-029 | Medium | Open | A machine translation request names the language but not the script, so Chinese can come back Simplified and Punjabi in Gurmukhi. There is no Traditional Chinese or Shahmukhi catalog, and no fluent reader has checked any translation. | Name the script in the request. Catalogs and quality need fluent reviewers. |
| KI-2026-11-02-015 | Low | Open | On a translated public comment page the map label and the "Open for comments" chip stay in English. | Translate the map label. The chip waits for a fluent reader. |
| KI-2026-11-02-016 | Low | Open | Engagement staff panels show raw times, response ids and account ids, and can show "group category-3". | Replace the ids with names and use the workspace calendar for times. |
| KI-2026-11-14-400 | Low | Open | Comment history answers "Staff access unavailable" both when the account may not read it and when the access check itself failed. | Answer with an error when the access check fails. |
| KI-2026-09-05-055 | Medium | Accepted | Engagement summaries made by the retired generator show no source links. | Stays: they are read-only history. |
| KI-2026-11-14-322 | Medium | Accepted | A published staff response does not show the project decision it is linked to. The link stays private. | Stays: publishing a decision is an agency choice that needs its own staff step. |
| KI-2026-11-14-390 | Medium | Accepted | The campaign review PDF cannot print when the settings were last saved, and its footer shows part of a hash. The project report packet still prints response and link ids. | Stays: the snapshot does not hold the save time. Taking the ids out of the packet is a separate change. |
| KI-2026-10-12-008 | Low, was High | Accepted | Comment reads are complete except the sentiment hotspot and category reads, which would undercount a campaign with more than 1,000 clusters or categories. | Stays: no campaign is near that size. Paging those two reads would close it. |
| KI-2026-11-14-323 | Low | Accepted | The campaign review PDF prints the place saved with the campaign settings, so a project place set later appears only after the settings are saved again. | Stays: saving the settings again fixes it, so a migration is not worth it. |
| KI-2026-11-14-360 | Low | Accepted | The public response page gives no total of answered comments. A reader counts them under each response. | Stays: a total needs a new phrase in every portal language for little gain. |
| KI-2026-11-15-012 | Low | Accepted | Nineteen refreshed portal sentences in other languages have not been read by a fluent reader. | Stays: needs fluent readers. |
| KI-2026-11-15-040 | Low | Accepted | The test that sweeps review files for raw codes would miss a few shapes the export does not print today, such as an id without hyphens. | Stays: low value until an export prints such a shape. |
| KI-2026-12-29-022 | Low | Open | On a survey budget question, a problem found after sending is explained in English in every language the survey offers. | Send a code and translate the message on the page. |
| KI-2026-12-29-023 | Low | Open | Engagement review files print the filters used as raw codes and show a file checksum. | Print the filters in words and drop the checksum from the page. |
| KL-2026-09-07-002 | Limit | Accepted | Engagement has not been evaluated with a screen reader, by touch, or by speakers of other languages. Dense report-map labels can overlap, and with browser storage switched off a draft comment or photo is not restored after a reload. | Stays: evaluation with people, not a code defect. |
| KL-2026-09-13-001 | Limit | Accepted | A cached public translation made before September 13, 2026 cannot be shown to be complete. Translation quality and usefulness to agencies are not established. | Stays: old cache entries cannot be proved after the fact, and quality needs readers of each language. |
| KL-2026-09-14-001 | Limit | Accepted | Location data is removed from resident photos, and staff have no switch to keep it. | Stays: a switch adds little. |
| KL-2026-12-29-004 | Limit | Accepted | Editing a published survey question, even its order, starts a new version. A resident part way through is told the survey changed, keeps their answers and must review them. After an option is renamed, earlier answers are reported apart. | Stays: old answers are never counted under new wording. |
| KI-2026-12-29-037 | Low | Open | The survey builder checks the size of each question's answer, not the whole survey. Several very long required questions, such as two required rankings of 300 options each, can together be too long to send. | Check the whole survey's size before it is published. |
| KL-2026-12-29-012 | Limit | Accepted | Comparing comments with crashes at 1,000 m takes about 4 seconds in a city with 500,000 crashes. The page offers up to 500 m; a larger distance can only be typed in the address. | Stays: the choices offered are fast. |
| KI-2026-12-29-047 | Low | Open | Two browser tabs open on the same public comment or survey share one unfinished draft. If both save the survey to the site, the last save replaces the earlier one. If one tab sends while the other is still saving, the sent answers can come back as an unsent draft. | Have the site check which version a save started from. |
| KL-2026-12-29-014 | Limit | Accepted | A survey receipt kept in the browser before December 29, 2026 lacks the original questions and option words. The downloaded file gives their saved references instead, and no sent time. | Stays: the words were not kept. New receipts have them. |
| KI-2026-12-29-053 | Low | Open | If staff archive every question of a survey, or the page cannot read the survey again after it changed, while someone is answering, the form leaves the page. Their answers stay in the browser's saved copy, but a browser that blocks storage loses them. | Keep the form and its text on the page until the resident leaves. |
| KL-2026-12-29-017 | Limit | Accepted | A survey answer kept in a browser before this release has no saved question wording. If its question is removed later, the page shows only what the resident wrote, and leaves out a picked choice. | Stays: the words were not kept. New answers have them. |
| KL-2026-12-29-018 | Limit | Accepted | If a browser can keep a survey draft's key but not the answers, set-aside answers last only until the page is closed. | The Copy button keeps them. |

## Data hub and Documents

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-09-01-019 | Low | Open | Uploading a changed file under an existing layer's name cannot become a new version of that layer. | Offer "new version" when a layer name is reused. |
| KI-2026-09-05-076 | Low | Open | The GIS layer list can show zero for a moment after an upload, until it refreshes. Not rechecked since September. | Refresh the list when the upload finishes. |
| KI-2026-12-29-017 | Low | Open | A map layer added from GeoJSON or KML before December 29, 2026 lists no attributes. | Add the file again to list them. |
| KL-2026-12-29-005 | Limit | Accepted | Loading a county's Census tracts stores nothing when the Census service leaves any tract out or stops part way. The planner has to load it again. | Stays: a county stored short would understate its population. |
| KL-2026-12-29-006 | Limit | Accepted | A transit schedule comparison counts each schedule's busiest date for a day, which can be a holiday, and a change on any other date does not show. A comparison over 4 MB is not shown. | Stays: the page says so. Ruling out holidays needs the import to store them. |
| KI-2026-12-29-054 | Low | Open | Recording a Title VI adoption takes two saves. If the connection drops between them, the agency can be left with no current policy until it records one again. | Record both in one database function. Needs a migration. |

## Maps

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-10-12-026 | Medium | Accepted | Every map can draw without a Mapbox key when the operator sets an open map style address. With neither, maps do not draw (KI-2026-11-16-037). Place search and the background picker still need a key. | Stays: key-free search needs another geocoding service. |

## Aerial imagery

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KL-2026-09-04-052 | Limit | Open | The 3D mesh from photo processing is not delivered, and large transfers to the worker are limited. Photo types the worker skips are now refused at upload. | Deliver the mesh and lift the transfer limit. |
| KL-2026-09-04-050 | Limit | Accepted | No real DJI controller has imported a flight file OpenPlan wrote. The return-to-home height is not in the file, and the page says so. | Stays until a controller import is checked. |
| KL-2026-09-04-051 | Limit | Accepted | The photo processing worker keeps its queue in memory, so a restart loses waiting jobs unless managed state is switched on. | Stays: turning it on by default needs a hosted worker exercise. |
| KL-2026-09-04-053 | Limit | Accepted | Ground control, measurement, spectral and change workflows are not established, and accuracy has not been compared with other tools. | Stays: unproved comparisons, not a defect. |
| KL-2026-09-04-060 | Limit | Accepted | OpenPlan does not tell whether a drone or its software may be used on a federally funded project. | Stays: an outside legal question. |
| KL-2026-12-29-007 | Limit | Accepted | A flight plan saved before OpenPlan recorded the settings behind its lines (December 2026) cannot be downloaded until staff generate its lines again, check them and save. A viewer has to ask staff. | Stays: older plans do not record which area, height and speed made their lines. |
| KI-2026-12-29-057 | Low | Open | OpenPlan checks in the app that an aerial mission and its project belong to one workspace. The database does not check it. | Add the rule the other links have. Needs a migration. |

## Planner Agent

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KL-2026-09-04-046 | Limit | Open | An approved Planner Agent action whose result was never recorded does not show anywhere, and the audit write is only a warning. | Show approved actions that have no recorded result. |
| KL-2026-09-04-048 | Limit | Open | An approval can be used only once. If the audit record of an action fails to save, the action still stands with no record. | Show actions with no recorded result (with KL-2026-09-04-046). |
| KL-2026-09-04-042 | Low, was High | Accepted | There is no dollar ceiling on AI spending for a whole installation. Each workspace pays with its own key and has a call limit. | Stays: shared hosted AI keys are not allowed, so an installation budget would guard nothing. |
| KL-2026-09-04-021 | Limit | Accepted | Planner Agent chat works with one provider's API and stays closed until an operator admits a workspace. | Stays: more providers are low value now. |
| KL-2026-09-04-047 | Limit | Accepted | The agent cannot hold lasting assignments across modules, and outside agent clients are not proven to work with it. | Stays: whole-product agent proof on the roadmap (A0 and A1). |
| KL-2026-09-10-001 | Limit | Accepted | The project Planner Agent does not fall back to another provider or account when one fails. A project with provider history cannot be deleted, only retired. | Stays: both are deliberate. |

## Dashboard and My work

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-09-05-037 | Low | Open | Reminder settings can look switched on while a notice says reminders are not running. | Make the settings say when delivery is off. |
| KI-2026-10-12-016 | Medium | Accepted | Dates follow the workspace calendar. No reminder email has been seen to arrive from the hosted site. | Stays until a real reminder delivery is checked on hosted. |
| KL-2026-12-29-008 | Limit | Accepted | The My Work calendar file is a snapshot, so a date that moves needs a new download. No file is made when one kind of record has 100 or more dates in the next 12 months. | Stays: a live calendar needs a stored secret and a migration. |
| KI-2026-12-29-033 | Low | Open | The database keeps one reminder for each person, record and day. If a grant closing moves back to a day whose reminder was already read, no new reminder is sent. | Let a reminder name the change it is about. Needs a migration. |

## Workspace setup, accounts and sign-up

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-08-31-011 | Low, was Medium | Open | On the server checks panel, the operator's settings can say nothing declares a modeling worker while the line below shows one reporting. What planners read there no longer disagrees. | Drop the operator's note while a worker is reporting. |
| KI-2026-12-29-007 | Low | Open | A person who joins by invitation also owns a second, empty workspace named "Personal workspace". | Do not create one for an invited person. Needs a migration. |
| KL-2026-09-04-044 | Limit | Open | An agency cannot download all of its own records in one file to leave, move or answer a records request. | A workspace export job. Probably needs a migration. |
| KI-2026-10-12-013 | High | Accepted | Sign-up has no bot check, so a flood of sign-ups could use up the hosted mail allowance. Update emails are capped. | Stays until the operator adds a CAPTCHA key and turns the hosted setting on. |
| KI-2026-12-29-019 | Low | Open | Changing a member's role, and deleting a draft request, check the person's access just before the write, not in the same step. | Do both in one database command. Needs a migration. |
| KI-2026-12-29-024 | Low | Open | If a second person signs in from another tab of the same browser, a page that was already open saves as that person until it is reloaded. Contract saves are checked and refused. | Compare the signed-in person before each other save. |
| KI-2026-12-29-042 | Low | Open | Switching workspace can ask about unsaved work although nothing would be lost, when a form that stays open after a save does not say that it was saved. About 50 forms do say so; contract management, most work program forms and workspace settings do not. | Have each remaining form say when its saved values match what is on screen. |
| KL-2026-12-29-013 | Limit | Accepted | A browser holds one workspace choice. Choosing to stay in one tab moves your other tabs back to that workspace too. Flight lines that were generated but not saved do not raise the question. | Stays: a separate choice for each tab would break links and refreshes, and one press makes the lines again. |

## Whole product

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-11-17-070 | Low | Open | In dark mode a hover fill, such as the ghost button's, is nearly the same shade as the panel behind it. Loading shapes and bar tracks now show. | A dark hover surface one step lighter that still passes text contrast. |
| KI-2026-09-05-058 | High | Accepted | One browser session crashed in September and later page loads failed for lack of browser resources. A fresh browser worked and the cause was never found. | Stays: cause unknown, nothing to fix from code. |
| KI-2026-11-14-110 | High | Accepted | Text contrast passes on the screens of the proven jobs. Other screens, hover states and exported PDFs were not scanned. | Stays until more screens are scanned in a browser. |
| KL-2026-09-04-005 | High | Accepted | Environmental review, development review, statewide and tribal agency work have not been observed in use. Safety sources do not give serious-injury data nationwide. | Stays: a scope-wide proof gap that needs observed work by real agencies. |
| KL-2026-09-04-016 | High | Accepted | Workspace roles do not provide confidential case membership, outside-consultant limits, tribal data rules, legal holds or retention schedules. | Stays: each needs agency policy first. |
| KL-2026-09-04-017 | High | Accepted | No one has measured usefulness with working planners, or run a full keyboard, screen-reader, phone and print review. | Stays: proof with people, not a code defect. |
| KI-2026-11-02-052 | Medium | Accepted | A guard lists every file that may use the permission-bypassing database client. It does not see callers of helper functions that wrap that client. | Stays: the guard's stated limit. |
| KI-2026-11-14-111 | Medium | Accepted | Text on the muted fill was moved to a readable surface on the proven jobs' screens only. | Stays with KI-2026-11-14-110. |
| KI-2026-11-14-331 | Low | Accepted | In a production build each prefetched record link runs that record's lookup. | Stays: a speed cost the page-speed work already covers. |
| KL-2026-09-04-057 | Limit | Accepted | Agency-wide civil rights, ADA complaint, maintenance certification and audit workflows are not built. | Stays: needs observed cases. |
| KL-2026-12-29-009 | Limit | Accepted | Unsaved text in a grant application section or a plan chapter is kept only in that browser tab. Closing the tab loses it. | Stays: saving stores the text on the server. Unsaved typing is not sent. |
| KL-2026-12-29-010 | Limit | Accepted | In a very large workspace some totals stop: the dashboard award figure at 200 awards or 2,000 reimbursement requests, Planner Agent totals past 6,000 records of a kind, and the project status report past 500 projects. Each says so. | Stays: no total is better than a short one. |
| KL-2026-09-04-015 | Record | Accepted | The September first-week run ended with nine passes and three partial outcomes. No complete rerun on the corrected build was made. | Stays as a record. The September 7 release policy replaced whole-campaign gates. |
| KI-2026-12-29-034 | Low | Open | About 50 forms still show the browser's own words, such as "Failed to fetch", when a request gets no answer, and a few routes can return a raw database message. | Use the shared sentence that says whether anything may have been saved. |
| KI-2026-12-29-062 | Low | Open | Screens and forms that list the team read only its first 200 members. In a larger workspace a later member can be missing from an assignee list, or refused as one. | Read every page, as the daily reminder run now does. |

## Hosted site and operations

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-10-12-033 | Medium, was High | Open | The hosted health check now alerts the owner when a scheduled job, such as deadline reminders, goes too long without succeeding. A job that has never succeeded raises no alert, only a line in the check's log. The hosted notes list no error-tracking address as set. | Alert on a job with no first success after a set time, and set the hosted error-tracking address. |
| KI-2026-11-14-301 | High | Open | When the browser engine cannot start, a PDF comes out in plain type with no map, and the page does not say why. No standing check prints a hosted PDF. | Say that the browser engine failed. A standing hosted check needs a hosted exercise. |
| KI-2026-11-14-160 | High | Accepted | The backup key and the install kit were lost with the October workstation and have been rebuilt. Captures encrypted to the lost key cannot be read. | Stays: the remaining steps are hosted windows run by the lead. |
| KI-2026-11-14-161 | High | Accepted | Both copies of the backup key sit on one workstation, on unencrypted disks, with the passphrase beside them. Losing that machine loses every backup. | Stays by the owner's decision. A copy kept off the machine by the account owner would close it. |
| KI-2026-11-14-240 | High | Accepted | The install kit sends each migration as one message so locks are short. Its timing on the hosted database with a large message is known only from the windows already run. | Stays: it can only be measured in a hosted window. |
| KI-2026-11-14-260 | High | Accepted | The install kit tells a failed install from a lost connection. It cannot see a connection split between the pooler and the server after its last check. | Stays: a stated limit of the kit, read by the operator in each window. |
| KI-2026-10-12-014 | Medium, was High | Accepted | Workspace, AI and photo limits are in place. The hosted run-cap values were not read, and a rare storage race can leave an unused file. | Stays: needs a hosted settings read, and the leftover file costs little. |
| KI-2026-10-12-017 | Medium, was High | Accepted | Large files go straight to Storage and resident photos are shrunk before upload. Nobody has watched a hosted upload above 4.5 MB or the sweep of unattached files. | Stays until both are seen on hosted. |
| KI-2026-11-14-118 | Medium | Accepted | A shared AI key was removed from the hosted project in November. The key itself has not been revoked at the provider, and nothing checks hosted variable names on a schedule. | Stays: revoking the key is the account owner's to do. |
| KL-2026-09-04-041 | Limit | Accepted | The hosted site's worker layout and storage have not been commissioned as a whole. | Stays until a hosted exercise. The county file part is KI-2026-11-02-048. |

## Self-hosting and operator tools

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-10-12-031 | Medium | Open | The self-hosting guide does not say that model file downloads need a Linux host, or that a workspace holding kept model commands cannot be deleted. | Say both in the guide. |
| KI-2026-11-02-049 | Medium | Open | The desktop update action and the walkthrough refresh scripts call Linux service commands and fail on the Windows workstation without saying why. | Make the scripts say they are Linux only, or add a Windows path. |
| KI-2026-12-29-006 | Medium | Open | On a self-hosted copy the Privacy, Terms and Legal pages still name Nat Ford Planning as the operator. There is no setting for the operator's name or contact. | Add an operator name and contact setting. |
| KI-2026-08-24-004 | Medium | Accepted | A restore drill is due at least every quarter. The last recorded review date, November 24, 2026, has passed with no newer drill recorded here. | Stays as an operations duty: run the restore drill and record it. |
| KL-2026-09-04-011 | Limit | Accepted | A free Linux install is plausible but no agency has commissioned and recovered one, and map and data licenses must be checked before deployment. | Stays: license terms and a commissioning run are outside checks. |
| KL-2026-09-04-012 | Limit | Accepted | Operator copy now says which calls leave the machine. Nobody has shown an install running with no outside calls. | Stays until a real isolated install is watched. |
| KL-2026-09-04-064 | Limit | Accepted | The desktop update panel is a Linux tool and can report a finished update that did not succeed. | Stays: operator tool. The Windows gap is KI-2026-11-02-049. |
| KL-2026-09-06-001 | Limit | Accepted | The desktop control panel's repairs were checked in isolation, not through a full update on a real desktop. | Stays: operator tooling for the retired Linux workstation. |
| KL-2026-10-09-001 | Limit | Accepted | A database restore in default order is proven for the model-run tables. Other cross-table checks and recovery of a whole installation are not. | Stays with KI-2026-08-24-004: an operations exercise. |

## Proof records and their checkers

| ID | Severity | Status | What a user meets | What would fix it, or why it stays |
| --- | --- | --- | --- | --- |
| KI-2026-11-17-072 | Low | Open | The whole-screen contrast reading does not scroll a table that scrolls sideways at 390 px, so cells off to the side are not measured. | Scroll such tables sideways while reading. |
| KI-2026-11-14-117 | High | Accepted | The PDF reading check passes on Windows and Linux. PDFs made by the hosted browser bundle, with its own fonts, were not read by it. | Stays until hosted PDFs are looked at. |
| KI-2026-11-15-021 | Medium | Accepted | The second job's checker takes on the journey's word what was read on live screens. The record's limits say so. | Stays by design. |
| KI-2026-11-16-010 | Medium, was High | Accepted | The first job's journey labels and closes its public campaign. It still leaves a used confirmation link file in place. | Stays: operator care, and the journey's own word. |
| KI-2026-11-16-011 | Medium | Accepted | A journey writes its campaign's public address to a file so the closed page can be checked, then deletes it. Nothing stops an operator from keeping a copy. | Stays: operator care. The file must never be committed. |
| KI-2026-11-16-091 | Medium | Accepted | The third job's checker reads words in the PDF. It cannot tell whether a section is true or a printed score is the stored one. | Stays: inherent, and the record says so. |
| KI-2026-11-16-093 | Medium | Accepted | Which states the Census Bureau lists for a tribal area is the journey's statement. The checker has no table to compare it with. | Stays: the record says so in its limits. |
| KI-2026-11-16-099 | Medium | Accepted | A review made 310 false third-job records and the checker accepted 115 of them. The kinds that remain are the journey's word or wording a list misses. | Stays: inherent in part. |
| KI-2026-11-17-032 | Medium | Accepted | Whole-screen contrast reading is in every journey. The three older proven job records were measured on the first screen only and are not annotated to say so. | Stays: annotating those records is the lead's. |
| KI-2026-11-17-050 | Medium | Accepted | The fourth proven job, a grant award taken to a reimbursement record, is defined and checked but has not been run on the hosted site. | Stays until its hosted run. |
| KI-2026-11-14-063 | Low | Accepted | A local dev server can report a stale commit in its health answer, so a rehearsal record can name the wrong build. | Stays: local rehearsals only. Hosted health reports the deployed commit. |
| KI-2026-11-14-102 | Low | Accepted | The proof checker confirms a record's parts are present and tied to one commit. It cannot judge whether a PDF is useful or a map shows the right network. | Stays by design. A fresh reviewer reads each record. |
| KI-2026-11-14-190 | Low | Accepted | One smoke script still uses whichever PDF text tool is first on the machine. | Stays: its checks read the same with either tool. |
| KI-2026-11-14-312 | Low | Accepted | The second job's count check reads the workbook cells the export writes. It is a stated limit of that agreement check. | Stays by design for this job. |
| KI-2026-11-14-371 | Low | Accepted | The checker cannot read the public portal or response page again, so it keeps the journey's reading of them. | Stays: live screens cannot be re-read from a record. |
| KI-2026-11-15-043 | Low | Accepted | The harness's network capture files do not parse as JSON after secrets are removed, and policy reports need a look when the portal's content policy changes. | Stays: no planner effect. Backlog item security-8 covers the policy. |
| KI-2026-11-16-020 | Low | Accepted | A new first-job record could still carry the earlier record's crash-source wording, which names places it may not have run in. | Stays: tightening the definition changes a proven job's acceptance rules. |
| KI-2026-11-16-050 | Low | Accepted | The checker compares a record's place name with the committed Census Gazetteer, which is one year's table. | Stays until the table is replaced with the next year's. |
| KI-2026-11-16-094 | Low | Accepted | A third-job record whose PDF came from the plain fallback writer is refused. | Stays by design: that PDF is not the one a planner gets. |
| KI-2026-11-16-096 | Low | Accepted | The workspace name and several page answers in a third-job record are the journey's statements. | Stays: inherent in part. |
| KI-2026-11-16-103 | Low | Accepted | On a local build a journey waits its full limit on some pages, because one page request never reports finishing. | Stays: a shorter limit can be set for rehearsals, and a proof must use the default. |
| KI-2026-11-16-105 | Low | Accepted | The shared PDF phrase matcher misses a phrase that ends in a closing bracket followed by a colon. | Stays: no rule uses it that way, and changing it could change what saved records pass. |
| KI-2026-11-16-150 | Low | Accepted | The checker holds Appendix B's crash count to the record but not the counts in the crash source note beneath it. | Stays until the note's lines are named in the job's definition. |
| KI-2026-11-17-051 | Low | Accepted | In a fourth-job record every status, time and screen reading is the journey's statement. The checker recomputes the money only. | Stays by design. |
| KI-2026-11-17-053 | Low | Accepted | The fourth job's worksheet check cannot see a bare amount with no dollar sign typed into free text. | Stays by design for now. |
| KI-2026-11-17-071 | Low | Accepted | The contrast measurement did not reach some screen states, such as an approved staff review or a published response. | Stays: the next local rehearsal reads them. |
| KI-2026-11-14-303 | Record | Accepted | The first proven job's record stands. Its proof accounts and workspaces remain on the hosted site, named as demonstrations. | Stays as a record. Changing it would touch protected evidence. |
| KI-2026-11-16-110 | Record | Accepted | The third proven job's record stands. It shows no attachment, and its other limits are listed in the record's own README. | Stays as a record. |
