# Changelog

**Before upgrading**, read the instructions for every release you are crossing.
Compare the entire migration history with the target release. OpenPlan uses
[semantic versioning](https://semver.org). A minor release before 1.0 can
require a maintenance window. For versions through 0.2.0, read the security
note under 0.3.0 first.

## Unreleased

## 0.74.0 (2027-01-01)

### Planner records

This upgrade requires a maintenance window and the complete
478-migration history from 0.73.x. Rehearse the [upgrade](openplan/docs/SELF_HOSTING.md#upgrading-to-0740)
on a restored copy. Apply the nine files below together and check all
487 versions before deploying the new app and workers. Do not replay
earlier groups. [Verification record](docs/reviews/2026-12-31-v074-planner-records/VERIFICATION.md).

One-step payment remains available. Individual reimbursement deposits
and retention releases stay read-only until a separate upgrade.

- `20261230000100_record_helpers.sql`
- `20261230000200_submittal_steps.sql`
- `20261230000300_report_deliveries.sql`
- `20261230000400_measure_retention_payments.sql`
- `20261230000500_measure_observations.sql`
- `20261230000600_request_cost_links.sql`
- `20261230000700_request_receipts.sql`
- `20261230000800_award_contributions.sql`
- `20261230000900_program_schedule_editions.sql`

**Projects**
- Open **Review history** on a project submittal to see when it went out, came back or was accepted, with the agency, reference and reason for a return.
- Sending a returned submittal again starts the next review round, even after internal review.
- Staff can correct an entry or withdraw the latest step with a reason. The original stays in the history.
- Setting an accepted submittal back to Submitted withdraws the recorded acceptance and asks for the reason.

**Reports**
- Record which organizations received each generated file and when. Correct or withdraw an entry with a reason.
- An organization whose latest recorded receipt is for an older file in the same format is flagged.

**Programming schedules**
- In a program's Funding tab, enter an opening schedule or review a CSV before adding its rows. Each amendment shows the changes, remaining funds and any shortfall by year.
- Owners and admins can record an agency's adoption decision or correct an entry with a reason. Earlier editions remain available to print or download.

**Regional plans**
- Record a yearly result and its source under each performance measure in a regional plan. Correct or withdraw it with a reason and review earlier entries.
- A new regional plan for the same area can carry on an earlier plan's results for a measure.
- The compiled plan, printed plan and board packet show each measure's results by year, the target in force when the result was recorded and the difference from it.
- Results entered after a plan is adopted or archived stay in the editor and do not change that plan's document.
- A published plan shows its yearly results for measures that have a target, without notes, reasons or names. Baselines and targets show up to four decimal places.

**Grants and awards**
- On the Funding tab, list who is giving the match on each award, in cash or in kind. Compare what is proposed, confirmed and received with the match the award requires.
- Owners and admins can correct or withdraw a contribution. The earlier entry stays in the history with the reason.
- OpenPlan points out when another award lists the same contributor and reference, and says which amounts were left out of the totals because of currency.

**Invoicing and local measures**
- Record later retention payments on a paid local measure claim, with a history of corrections and withdrawals.
- Claims, published oversight pages and annual statements show how much was withheld, paid later and still held.
- Percentage retention on measure claims, reimbursement requests and client invoices rounds an exact half cent up, so a few figures change by one cent. Saved client invoice totals are not rewritten.
- Divide a project cost among reimbursement requests and see how much is left to claim. A cost that cannot be listed shows why.
- Release costs from a rejected request and keep its original list and reason.
- Each drawdown worksheet separates the costs listed on a request from all spending recorded during the period.

## 0.73.1 (2027-01-01)

**No database changes from 0.73.0.** Both versions use the same 478
migrations. For an earlier installation, follow the
[0.73.0 upgrade procedure](openplan/docs/SELF_HOSTING.md#upgrading-to-0730) first.

- The homepage follows a school crossing project from public input to a
  staff response. The module guide replaces the old study catalog. Old
  catalog bookmarks open the guide.
- If a link contains several comment IDs, the map and language links use
  the first one and drop the duplicates.
- Residents can follow a link to a specific comment or reply, switch
  languages and return from project details without losing their place.
  A failed read keeps the link available for another try.
- Public maps keep their position when residents sort comments or support
  one. A refused attempt stays available to retry. Long comments fit the
  map on small screens.
- Residents can read project details, published comments and staff responses
  with JavaScript off. Drawing, sending and showing support need JavaScript.
- Before someone sends a comment or survey, the form explains what can
  appear in public downloads. Translated notices include machine translations.
- Staff can see how closing comments differs from taking a campaign offline.
  An active public page can still accept support after comments close.

## 0.73.0 (2026-12-31)

**Upgrading from 0.72.0 requires a maintenance window and 48 database changes.**
The release has 478 migrations. One file, `20261018000003_award_condition_handoff.sql`,
sorts below the last migration in 0.70.0 through 0.72.0. Check the full history
before testing `supabase migration up --include-all` on a separate disposable
copy with an explicit `--local --workdir` as in the guide below. Use that
exception only if this is the sole missing file below the installed maximum
and your base matches a listed release. Never replay an installed migration.

Follow the [upgrade procedure](openplan/docs/SELF_HOSTING.md#upgrading-to-0730).
Verify a database and private Storage restore, preserve worker state, stop old
app instances and pause writes and crash retrieval. Apply the changes in
version order with the required transaction groups and recovery checkpoints.
Deploy the app and workers after verification. The automatic demo updater
refuses the out-of-order history. The December 29 rolling procedure starts
at 462 migrations and cannot take a 430-migration installation through this upgrade.

**What changes for planners and residents**

- Follow an award from the funding decision through billing and close-out.
  Review the payment calendar and held retention before closing an award.
- Remove a saved survey point while keeping the street name, even when
  the map is unavailable. Retry a failed photo upload.
- Find high-injury roads by name. See how many crashes still need a road
  lookup before using the rankings in a report.
- Shared plans keep the source digits and citations attached to each
  available target. Older records identify missing adoption history.

The dated entries below describe individual changes and their evidence at the
time. The [release record](docs/reviews/2026-12-31-v073-release/VERIFICATION.md)
distinguishes tested workflows from open work. Model comparisons do not
establish nationwide accuracy.

### Named roads, faster crash maps and clearer comparisons (December 29, 2026)

Install the 16 database changes in this order. They change no saved record. Run `20261229030000` and `20261229030100` when no crash retrieval is running.

**Stop older builds before applying `20261229000800_private_comment_codes.sql`.**
A rolling installation of these 16 files is an option only for sites already
at the matching 462-migration history. First verify `deployment.commit` at
`/api/health` on every instance. Build `6ff88ab38` includes
[both required comment readers](docs/ops/hosted-install-windows/20261229-private-comment-codes/README.md).
If a build reports `unknown`, supply `OPENPLAN_COMMIT_SHA` at startup and
verify the source before proceeding. Check all 478 versions before
starting 0.73.0.

An older build still running after that change shows errors until this release replaces it. v0.72.0 cannot open comment review or history, add a staff comment, export a campaign, or show or export a plan's comments and responses. A build with `15dbb46ca` but not `e04474aa4` opens those, but fails on comment counts on a plan, chapter drafts, plan packets and plan exports.

- `20261229000100_model_links_same_workspace.sql`
- `20261229000200_record_links_same_workspace.sql`
- `20261229000300_linked_records_keep_workspace.sql`
- `20261229000400_change_program_links.sql`
- `20261229000500_clear_project_budget.sql`
- `20261229000600_award_review_numbers.sql`
- `20261229000700_workspace_invitation_read.sql`
- `20261229000800_private_comment_codes.sql`
- `20261229000900_submittal_award_scope.sql`
- `20261229001000_title_vi_threshold_measures.sql`
- `20261229010000_safety_road_cells.sql`
- `20261229020000_safety_road_cells_near_points.sql`
- `20261229030000_nearby_crashes_by_place.sql`
- `20261229030100_tract_crash_counts_by_place.sql`
- `20261229040000_application_closing_reminders.sql`
- `20261229050000_confirm_contract_billing.sql`

The engagement portal builds photo links in one pass. Several test suites now share file lists and PDF renders. The [cleanup notes](openplan/docs/DEAD_CODE.md) describe what was removed and how to check the remaining warnings.

Before you install, run the check in `docs/ops/hosted-install-windows/20261229-same-workspace-links`. It lists saved links between workspaces that the new rules would refuse. Check the [existing billing function](docs/ops/hosted-install-windows/20261229-confirm-contract-billing/README.md) before replacing it.

**Safety**

- The high-injury list ranks named roads and gives the same roads and counts for the same crashes and years, whatever was looked up before. A button looks up more roads when some are still missing, and keeps your list and picks while it runs.
- Safety, reports and the SS4A tables say how many crashes still wait for a road lookup. An incomplete answer leaves a crash waiting instead of placing it on a farther road.
- One slow, crowded or failing place no longer keeps the page from naming the roads elsewhere.
- Crashes and roads on both sides of 180 degrees, as in the Aleutians, are ranked, counted and drawn together.
- Crash counts by census tract load in seconds in workspaces with very many crashes.
- Read-only members are told to choose an area to see saved crashes.

**Programs**

- Staff can correct a program's lead, reporting frequency and funding type.
- The Title VI results identify the policy used for the comparison. The table keeps enough decimal places to show which side of a threshold a result falls on.
- Counts of people killed or seriously injured imported from a safety plan keep their original units. A saved estimate with an incompatible crash value needs a correction before OpenPlan can calculate the benefit-cost ratio.

- The benefit-cost Evidence tab lists safety plans and counts a plan's crashes only when you ask. Each count shows when it was made and its road edition.
- The workbench says when a saved safety stream no longer matches its plan or the new count, and changes it only when you replace it.
- Two people who add the last projects a program can hold no longer both lose their work: one save goes in and the other sees the limit.
- A Title VI policy with a number that cannot be stored is refused beside the box before anything is saved. If a colleague has already changed the current policy, or the new one cannot be recorded, OpenPlan says which policy is current and keeps your entries.
- A reporting period or progress report clears an old preview when its dates change and flags reversed dates beside the button.
- Discarding a draft local measure claim asks first.

**Public engagement**

- A campaign page no longer waits for the comparison of comments with nearby crashes, and that comparison no longer times out in a workspace with hundreds of thousands of crashes. If it cannot be read, the Analysis tab says so once.
- Read-only members can see the photo on a comment.
- Changing the campaign area or location check keeps your unsaved project choices, and the reason for a You said, we did change is cleared once it is saved.
- Surveys say when questions have changed since a resident's saved answers, and offer another response in the selected language.
- Public sharing controls say how to check whether a change took effect after a lost connection.
- Campaign analysis and translation times use the workspace time zone.
- Residents can read comments and start writing while a campaign map loads, including on embedded pages.
- If a campaign map is slow or cannot load, residents see a message within 15 seconds, can try again, and can describe the place in words.
- Residents can retry a map on the About page or in a survey without reloading the form.
- Residents can remove a saved survey point when the map is unavailable and keep the street name. A failed photo upload explains how to retry.
- The code that finds repeat comments is no longer readable by staff accounts. Repeat checks still work.
- If staff change or close a survey while someone is answering, the typed answers stay on the page. A changed question can be answered again without retyping the rest.
- A survey says saved answers are back only when they are in the form, and restored budget amounts keep their cents.
- A stale survey tab warns when another tab has saved a newer answer. Submitting the older answer leaves the newer draft available.
- A resident's receipt lists the questions, the answers and any name they gave, in survey order.
- Sending an empty survey goes to the first required question, and Reply and Cancel reply keep the keyboard's place.
- Text that has no translation is marked once and shown in its original language.
- Staff can archive a survey question when they are asked to confirm deleting it, and can review responses one after another by keyboard.
- Viewers can open approved comment photos and see when a photo is only for editors.
- Survey results show budget amounts with their units and cents, and each response shows when and how it arrived.
- A campaign's report is called an engagement report, and new ones count waiting comments and waiting survey responses separately.
- If a survey changes while a resident is answering, answers to questions it no longer asks stay on the page under "Answers that will not be sent", ready to copy.
- When a choice a resident picked is no longer offered, the form shows what they had answered. The notice says answers were brought back only when some still fit.
- Saving a survey to finish later loads the new questions when the survey has changed.
- Survey and comment receipts download as readable text with the campaign name, receipt number and the date and time sent.
- If the team changes a campaign before a resident sends a comment, the form says so by the Send button and loads the changes. Nothing written is lost.

**Corridor analysis, scenarios and models**

- Only runs with matching saved boundaries show changes. Comparisons say when the study area, crash coverage or records differ.
- Scenario readiness and report actions reflect the figures that can really be compared, and each unavailable comparison shows one status.
- Trip Generation shows daily trip ends and vehicle miles from the worksheet and hides inputs it does not use.
- Scenario forms confirm when an entry is saved, clear corrected errors and show the range for shares.
- A small crash or transit stop density prints as less than 0.1, never as 0. Run summaries give each missing-data reason once.
- Printed reports keep a heading with the text or figures that follow.
- Trip Generation points to the saved results when a finished run has no headline figures.
- Results, reports and the Planner Agent say when transit stops were not measured or no crash source answered. Grant packets say the crash source is not recorded instead of printing "Unknown".
- The travel modeling sequence marks the road network done only once it has been built. Before the first run it points to the AequilibraE run, which builds the network.
- Corridor Analysis applies the area, layers and filters you chose while its map was still loading.

**Grants, projects and reports**

- The reports list names changed sources and says when funding was not compared there. A report made before the funding wording changed is no longer marked as changed when the funding is the same.
- Report steps show a check mark only when something is linked, and say Unavailable when a link could not be read.
- A stage gate decision can cite any of the project's finished runs, including county validation runs.
- The funding summary says which amounts can be compared and drops the deadline reminder when every award is rescinded.
- Requests show the award's revision number and say why an award with recorded terms must stay linked.
- Award conditions list selected PDFs by title and say what is missing.
- The deadline sheet stacks dates and amounts on phones, and the report preview keeps its download button in view.
- Cost imports show the result beside the selected project, and project forms explain the jurisdiction and study area choices.
- Saving a funding call's dates no longer overwrites a date a colleague changed. The form names the date and shows the saved one.
- Two people can edit different details of one award without losing either change. Amounts, match and status are still checked together.
- The award review step says what the save would refuse and which entry to fix, in plain words. You can remove an entry you added before saving. Terms leave out a covered invoice that is no longer on the award, and say so.
- The project funding review says "Nothing to fix" only when every item is ready. Otherwise it says some items were not checked.
- Plan, program and report settings show a colleague's saved change in fields you have not touched and keep what you typed.
- Amounts show their cents on program, grant and application screens, and dates read like Dec 1, 2026 in invoice, claim and time entry lists.
- Reports, Grants and My Work use the same labels for comparisons, sign-off and revisions. A returned submittal says Revise and send again.
- Grants reminds you to check paid invoices against the award before close-out.
- Award conditions save when the award has reimbursement requests.
- Clearing a project budget and recording the decision save together. Renaming the decision no longer hides that the budget was cleared.
- A submittal can name only an award on its own project.
- A closed award no longer appears as an upcoming obligation. When its record does not show when funds were obligated, Funding, Grants and reports ask you to check it instead of saying the date is missing.
- Reimbursement requests show the current milestone count for awards with recorded terms.
- Funding deadlines count days on the workspace calendar, including when clocks change.
- A recorded funding need stays visible when the remaining gap cannot be worked out.
- My Work shows the latest change to each grant date you have not read, and drops notices for grants you stop pursuing.
- Program and report details no longer replace a colleague's change to the same field, and saving report details says so when nothing was saved.
- The Reports list no longer calls a packet current when its funding was not compared. A Funding not checked filter finds those.
- You now get an Application closing reminder for each grant call you recorded and are pursuing. These reminders were built in October but were never switched on. The first daily run also reminds you of pursued calls that have already closed, so their decisions can be updated.
- An award whose obligation and spend-by dates fall on the same day gets both reminders.
- The proposal shows any budget difference and where to correct it before approval. The invoice register identifies invoices without a due date.
- Award administrators can review a pending amendment before recording that it took effect. Saved award versions show current document titles when available.
- Settlement retries confirm an earlier save. A correction to a saved settlement needs a reason.
- Contract billing lists only entries not yet on an invoice, with each fee and the total before retention, and asks for a due date or No due date.
- A client's invoice PDF lists payments, credits, refunds, adjustments, retention still held and the amount due now. If payments cannot be read, no PDF is made.
- A contract's position shows its limit and how far billing is over it, and a baseline shows how far its task fees are from the approved fee.
- New costs and imports start with no staff member chosen, and a time entry needs one.
- Money boxes take dollar signs and commas and refuse more than two decimals instead of rounding.
- Settlement and delivery lists show only documents with an original file, a dispute larger than the balance is questioned, and a correction is kept when a newer version was saved first.
- Saving a proposal's questions deadline no longer erases a newer date a colleague saved. The form shows the saved date and keeps what you typed.
- An unsaved grant date stays in the form when the page refreshes.
- Invoice PDFs inside a project ZIP leave out payments, balances and contract totals, whoever makes the file. A saved project bundle with an invoice may say its sources changed. Its download is unchanged.
- OpenPlan checks the contract baseline, selected entries and total again as it saves a draft invoice. If a correction changed them, it keeps your choices and asks you to review the new total.
- Contract, staff, rate, time and invoice forms no longer lose what you type while a save is on its way. Changing a settlement amount while it saves becomes a correction, not a second payment.
- Supporting document lists on contracts include every original document, and a project's contract list no longer stops early.
- The daily reminder run reaches every due record and everyone on a large team. A run that stopped early is not counted as finished.
- If a workspace's reminder settings cannot be read, OpenPlan sends it nothing that day and catches up on the next run.
- A grant's closing date is the same day on change notices, older reminders, the Planner Agent's grant list and map briefs, wherever the workspace is.

**Plans**

- The plan list, Comments tab, reports and packet give one public review status and next step, from the review dates and whether a campaign can take comments. Chapter drafts and the Planner Agent use the same one.
- Plan packets show the next step once and list unchanged sources in one line.
- Adding a source from a document offers only documents with page text and answers beside each button.
- A ledger error takes you to the field that needs correcting.
- Plan details have an inflation rate and a base year for costs, with no value suggested. With a rate above 0%, a plan is compared only when every amount has a base year, and says what to enter.
- A performance measure no longer asks for a key, and a target year before the baseline year is refused.
- Cost lines, planning periods, measures and billing clients confirm the save and keep your keyboard place. Escape closes one of these forms only when nothing you typed would be lost.
- A draft plan lists only the steps it still needs. Plan exports list blank facts once and keep a heading with what follows it.
- The Title VI form, results and download say whether each threshold is a relative percent or percentage points.
- Regional plan pages, packets and chapter drafts count public comments only, not staff or private notes.
- Owners and editors can set a plan's base year and yearly inflation on the Financial tab.
- Plans, project pages and reports show award and match amounts as money, by currency, without record codes. Totals that cannot be worked out say Not assessed, and an empty period says Not recorded.
- A draft plan no longer says public review is open, and an adopted plan says when its packet is current.
- A board copy with times in UTC says so once on the cover.
- A plan cost or revenue priced in a later year than its money is spent is no longer counted in the balance. The period, plan total, printed file and project list spreadsheet say which amount and why.
- The regional plan list and its totals include every plan, and the page says so when the whole list could not be read.
- A draft plan that already has an engagement campaign is no longer told to set one up.
- Comment counts on a plan, chapter drafts, plan packets and both plan exports keep working after the private comment change is installed.

**Getting around**

- The header shows as much of the workspace name as fits, and the workspace menu works fully from the keyboard. The side menu shows when there is more to scroll to.
- A link to a contract, or to a grant's opportunity or invoice, in another of your workspaces offers to switch to it.
- Times are written one way on screens, in notices and in plan documents, such as Dec 28, 2026, 8:39 PM HST.
- The activity download names the person and the record for each action.
- The Planner Agent says plainly when nothing needs attention.
- Create a project links open the form from any page.
- The mission area editor uses plain words for points and shapes and gives its directions once. Viewers see whether an area has been drawn.
- If you switch workspace in one browser tab, your other tabs move with it, so the header, your role and the records always match. If a tab may hold unsaved work, such as typed text, project ratings or a shape drawn on a map, OpenPlan names both workspaces and asks whether to stay or go.
- A new record is always saved in the workspace its page names. If you no longer have access to that workspace, the save is refused and says so.
- Closing or reloading a page now warns about unsaved project ratings, report section changes, model edits and shapes drawn on a map.
- OpenPlan asks before you switch workspace when anything typed on the page is not saved. Keep editing closes the menu and returns to its button.
- Contract and campaign forms explain an invalid date range beside the end date or closing time. Older records with reversed dates can still have their other fields saved.
- Self-hosted sites can show their own operator and contact details on public pages.
- Sign-up checks the same organization name limit as workspace settings.
- Reports and Regional plans open faster: they read records side by side and load only what each page shows.
- Pages with maps load the map code only when the map is needed, so they open sooner.
- Staff can retry a map in Safety, Corridor Analysis and aerial missions without leaving the page.
- The mission area editor opens on the shape you just loaded, and you can still load, save or clear a shape when the map cannot start.
- The database refuses a link between records in different workspaces, and refuses to move a linked record to another workspace.
- Only owners and admins can read a workspace's invitations.
- On a phone or narrow window, Read the map in Aerial opens the map layers and the legend, with controls large enough to tap. Details for a shape you select no longer cover them or run off the screen.
- Safety and Corridor Analysis list uploaded layers and finished imagery on a site with no map, with their switches turned off.
- If a layer list fails to load in Aerial, Safety, Corridor Analysis or the data hub, you can try again without reloading the page. Aerial says when there is no finished imagery.

### Typing kept and staff notes left out (December 29, 2026)

No database change. Deploy this before you install `20261229000800_private_comment_codes.sql`.

- The first letter typed or choice made after a save is kept. Some contract, work program and land use plan forms dropped it.
- The public data address of a campaign (`/api/engage/<link>`) no longer returns the staff summary when the campaign has a public description.
- The CSV and JSON comment exports leave out private review notes. The notes stay on each comment.
- Regional plan packets count comments through the protected comment view.

### Working faster and with fewer dead ends (December 24 to 29, 2026)

No database change. If you run the aerial processing worker, rebuild it with this release. Each saved flight plan needs its lines generated, checked and saved once more before it can be downloaded. Saved report packets may say their registry inputs changed. Regenerate them before handoff.

**Search and getting around**

- The search box in the header finds projects, plans, reports, grants, regional plans, engagement, scenarios, models and aerial missions by name. Parts of words work in any order, so "saf mai" finds "Main Street safety plan". With nothing typed, it lists what changed most recently.
- A thin line at the top of the window shows at once that the next page is loading.
- The best match comes first in the header search, with pages and records in one list. Short names such as "TIP" find the right page.
- Header search finds the Regional plan page by "MTP" or "LRTP", and names with hyphens such as "SR-49" rank correctly. Enter waits for the new results, and pressing the shortcut again selects your last search.
- Loading screens, progress bars, the contract timeline and the Corridor analysis score and map legend follow light and dark mode.
- Every menu entry, including Help, shows without scrolling at 1440 by 900 and on other common window heights.
- The header shows as much of the workspace name as fits at each window width.
- Links to a record on another tab of the same page open that tab and show the record.
- A link to a record on another tab moves keyboard focus to that record.

**Forms, dates and messages**

- Amount boxes accept $1,000,000 or 1,000,000. An unclear entry such as 1,00 is refused and stays on screen to correct.
- When a save fails, the message says whether anything was saved and what to do next, when OpenPlan knows. If the connection drops or you were signed out, your text stays.
- Reloading or closing the tab in the middle of a step-by-step form asks first. A title or answer that is too long stops on its own step and names the limit.
- After a save, keyboard focus returns to the button you used instead of the top of the page. Moving survey questions, packet sections and other rows by keyboard keeps your place.
- Saved times across the app show the workspace clock with the zone named, and say UTC when no zone is set. Files are named for the workspace's day.
- Dates for completed work, sent packets, recorded decisions, budget approvals, obligations, receipts and payments cannot be in the future.
- Statuses, phases and types mostly read as plain words, such as "PS&E" or "Not started", and text uses US spelling.
- Saving an older page no longer undoes a colleague's edits to other fields on projects, programs, plans, regional plans, grants, awards, campaigns, scenarios, models, reports and invoicing records. For plan and regional plan details, a change to the same field is refused by name and your text is kept.
- Forms hold still while they save, give back what you typed if the save fails, and say so when nothing was changed.
- Step-by-step forms say what is missing once, beside the field, and the message goes away as you type. Refused entries no longer show raw technical text.
- A date and time typed in a form is read in the time zone the form showed. A grants.gov closing day no longer shifts to the next day in Guam or Tokyo.
- Saved times show in the workspace's time zone, with the zone named.
- After you save with the keyboard, focus returns to the field you changed or the button that opened the form.
- If a link opens a record in another of your workspaces, OpenPlan offers to switch to that workspace first.
- Unsent contract saves and entries, reviewed award terms, review file requests, and Planner Agent pins, snoozes and notes kept in a browser now belong to the person who made them. Copies kept before this update are no longer shown. For an older contract save, the page asks you to check whether it went through.
- Before you retry a contract save, the page says what will be sent, with its kind and amount. Two tabs open on the same contract no longer clear or resend each other's saves.
- Reloading a work program you have not changed opens the newest version instead of an older copy. Review actions wait until you load the newest version if someone saved one while you had the page open.
- An end date before its start date is explained beside the box on contract, invoice and work program forms.
- Contract, work program, measure and public sharing controls say in plain words when a request gets no answer.
- Saving a contract entry, or retrying a save, no longer clears a newer entry you have started, including one started in another tab.
- A contract save is refused, and kept for the person who made it, when someone else has since signed in on the same browser.

**View-only access**

- People with view-only access can read projects, plans, programs, grants, campaigns, scenarios, models, aerial missions, map packages, Safety, Corridor analysis and the document library without buttons or forms they cannot save. Saved award conditions, applications and assumptions read as text.
- Read-only members see campaign responses, activity, contracts, safety results, the work program, land use plans and Corridor Analysis as content to read, without forms or buttons that would be refused.

**Projects**

- Search the project list by name or summary, and sort it by what needs attention, next due date, name or most recent change. The list shows 25 projects a page, and the total is right past 1,000 projects.
- The Projects page has one list instead of a deadlines table and a set of cards. Each project shows its next due date, overdue count and budget used, on a phone too. Filter counts match the search, and searching keeps your place.
- "Download map layer" gives every project's site, study area and corridors as one GeoJSON file for QGIS, ArcGIS or a web map.
- A project lists and counts every milestone, submittal, deliverable, risk, issue, decision and meeting. It used to stop at six or eight. Open work comes first, and the rest sits behind "Show all".
- Edit a saved milestone, submittal, deliverable, risk or issue, including its dates, owner and agency. Records made from award terms keep their title and dates.
- Marking a submittal as sent or a milestone as complete asks for the date and starts on today. Sending a returned packet again raises its review cycle by one.
- A project has a one-page fact sheet, as a PDF or a web page. It prints only what the record holds and names what is not recorded yet.
- Enter a project budget on the Funding tab. A later change asks for a reason and an approval date and is added to the project's decisions.
- "Budget used" counts like with like. When the budget is the sum of deliverable budgets, spending that names no deliverable is shown apart.
- Record the outcome of a proposed decision, and correct a meeting's notes after it is saved.
- The Funding tab lists each spending entry. Staff can correct or delete one, unless a contract or work program already uses it.
- Times on a project page follow the workspace clock.
- The project Overview opens with decisions, reports and linked records. The Evidence tab opens with the project's files, and the Delivery tab puts overdue and blocked work first.
- A project lists only its own analysis runs, and each one opens its result.
- A returned submittal stays open as work to revise, and its earlier due date no longer counts as overdue. Enter a date to resubmit by and it shows in My Work and sends reminders.
- Entering a budget again after clearing it asks for a reason and an approval date, and is added to the project's decisions.
- Correct a saved award's name, amount, match, status, risk, obligation due date or notes from the Funding tab. Lowering an award below what was already claimed asks first, and a closed award keeps its amount until it is reopened.
- A project counts and lists every reimbursement request. Overdue totals used to look at only the six newest.
- The project status report reads on a phone without sideways scrolling. It compares deliverable budgets only with spending on those deliverables, and says how much spending that leaves out.
- Name the award a project submittal went out under when you add or edit it. The project page and My Work show it.
- Funding gaps say they do not count local match, and the Funding need field says to leave it out.
- The quick benefit-cost screen starts from the project's estimated cost instead of its funding need, which leaves out local match. Check the capital cost in screenings saved earlier.
- Cost candidate files can hold amounts with a dollar sign and commas. Using a row changes the cost estimate only, and renaming the project is a separate choice.
- The project status report and the Projects list count project invoices in Next due and Overdue.
- Milestones and submittals dropped from an award's current terms stay on the project schedule, marked No longer in award terms, and are left out of counts and reminders.
- A stage-gate decision can cite only runs that belong to its own project.
- A project's run summaries are at most three lines, name the figures the run did not measure, and link to the full run.
- A project's recent runs and activity list always show which figures a run did not measure, and Open full run opens that run's result.
- Clearing a project location or a study area also removes its mark from the map.

**Deadlines and reminders**

- My Work and the dashboard list the date each open award's money must be spent by.
- A submittal that has been sent is no longer overdue. It moves to "With reviewer" and its reminders stop.
- An award's obligation date leaves every overdue list and reminder once the award is recorded as obligated, and is listed once instead of twice.
- Reminders about a changed grant date give the new date, the old date and who changed it. Grants entered after their deadline send none.
- People with view-only access no longer see work they cannot act on.
- Download your next 12 months of deadlines from My Work as a calendar file for Outlook, Google Calendar or Apple Calendar. If any date cannot be read, or there are too many to include, no file is made and the page says why.
- Print a week-ahead sheet from My Work with overdue items, work due in the next 14 days, blocked projects and pending reviews.
- The "By person" view in My Work counts each team member's overdue, due and undated work for the next 7, 14, 30 or 90 days, and each count opens its list. Work with no owner, or held by someone who left, has its own line.
- My Work, the dashboard and reminders show when a watched grant's call closes beside your own decision date. Reminder emails say what each date is.
- Grant decision reminders use the day on your workspace calendar. An unread one follows the current dates, and goes away if the decision date is moved or removed.
- A program's nomination deadline and adoption target appear in the dashboard's list of dates.
- Recording an award clears that grant's open decision and application reminders.
- A record is overdue on every screen, file and reminder at the same moment: when its due day ends on your workspace's calendar, or when its exact time passes. With no time zone set, a due day is overdue only once it has ended everywhere.
- Award reminders name the obligation and spend-by day on your workspace's calendar. They go away when the date moves or is cleared, when the money is fully spent, or when the dates move to a reviewed award notice.
- The dashboard's Next date no longer skips a date that is still due, and a grant decision shows as overdue as soon as its time passes.
- A submittal returned for revision is no longer overdue because of its first due date. My Work shows its type, agency, award and due date, and editing it asks for the day to resubmit by. No reminder is sent for that date.
- A draft reimbursement request says who it is for and is not counted as overdue until it moves out of draft.
- The printed My Work sheet is sorted by day, says what each date is, and gives the reason beside a blocked project.
- Reminders disappear when their date moves or is cleared, when the work is finished, or when you stop pursuing the grant.
- The printed My Work sheet also lists open work that has no due date.
- A returned submittal's edit form names the date already saved under the Resubmit by box.
- Changing a workspace's time zone no longer sends a second reminder for the same grant closing, and an award spend-by reminder shows one date on the workspace's calendar.
- If a workspace's calendar cannot be read, its grant closing reminders wait for the next daily run instead of going out with a wrong day.
- My Work drops reminders for award dates that were withdrawn or replaced, and marks a report still due after its award is rescinded.
- Current reminders show even when many outdated ones are stored ahead of them. "Mark all read" is now "Mark shown read" and clears only the reminders on screen.

**Grants and awards**

- Edit an opportunity's status, title, agency, contact, application frequency and summary from its card. Each card names its project.
- Deciding "Awarded" marks the call as awarded and leads to recording the award. Decisions made earlier appear in the list of awards still to record.
- Track the same grant program for a second project from its catalog card.
- OpenPlan refuses an award that names an opportunity from another project or workspace, and says why.
- Opening, closing and decision times show on the workspace clock with the time zone named.
- An awarded or skipped call is no longer marked as closing soon or told to "keep monitoring". Setting a decision date after the application closes shows a warning.
- Renaming a tracked opportunity says when that removes it from its catalog program.
- A money entry that is not a number is refused and kept on screen. It used to clear the saved amount.
- The number of calls closing soon matches on Grants, projects, My Work and the assistant. A pursue-or-skip decision due soon is counted separately.
- Dates and times for funding calls, programs, awards, project records and a plan's public review are entered and shown on the workspace clock, with the time zone named. A time that cannot be read is refused instead of saved as no date.
- People with view-only access no longer see forms for programs, funding calls or awards that they cannot save.
- Text typed in an application section stays when you close it, open another section or reload the tab, until you save or discard it. Sections with unsaved text are marked, and a failed save keeps the text.
- Reopening an approved application section starts from the approved words, not the earlier AI draft. Removing a section asks first.
- An application with unfinished sections, or with Safety seed headings left in its final text, exports with a DRAFT stamp and a count.
- OpenPlan checks a saved application PDF against its recorded hash before you download it or add it to an evidence bundle. The provenance appendix says how each section's text entered OpenPlan and whether a draft was changed.
- ATP applications cite the adopted Guidelines and the day the program facts were read. Equity counts say how many tracts had no reported median household income.
- The grant catalog lists three federal transportation programs for Tribes: the Tribal Transportation Program Safety Fund, Tribal High Priority Projects and the Tribal Transit Competitive Program.
- A grant stops counting as likely money once its award is recorded, on projects, programs, reports and regional plans. If the awards cannot be read, likely dollars show as unavailable instead of a number.
- "Deadline sheet" on Grants lists every open award that must be obligated or spent in the next 3, 6 or 12 months, overdue first. Print it, or download every open award as a CSV.
- Add an opportunity by hand from the Opportunities tab, and correct its opening date later. A closing date before the opening date is refused.
- A grants.gov closing date shows as a day, marked "deadline time per NOFO", instead of an invented 11:59 PM.
- Record a proposal's solicitation number, format rules and questions-due date, and correct them later. My Work lists the questions-due date until it passes, but sends no reminder for it.
- After you record an award or a project's funding need on Grants, a notice names what was saved and the amounts. The form no longer carries typed amounts over to the next project.
- Saving a benefit-cost analysis tries once more by itself when someone else edited the project but its place is unchanged. Benefit-cost history and exports no longer say the place changed after an unrelated edit.
- A pursued call with no amount is no longer counted as $0. Projects, reports, regional plans and the assistant then say the funding gap is "at most" that figure and call it a possible gap.
- A grant the funder rescinded says so on its card, the project's Funding tab and the deadline sheet. Its money is no longer counted as committed or open.
- Recording one award's currency no longer blanks the other awards' totals. Awards add up by currency, and the page says how many were left out and why.
- The award conditions form says beside each box what is missing or wrong and accepts amounts with commas. A saved version reads as plain text, with the exact stored copy as a download.
- Editing an award stops and asks you to reload if someone else changed it after you opened the page. If claims change while you lower an award, OpenPlan says when the claimed total is now more than the award.
- Grants, Programs, projects and reports count open, pursued and monitored calls the same way, without awarded or archived calls. The count of overdue decisions matches the cards.
- Grants lists every project with a funding gap, largest first.
- If a teammate saves an application section first, your words stay on screen beside theirs and nothing is overwritten. An AI draft saved without edits is now always checked against its sources.
- An opening time typed for a funding call stays on the day and time you typed, in every time zone.
- The award deadline sheet and its file state the same currency, and an award entered by hand as closed is no longer described as imported.
- When a project's place changes, the benefit-cost workbench gives one instruction: review the place, then save.
- The funding gap list covers every project in workspaces with more than 1,000, and says so when the list cannot be read.
- The next obligation date skips awards closed before their date, and still shows when another award keeps its dates in its award conditions.
- Match totals leave out awards whose match is zero or was never entered, and say how many were left out.
- Finalizing an application section keeps the paragraphs you typed.
- When a funder rescinds an award, its milestone dates leave My Work, reminders, the projects list, the fact sheet and the Planner Agent's list. The project schedule keeps the milestone and says why. Reports due under that award stay listed and marked, because a final report can still be owed. To end one, withdraw it in the award's terms.
- A rescinded award is marked in the award lists and cannot be chosen for a new reimbursement request. A rejected request on it no longer offers Resubmit, and its worksheet says the award was rescinded on every page.
- Requested, paid and outstanding reimbursement on Grants, Invoicing and a project's invoices are totaled by currency. A request that cannot be added is named with the reason and no longer blanks the total.
- The Awards tab counts projects whose reimbursement is not assessed, so its counts add up to every project.
- A project's Local match line says Match not recorded when its awards leave the match blank, instead of No match committed. New project reports say the same.
- An application for a funder with no outline in OpenPlan opens ready for its first section. Before, choosing no template did nothing.
- A reimbursement request shows the same net amount in Grants, Invoicing, the project page and reports as the totals beside it.

**Invoicing and local measures**

- Saving a measure period without typing can no longer erase a recorded receipt. Removing one is its own step with a confirmation.
- Record your agency's adopted forecast and its source for each period. The period shows how far receipts are over or under it.
- "Mark sent" and "Mark paid" on a client invoice ask for the date. Dates that are in the future or out of order are refused.
- A reimbursement request that is approved for payment or paid stays on its award.
- Staff can correct a draft reimbursement request and update the status of its documents.
- The Reimbursement tab has one summary and shorter rows, and the page opens sooner.
- Saving one maintenance-of-effort figure no longer clears the other.
- The evidence badge on a reimbursement request counts only records for its own award, and reads all of them. When a project has several awards, a submittal that names none supports none.
- Reimbursement totals show exact amounts, with requests under recorded award terms totaled separately in the award's currency.
- Pull unbilled time for an invoice period, or for all dates. The invoice counts entries before and after the period, and flags hours that were deleted, changed or billed elsewhere.
- Unbilled hours are priced from the rate table in force on the day worked. Give each table an "Effective from" date: if two tables tie for a day, the line has no rate and asks for an amount.
- An owner or administrator can delete a draft reimbursement request after confirming.
- The reimbursement register and worksheet name each request that starts before the award's obligated date.
- An invoice or reimbursement request cannot be due before its invoice date. A request with a zero amount, or a retention outside 0 to 100, is refused at the box where you type it.
- Client balances show in the invoice's own currency. An invoice left out of the balance says why.
- Emptying a contract's not-to-exceed amount, project link, reference code, billing basis, dates or notes now clears it.
- The Invoicing page no longer shows workspace suggestions. They stay on the dashboard and in Grants.
- Residents can open and print one fiscal year from a shared sales tax measure. A deduction nobody recorded reads "Not recorded" instead of $0.
- Replace a leaked public link for a regional plan or a measure from its share card. The old link stops working, and the page stays published or unpublished as it was.
- Client invoicing, including its messages and the invoice PDF, says "contract" instead of "engagement", and says plainly when a contract's billing totals could not be read.
- Client invoices in different currencies appear as separate subtotals on the contract and the invoice PDF, and the invoice form says when that prevents a check against the contract limit.
- A client invoice line works out its amount from the quantity and rate. Pulled hours use the applicable rate even when it is on a later page of the rate list, and time without a rate accepts a typed one.
- Correcting an excluded payment or approving a draft cannot put a future payment into today's balance. An incomplete balance says how many invoices were left out and why.
- Invoice downloads stop if any line items are missing from the read.
- The reimbursement register flags requests without an award that cannot be totaled in dollars.
- Removing a time entry asks first, and deleting a draft request says which draft was deleted.
- A measure period that could not hand out all its money says how much is left, and names who had no figure when the saved records show it. A year with nothing reported says so instead of showing zero.
- Replacing an old public link leaves a colleague's newer link intact.
- Overdue amounts, measure tables and public measure pages fit a phone, and printed amounts stay inside their cards.
- A draft request whose due date has passed reads "Due date passed, still a draft" on the dashboard, My Work and the printed week. Work by person counts these drafts apart from overdue work.
- Recording a payment above the open balance asks first and names the difference. Money overpaid is shown apart from money still to collect.
- Invoice PDFs you send to a client no longer show the amounts of drafts you have not sent or your internal cautions. A draft's PDF says its totals do not include that invoice.
- Saves on the contract page are confirmed beside the button you pressed, and the entry form clears. A contract with no project says so, and its accounting file downloads after the contract is closed.
- Contract members and viewers see only the links they can open.
- A contract's row in Invoicing says when sent invoices exceed its not-to-exceed amount, and by how much. The warning on a new invoice also names other unsent drafts on the same contract.
- Marking an invoice sent asks for the invoice date when the draft has none. A sent invoice with missing dates says to void it and issue a corrected one.
- An invoice marked paid with money still open says so once, with the open, retained and disputed amounts. Marking an invoice paid no longer asks you to check its earlier payments, which had kept finances from being marked settled at closeout.
- Recomputing a measure period shows the result in that period's row. A contract page says when a calculation is done but its figures could not be updated, and keeps trying.
- On a phone or other narrow screen, the settlement and time entry tables stack each row with its labels.
- "Saved." goes away once you start the next contract or work program entry, so it never sits beside something unsaved.
- Retention and disputed amounts on an invoice paid beyond its total no longer count in the receivables totals.
- A credit larger than its invoice shows as a credit balance to review, not as money to return.
- Reimbursement requests show their award's own currency in the Grants follow-up queue and on the project timeline. One whose award terms or currency are missing shows a short reason instead of a dollar amount and is left out of the totals, with a note.
- The Planner Agent gives a separate total for each currency when it describes unpaid reimbursements and client invoices.
- An unfinished correction to a contract entry, baseline or schedule stays available after an earlier try is saved, and shows what differs from the saved version so you can save or discard yours.
- When a correction would overpay an invoice, the question states the invoice's open balance today, with the original entry still counted.

**Regional plans**

- A chapter keeps text you have not saved if you reload or follow a link in the same tab. If a colleague saved after you opened it, OpenPlan shows their version and keeps yours instead of replacing either.
- The plan list has two plain filters, stage and board packet, and one button that updates every board packet that needs it.
- The public plan document follows the plan's recorded status instead of always saying draft. While review is open it links to the plan's comment campaign.
- Add several projects to a plan at once from the plan's own page, with search and checkboxes.
- Download a plan's project list as a spreadsheet file.
- Plan documents print dates on the workspace calendar and leave out notes meant for staff.
- A plan with more than 1,000 projects shows the right counts and totals on every page, document, export and board packet, and in the assistant. A download is refused if part of the list cannot be read.
- Plans name each period where costs exceed recorded revenue or revenue is missing, even when the overall total balances. The financial table shows other costs and total cost.
- Plan pages, packets and assistant replies say this compares recorded amounts and is not the agency's fiscal constraint finding. AI chapter drafts are told never to call a plan fiscally constrained.
- A project with no funding need says "Funding need not set" instead of "$0 still to raise". A plan is no longer called covered while some of its projects have none set.
- The plan document leaves out drafting hints, internal chapter labels and staff notes. A chapter reads "Still being written" only when it is unfinished.
- Residents read in plain words what a plan's financial section is missing. If a plan in review has nowhere to comment online, the page tells them to contact the agency, and staff see a warning.
- Public review opening and closing times show with the time zone, and are entered on the workspace clock.
- Saving a plan or a travel model no longer removes a linked record that a colleague added while your edit page was open.
- Compare two implementation reports for the same adopted land use plan version, and print what changed in each action's status and evidence links.
- A board packet is marked out of date only when something it printed has changed: plan details, chapters, project costs, funding, public responses or model evidence. The page names what changed. Reports, Regional Plans, the dashboard and the Planner Agent give the same answer.
- A packet file made before this release says that only its saved counts were compared, and lists the records saved since. Make a new file to have everything checked.
- Packet generation stops if it cannot read a required page of records.
- A plan period that mixes dollars of different years no longer shows a balance or "Costs covered". It says the amounts are not comparable and names the years.
- The plan's financial table shows every money column when there is room. On phones, narrow windows and paper, each period becomes a block of labeled amounts. The heading names the periods that fall short or have no recorded revenue.
- Project costs, plan totals, report figures and public plan pages show cents when a figure has them.
- The totals at the top of the regional plan list count a project and its invoices once, even when two plans include it.
- A public review must close after it opens, and horizon years, review dates and the map pin must be entered or cleared in pairs. The forms say so before you submit.
- The public plan says once that its funding figures do not establish legal compliance or authorize spending. Its chapter lists show their numbers and bullets, and residents are no longer told to set up a map key.
- The plan export and board packet list their sections in the order they print. Printed plans keep project cards, boxes and headings together across pages.
- Project lists no longer say the plan, or a period, pays for illustrative and candidate projects.
- Staff can see which adoption checks remain, and packet editors show section names instead of codes.
- The implementation report form says beside the dates when the end date is before the start date, and the new land use plan form names each empty box.
- The public plan, staff page, exported plan and board packet give the same fiscal result when the plan's periods do not cover all of its years. When a plan has an inflation rate and an amount has no price year, the check says Not determined and names the amounts that need a year.
- Project lists give a separate subtotal for each price year instead of adding dollars of different years.
- A board packet needs at least one section turned on. When you make several packets at once, OpenPlan skips one with no sections, makes the rest and says how many need a section.
- A board packet made by an earlier version is marked as changed when the reimbursement status it printed has changed, such as an award financially closed since. Making a new file dates its funding summary to that file.
- A board packet's next step for public review fits the plan's stage and its campaign, whether the campaign is a draft, not open yet, open, past its end date, closed or not created yet. An adopted or archived plan is no longer told to start public review.
- Flagged comments count as waiting for staff review on a regional plan, its packet and its printed document.
- A regional plan with no operations and maintenance costs recorded now says Not recorded and Not determined, instead of $0 and "Recorded revenue covers total costs". Enter 0 for a period with none. If recorded costs already exceed revenue, the plan still says so, and gives the shortfall as "at least" unless a period also has no recorded revenue.
- The cost and revenue sentence names the price year when every amount is in the same year's dollars, and names each source without a price year once.
- A plan's funding gap reads Not known when none of its projects has a funding need. Counts of projects with a gap also say how many have no need set.
- The plan list and overview count linked projects whose funding could not be assessed, so the groups add up to the total.
- When a period has no revenue estimate, the plan shows how much recorded costs exceed recorded revenue and leaves its balance undetermined.
- A period that is short of money with no operations costs recorded shows its cost and shortfall as "at least" in the table too.
- Older board packets no longer ask for a refresh only because ready comments are counted another way.
- The Still unfunded card says when funding covers every project, or when that could not be assessed.
- A period with no revenue and no operations costs recorded says its costs are at least the amount shown. The chapter draft warning reads "Plan balance not determined".
- Plan text says a period's costs are incomplete, or that it has no recorded revenue, instead of stating $0.
- Large amounts in the table of periods no longer push the Status column out of view.

**Programs**

- Add and remove a program's projects with search and checkboxes. They show in a table with costs that you can download.
- People who cannot save do not see the edit form.
- Saving a program changes only the fields and links you edited. The form lists every plan, report and campaign in the workspace, and asks for another date when it cannot read the one typed.
- A program and the programs list count every funding call, past 1,000. Likely dollars reads "Not recorded" when no pursued call has an amount, and says how many have none when only some do.
- Start an Overall Work Program report from the last one. Work elements, outstanding work and issues carry forward, and the new facts are left blank.
- Changing the baseline on a work program report no longer deletes the progress rows you wrote. Saving names the row that still needs an element or a date.
- Owners and administrators can compare a corrected period report with the issue it replaces, and download the differences.
- Period review also checks time and expenses with no program assigned, including expenses with no project or amount yet.
- Performance measures in percent show the gap to the target in percentage points. A program that covers one fiscal year shows that year once.
- Contract and work program amounts read as money in the record's own currency, and entries are listed by person, date and description instead of an ID.
- When a contract or work program entry, or a row in an import, is refused, the page names the box or row and the reason, and keeps what you typed. Retry appears only when a save may have gone through.
- The contract position says when the baseline does not state who bills whom.
- A new work program report includes entries saved up to the moment you save it, unless you set a cutoff. The preview gives the time its entries were read and says how many known entries were left out.

**Public engagement**

- Rename, reorder, archive and restore survey answer options. Archived options keep their name on past answers.
- Move survey questions up and down. A question cannot go above the one its show-when rule depends on.
- Results keep one card per question when you change a closing date, translation or order, show the scale labels you typed, and list every written answer, up to 500 a question.
- Download a campaign's wording for one language as a spreadsheet for a translator, and load the finished sheet back as unsaved drafts to check. Up to 200 translations save in one step.
- Survey responses waiting for review come first. Select several and approve or withhold them together with one reason, and see place answers on a map while you review.
- Bulk comment review shows what each comment says, and names any comment that could not be updated and why. The campaign list shows how many comments wait on each campaign.
- Compare any two single-choice survey questions in one table, and save or share its address. Counts under 5 are hidden, along with enough others that a small group cannot be worked out.
- Make a QR code for a live campaign's public page, as SVG or a print-size PNG, in the page language you choose. Codes made from an easy link name keep working after you regenerate the share link.
- Residents can sign up for email updates right after they comment. Confirm and stop links now ask for one click, so mail scanners cannot subscribe or unsubscribe anyone.
- Residents can attach phone photos above the size limit, because the browser resizes them first. If a photo cannot be read, their comment stays.
- "Take the survey" on a public map opens the survey instead of the comment form. If the map cannot be shown, the page tells residents what they can still do, in every language.
- Grouping comments by topic includes every approved comment. "You said, we did" drafts say how many comments were used and how many were skipped.
- When you create a campaign from a template, you can edit its public description before residents see it.
- Residents' connection codes and browser details are no longer sent to staff browsers with their comments.
- The representativeness panel says why there are no census figures instead of always asking you to try again.
- Engagement review PDFs number comments that have no title, leave out empty survey sections and keep a staff response together when it fits on a page.
- When the census withholds a count, survey comparisons leave the affected share unknown instead of treating it as zero. They also explain when a show-when rule could reveal small groups.
- An old confirmation email for a closed, archived or draft campaign can no longer add a subscriber or show the campaign's title.
- Residents can check a photo and its filename before they send a comment, and can still see and remove it after a reload.
- The survey tells returning residents when their saved answers were brought back, says where answers are kept, and tells people on a shared computer how to clear them. It warns if some questions could not load.
- When a map is unavailable, residents see only what still works, and staff find the setup instructions on staff maps.
- When part of a campaign cannot be read, the page says so once above the tabs and marks the tab it affects.
- After you save, publish or unpublish a survey question, the builder shows whether it is still a draft without a reload.
- A survey map question answered only in words now keeps the answer, shows it in the results and includes it in the export.
- After sending a survey, the page moves to the receipt. A problem is stated once, beside its question, with dollar signs, percent signs or points. The survey explains what happens to a name and to answers.
- The comment form says when it brought back a saved comment, and people on a shared computer can clear it. Cancelling a reply no longer erases a separate comment you had not sent. Choosing a wrong file no longer removes the photo already attached.
- The campaign Record tab uses plain words, and says it checks only for comments with the same title and text. Reports made from a campaign are titled Engagement Report.
- The full public link shows on a phone, answer names stay in view when you scroll a survey comparison, and public forms give no map instructions when the map cannot start.
- Representativeness gives no ratio for a measure that fewer than two census tracts reported, and calls its comparison figure a weighted average of tract rates, not the area's rate.
- Surveys with more than 1,000 answer choices show residents every published question and choice, and exports name every choice. When a survey cannot be fully loaded, the public page says so and does not accept answers.
- A survey question nobody could answer, such as one asking for two choices when only one is left, can no longer go live. The builder marks it and says what to change. Publish waits until what is on screen is saved, and gives the reason.
- Long tables on printed public pages continue across pages instead of leaving most of a page blank.
- The map on the public comment form drops its mark when a resident clears the place, starts over, cancels a reply or shares another response, and draws it again when an unsent comment or survey answer comes back.
- Discard saved answers on a survey removes the copy on the site and the copy in the browser, and says so only when both are gone. Answers brought back in a shared browser offer Start a new draft.
- Staff see the name a resident gave with a survey response.
- Budget question messages show cents.
- The engagement project list and filtered campaign counts include records beyond the first thousand.
- Comment and survey forms hold still while they send, and a comment's receipt shows exactly what was sent. Cancelling a reply moves its text to a new comment without leaving a second copy.
- When a survey question changes after a resident answered it, the resident is asked to keep or change that answer before sending. If the option they chose was removed, they answer again or, when the question is optional, leave it blank.
- The survey says a resident can come back only when their browser really kept a way back. Saved answers that could not be opened are tried again on the next visit, and discarded answers no longer come back.
- The survey builder refuses to publish a question whose full required answer would be too long to send.
- A survey or comment sent, saved or cancelled in one tab no longer deletes newer words typed in another tab or after the form was reopened.
- A survey answer erased on purpose stays erased. Open saved answers brings back the older saved version.
- Survey budgets in dollars and cents show both digits, such as $1,000.50.

**Team and sign-in**

- Owners and administrators see what became of their five most recently answered invitations and can invite someone again. "Email the link" opens a ready-written message in your own mail program.
- A person who opens an invitation while signed in with another account can switch in one step.
- Sign-in, sign-up and password problems are explained in plain words with the next step, including sending a new confirmation email.
- Owners and administrators can rename the workspace from Workspace setup.
- Change your password from the account area beside "Sign out".
- Links in sign-up and password emails open a page with one button, so a mail system that checks links cannot use them up first.
- Signing in on a new browser opens the workspace you joined most recently, so an invited person lands in the agency's workspace. People who sign up from an invitation do not have to name an organization.
- Inviting someone who is already on the team says so. Withdrawing an invitation asks first, and a new invitation says the earlier link stops working.
- Password reset and confirmation links work even when the sign-in service sends them to the home page. A link that failed shows the reason on the sign-in page.
- Changing your password names the account, can be cancelled and ends with "Password changed". Opening an emailed link while signed in says so and offers your dashboard or a new password.
- Reopening an invitation you accepted opens that workspace. A closed invitation says to ask for a new link before you create an account.
- Roles read Owner, Admin, Member and Viewer everywhere, and a refused workspace name says which rule it broke.
- If you run your own installation and people open it at more than one address, add `https://<address>/**` for each to Redirect URLs in Supabase Auth. Local installs work as `localhost` or `127.0.0.1` on any port.
- Owners and administrators can print who has access to the workspace and which invitations are still open, for example before closing a contract.
- A role change or removal stops if the member's role changed while you were working.
- A workspace name over 120 characters is refused in Settings with a message instead of being cut short.
- Sign-in, sign-up and password reset say when an email address is not valid instead of asking you to try later. An invitation shows the same closing day as the team list.

**Reports**

- Board packets, status reports and analysis summaries open with the project. OpenPlan's own records move to an appendix at the back.
- Printed reports show the question each analysis run answered, the map settings saved with it, and when the copy was generated.
- Links to OpenPlan pages carry the full site address, so they work from a downloaded file. Set `NEXT_PUBLIC_SITE_URL` if you do not host on Vercel. Without it, reports print no links.
- A project status report lists every project in the workspace on one printable page, late projects first, with decisions waiting and made. The same table downloads as a CSV.
- A campaign report shows what residents said: comment counts, themes and the comments staff approved for reporting. Private items and staff notes stay out.
- Project and campaign reports print times on the agency's clock with the time zone named, and keep each entry and its heading on one page.
- Regional plan and campaign reports no longer open under a warning when nothing failed.
- New report offers only the chosen project's analysis and county runs, with runs that belong to no project listed apart. It no longer preselects another project's county run.
- Project reports give the full count of deliverables, risks, issues, decisions and meetings, and name the award and terms version behind each award ceiling. Record links and checksums sit under "How this file was made".
- Campaign reports show all topics and sources, explain why an approved item was left out and say what a grouping of comments means.
- A failed read no longer marks a regional plan packet as out of date, and its funding changes show as dollar amounts.
- PDFs print linked pictures only from public https addresses. A picture that cannot be loaded is named where it would have been, and one slow link no longer costs the PDF its layout.
- Printing a report page leaves out the app's menu and header, the page's tabs and navigation links, and the report settings form.
- The AI interpretation box and report section appear only when AI wrote the text.
- Saved summaries that state crash or census figures the run cannot support are left out of results and reports.

**Safety**

- Download a crash history table by year and severity, with people killed and pedestrian, bicyclist and motorcyclist crashes. It is withheld, with the reason, when a matching crash could not be counted.
- Download the high-injury network as a map layer or a table that states the method, years and coverage.
- Crash downloads work for a drawn study area.
- When crash data cannot be retrieved, Safety says why and offers to try again. Crashes from an earlier retrieval stay on screen with their date.
- Choose the last four or five years of crashes. Safety names any year that came back empty.
- Filter counts include every matching stored crash, past what the map can draw.
- Choosing an area with stored crashes opens its filters and coverage. Reloading Safety in the same tab restores or offers your last study area and years.
- The Imports list says how each retrieval ended in words. The note under the downloads tells apart no retrieval, no source and filters that match nothing.
- Compare recorded crashes before and after construction on a saved area, and download the table with its dates, filters and limits. The difference is held back when the later period is too recent for the source.
- Countermeasures that match a segment's recorded crashes come first in the list. Every choice stays available.
- Switching off every severity shows no crashes and turns the downloads off, instead of showing them all.
- Safety says when a project has no study area yet and links to where you set it.

**Planner Agent**

- Suggested actions and typed questions work on the Grants, Invoicing, Engagement, Safety, Aerial, Knowledge Base and Data hub pages. They returned an error there before.
- The project task box is readable in light mode, other projects are picked by name, and the drawer and approval box use fewer, plainer words.
- In a workspace without an AI key, typed questions get a standard summary in one step, and the page says so before you ask.
- The Planner Agent cannot edit a program, change its projects or rename a workspace.
- Without an AI key, the Planner Agent can count projects, plans, reports, campaigns, programming cycles and runs. It says when a reply is the closest built-in summary instead of an answer.
- Its grants, invoicing, engagement, aerial, library and data summaries count every record instead of the first 200. Records or amounts it could not read are called unknown, not missing, ready or zero.
- Review what the Planner Agent and members did by start date and outcome, page back to older actions and download every match. Each action says who did it and who approved it.
- Chat, drafting and document reading use Claude Opus 5.6 by default. Your own model settings still apply.
- Grants and the Planner Agent put the same overdue decision first, and the Planner Agent also names the next grant date.
- Requests to the Planner Agent can no longer change awards, replace public links, edit project records or create project and engagement reports. A person does that in OpenPlan.
- Built-in answers to common grant and report questions no longer start with an AI key warning. Asking how many grants gives separate counts of funding opportunities and awards.
- Agent activity names the member who acted and the record when they are available.
- The Planner Agent gives the same counts of watched and pursued grants as the Grants and project pages.
- The client invoice brief says what sent invoices bill. It no longer calls the full amount unpaid.

**Corridor analysis and Data hub**

- Run history loads each run's map and results when you open it, shows the true number of stored runs, and reaches the oldest one. A link to an older run opens it.
- Each transit feed on the Data hub shows its routes with trips a day, peak headway and busiest hour for weekdays, Saturday and Sunday, and downloads them as a CSV.
- Data hub counts every connector, dataset and refresh. When a read fails it says which part, instead of showing zero.
- People with view-only access no longer see a registration form they cannot save.
- On a laptop, results and run history show at full height, and the side panel scrolls to its end.
- Corridor analysis describes a project only after you pick one.
- Transit stops are counted inside the corridor instead of the rectangle around it, and a narrow corridor is counted by the census tracts it touches.
- Download the Title VI service comparison. Group sizes that were not classified stay blank, and a threshold that is not a number is refused.
- Census figures from only some counties are no longer shown as the whole study area. They are withheld and the run says why. A study area with an excluded center leaves out the tracts wholly inside it.
- The Title VI service comparison covers every tract in the feed's service area, or says the read failed.
- Before you use a new transit schedule, see how trips, hours of service and peak headway change for each route, direction and day. Search routes, or show only those losing trips.
- The Title VI service comparison and its CSV name the feed used and the other ready feeds left out, and say when the feed has no service on the selected day.
- The transit route table tells days the feed never counted apart from days with no trips. A transit file that is not a ZIP is refused before anything is saved.
- "Due to check" on the Data hub lists datasets on a schedule with their linked projects and latest refresh. Logging a successful refresh moves the next check date forward.
- Data hub forms say what is wrong beside the field instead of failing at the end with "Invalid input". A refresh cannot finish before it starts.
- Corridor analyses reuse checked federal crash files instead of downloading them each time.
- Corridor results, exports, reports and comparisons say "Not measured" or "Withheld" where a source was not read, instead of 0 or "no". Earlier runs read the same way when you open or export them.
- The corridor CSV and GeoJSON say, for each source, whether it was measured, estimated, withheld or unavailable, and why.
- Comparing two runs no longer says "No change" when a figure is missing from either one. When their crash records do not match, only the fatal crash, safety and overall score differences are held back.
- Corridors in Connecticut get census, jobs and equity figures. A model worker that reads the Census with its own key still gets none there.
- Loading census tracts for a county fails and stores nothing when the Census boundary service returns only part of it. A short county used to be reported as fully loaded.
- Save a map view to a file and open it on another signed-in device. OpenPlan warns when a layer has changed since.
- When the census withheld a count, the affected share, score or rating is unknown on maps, in corridor results and in stored tract rates. Equity results say how many tracts could not be judged.
- A saved run with no crash record labels unsupported zeros "Not recorded". Older runs with a cut-off crash record withhold severity counts, density and the safety score, and keep the number of matched records.
- A corridor run whose overall score is withheld can be downloaded as a report or PDF, which says why.
- Two runs with nothing in common say nothing could be compared. When two crash reads cannot be compared, the page gives a reason.
- Choosing a project fills in its study area, or offers it if you already have one.
- Transit feed cards show routes, stops and trips, with an import history and a short way to update an uploaded feed.
- Adding a GeoJSON or KML map layer lists the attributes the file carries.
- When a transit file is refused, the reason appears on that feed's card.
- The accessibility score, walk and bike rating and mode-split benchmark add commute shares only from census tracts that reported all of them, and say how many tracts were left out. Reports that cite a model run and scenario comparisons say so too.
- Scenario comparisons no longer subtract a corridor's census figures from a whole county's, and comparing two runs no longer treats two map overlays as the same because they share a name.

**Models and aerial**

- Choose which traffic run the volume map shows, and download its volumes. Each file says whether it holds all links or only mapped links with traffic, rounded.
- Change an aerial mission's status, correct its details and log its packages on the mission page.
- See every recorded planning assumption that differs between a scenario's baseline and each alternative, with zero kept apart from not recorded. Each attached run shows the assumptions saved with it and whether its validation passed, failed or was inconclusive.
- A model run, its results, and network zones and connectors can no longer be tied to another workspace's scenario or to a different package version.
- Plan a repeat drone visit from a saved flight plan. It carries over the area and settings, and the crew generates and checks new flight lines.
- A flight plan cannot be saved or exported when its lines came from a different area, height, speed or other settings. The page and the KML file say to set the return-to-home altitude on the controller.
- Drone photo upload accepts only JPEG, PNG and TIFF, the types that can be processed. A processing request includes every photo, not only the first 1,000, and the finished job says which files in a ZIP were not used.
- Scenario assumptions are edited as labeled lines with a name and a value, instead of a block of code. Trip generation has ordinary fields for land uses, quantities, shares and trip length.
- Everyone sees the same labels, units and "Not recorded" on a scenario entry, and a baseline no longer asks for a run once one is attached.
- Saving a model, a scenario set or an existing scenario entry shows "Saved."
- Aerial mission pages say area instead of AOI, and the zoom buttons on the Aerial map no longer cover the legend. Corridor and flight plan lengths show miles first.
- On a short window the map layer list keeps room for its switches and the legend scrolls. On a phone, the button that shows the map sits below the header, where it can be tapped.
- New sketch runs calculate the Census commute comparison from commuter counts and round only the final percentages.

**Projects and help**

- A project list import blocks a row with an unquoted comma, such as a cost of 1,000, and says why. It used to import a cost of 1. A file with no project rows says so.
- Help and the dashboard checklist say that machine translation of comments and campaign text needs the AI key. You can still type campaign translations without one.
- Help's getting-started list follows the dashboard checklist, and each step is a link.
- Workspace setup says in one line each what is turned off on this server and what that means for your work, including whether new model runs will be refused. It no longer reports your workspace's own Census key as missing.
- Correct an unsupported delivery phase or status in the project import preview before you create the project.
- The project workbook writes costs as numbers, so Excel can total them. It names any row whose amount had to stay as text.
- Importing an exported project warns when it is already in the workspace, even after a rename. You can still make a separate copy.
- A shared regional plan or measure link offers to switch to the workspace that holds the record, if you belong to it.

**Under the hood**

- Building OpenPlan from source needs less memory. The build checks the app, and
  `npm run typecheck` checks the tests as well.
- Required checks run in parallel parts, so a change is live in minutes instead of most of an hour. Several superseded modules are gone.
- Project, regional plan, report and campaign pages load the map library only when a map is shown. The Planner Agent loads when you open it.
- The dashboard, My Work, Projects, Grants, Reports and the document library no longer read the full text of every report.
- Projects, campaigns, the dashboard, Grants and long-lived reports open sooner, because their records are read together and large tools load only when you open them.
- The site health check fails when a scheduled job stops succeeding.
- Funding and schedule counts show Unknown instead of zero when the records behind them could not be read.
- The code font loads only where code is shown.
- The hosting guide lists why a public map can be unavailable even when a map key or style is set.
- The Title VI policy form names what its thresholds are compared with: how much worse service is, as a percent of the rest of the service area's.
- Dashboard, Projects, Grants, Engagement, Safety, My Work and Invoicing open faster: they check your sign-in and workspace once per page and read only what the page shows. My Work shows your queue while reminders load.
- Grants finds a project's crash records however many the workspace holds, and warns when it cannot read them all.

**Local measure claims and annual limits.** Back up the database and private files
before upgrading. After migration 459, install the following files in order before
deploying the dependent application. Confirm 461 versions through `20261215000200`.

1. `20261215000100_measure_claim_decision_custody.sql` keeps new claims with
   the same fund, recipient, period and fiscal year. Only an owner or administrator
   can decide a claim. Backup links are fixed after submission. The links do not
   freeze the contents of the original files. Existing discrepancies remain for
   review. The updated application also checks the version that staff reviewed.
2. `20261215000200_measure_allocation_cap_custody.sql` checks deductions for
   the same fund, clause and fiscal year against the recorded limits in date order.
   Correcting an earlier amount cannot exceed a later recorded annual limit.
   Check earlier entries if an amendment lowers the limit below prior deductions.
   The database serializes these allocation writes across workspaces for the
   duration of each transaction. Schedule the upgrade when edits can pause.

**Grant payment dates and closeout.** After confirming migration 461 and the
measure application, take a new backup of the database and private files.
Follow the [grant calendar procedure](docs/ops/hosted-install-windows/20261215-award-calendar/README.md)
to install `20261215000300_award_workspace_payment_dates.sql` separately.
Confirm 462 versions through `20261215000300` before deploying the grant changes.
New payments use the workspace calendar and cannot precede a recorded invoice
date. Only an owner or administrator can close or reopen an award. If the day
changes during an ordinary closeout, review the award again. Previous closures
and payments with unknown dates remain on file without a new certification.

**Award closeout, retention and claims above the award ceiling (KI-2026-11-17-031 and KI-2026-11-17-033).**
Install `20261212022752_reimbursement_retention_and_ceiling.sql` before deploying the application.
The [installation procedure](docs/ops/hosted-install-windows/20261212-reimbursement-controls/README.md)
covers history 458 to 459, backup, restore, rehearsal and verification.
The database now refuses ordinary financial closeout while a paid request has retained funds.
OpenPlan cannot record the settlement of retention. The migration leaves prior closures unchanged.
When a new claim or a transfer raises claims above the award ceiling, the planner must explain
the excess against the reviewed award, request and amounts. The register and reimbursement
worksheet show the explanation separately from general notes. Funding summaries distinguish
net payments, held retention, excess claims and recorded releases across awards.

**The three proven job records say their accessibility reading covered the first screen only (KI-2026-11-17-032):** each record's README now says that its screens' "no serious or critical axe-core findings" covered what was on the first screen, because OpenPlan scrolls an inner pane, and gives the serious colour-contrast counts an agent measured on the same screens with the whole screen read before PR 520's fixes (41, 12 and 43) and after (none). The records, their files and their other findings are unchanged; each README's hash is re-pinned in the capability registry. Nothing to do on upgrade.
**Agent screen checks read the whole screen, and text on tinted boxes and status badges is easier to read (KI-2026-11-17-032, KI-2026-11-14-111):** the proven-job journeys now unroll OpenPlan's scrolling pane before axe and the screenshot, so colour contrast below the first screen is measured and a screen too tall to read whole is refused. Tinted boxes (`bg-muted/20` and similar, about 190 uses) now tint toward `--secondary` instead of the grey that muted text is drawn in, so the muted text, labels and status badges on invoice rows, award boxes, the close-out box, delivery rows and campaign record cards clear 4.5:1 in every palette, light and dark. The light-mode status colours are about 7 percent darker so badges also clear 4.5:1 on `--secondary`, and twelve faded muted labels (for example "Source not recorded" on the project overview) are no longer faded. In dark mode those tints, hover fills and loading skeletons are now close to the panel colour.
**Award money on the Funding tab and Grants adds up, and only owners and admins close an award (KI-2026-11-16-131 to -133, -140 to -143):** the project Funding tab, its register badges and the Delivery tab's invoice tiles now sum every invoice, not the six newest, and say "totals withheld" with the count when the read comes back short. Moving a request into review, submission, approval or payment is refused when it would take the award's claims above its ceiling, unless the planner adds a note saying why; the note is saved on the request. Grants' Uninvoiced figure is summed award by award, and claims above an award show as their own "Claimed above awards" figure. Completing an award's obligation milestone asks for the date it was obligated, and the Funding scan then reads "Obligated" instead of "Overdue". Rows bound to award conditions on Invoicing carry the status control, and the entry reads "Log a reimbursement request". The warning and urgent badges are a shade darker so their text clears 4.5:1 in every palette, and each Funding scan figure is labeled. Close-out, reconciled close-out, a closure recorded on import, and reopen now need an owner or admin; a member sees the reason in place of the control and every award creator hides "Already closed?" from a member. Completing an obligation milestone also records its date on the award when none is recorded, and every screen and the worksheet read the award's date. Moving a claimed request to another award asks for the same note when it passes that award's ceiling. No migration.
**Award close-out and reimbursement requests are held by the database, in a three-file migration window (history 455 to 458; KI-2026-11-16-130, -134 to -139, KL-2026-09-04-024):** install `20261117000000_award_closure_custody.sql`, `20261117000100_reimbursement_request_status_custody.sql` and `20261117000200_reimbursement_dates_and_numbers.sql` in one transaction before deploying this code; the pre-checks, post-checks, probe and rollback are in `docs/ops/hosted-install-windows/20261117-award-custody/`, and the window stops if any award already holds two requests with the same number. After it, an award's closure changes only through the close-out: a direct write to the closure columns from the Data API, by a member, an owner or the service role, is refused. Close-out is refused while any linked request is a draft, in review, submitted or approved for payment, and a close where paid requests exceed the ceiling needs a note stating why. An award that finished under its ceiling can be closed with the unclaimed balance released and a required note; the worksheet prints the released amount. Requests are saved as drafts and move forward only, and their amount and retention are fixed once they leave draft; "Mark paid" asks for the payment date, which the worksheet prints ("Not recorded" for requests paid before this release); "Mark rejected" on a submitted or approved request asks for the funder's reason; a rejected request offers "Resubmit", which opens the composer with the next number (1 becomes 1A) and links the two, and the worksheet lists the resubmission under the request it replaces. An award can record the date it was obligated, authorized or allocated; a request whose period starts earlier draws a warning, and the worksheet prints the date or "Not recorded". The same number cannot be logged twice on one award, and a $0 request is refused. The register on Invoicing now carries the status control on each row. Ordinary close-outs write no closure receipt row, so a closed award stays deletable with its project.
**The proven job checker closes the gaps review 81 found in the third job's checker (KI-2026-11-16-112):** an ATP record is now refused when a journey's harness checkout is not the record's commit, when its journeys overlap or run out of the definition's order, when an application's export time disagrees with the PDF cover's Assembled time, or when the PDF says a tribe or agency prepared, adopted or submitted the application. For every job, a record is refused when its journeys report different builds, or when the record, a PDF, a workbook or any pinned JSON file (run files and inputs included) holds a bare `token=` or `code=`, a link's one-time token or a PKCE name. The three committed records are still accepted. Nothing changes for a planner or a deployment.
**The reimbursement worksheet and the project Funding tab read more honestly (KI-2026-11-16-136, -145, -146):** a row that reaches the bottom of a worksheet page no longer prints under the repeating "not a funder's form" footer; the worksheet now says OpenPlan does not record a payment date on reimbursement invoice records, instead of "not available on this deployment yet"; the Funding tab prints Not recorded for a funding need nobody saved, where it printed $0.00 (a need saved as 0 still prints $0.00), and an award match of zero reads "$0.00 or not entered", because the match column cannot tell a typed $0 from a blank one; a negative amount is refused as "cannot be less than zero"; and the CSV candidate note on the Funding tab clears 4.5:1 in dark mode. No stored number or total changes. Lane 84 also recorded the blockers to a fourth proven job (KI-2026-11-16-130 to -144) and a draft decision note at `docs/reviews/product-direction/proven-jobs/2026-11-16-fourth-proven-job.md`.
**A grant application PDF reads as a document (KI-2026-11-16-104, -125 to -127):** the cover's boxes now print right under the title, the cover lines and the DRAFT stamp, above the opportunity summary, and stay together on one page; a section's card and the provenance appendix stay whole when shorter than a page; an appendix heading stays with its source line and first fact; the provenance table prints each finalized time as "Nov 16, 2026, 15:31 UTC", says once under the table when no workspace time zone is set, and fits the 2027 ATP template's ten rows on one page; a run title the product cut mid-word prints cut at a word with three dots; and an optional checklist row with nothing attached reads "Not attached", still outside the DRAFT count. This applies to every application export, SS4A included. No fact, section title, appendix heading or DRAFT count changed, and the third proven job's checker accepts the new PDFs (agent-run, local fixtures; the hosted PDFs were not printed again). Nothing to do on upgrade.
**An ATP application's equity appendix says what its counts and score count (KI-2026-11-16-111, -120 to -122):** Appendix E printed "Low-income tracts (ACS proxy): 0" and an equity screening score of 0.0 with no word on the fixed income line behind them, which a reader could take as a finding about the people of a place. Each proxy count now prints the total it is out of and its rule, for example "0 of 1 tract. A tract counts as low-income here when the ACS reports a median household income for it below $50,000. A tract with no reported median is not counted." Under the score, one line says what the score adds up, that a low score means few tracts met those fixed lines, and that it is not a finding that no disadvantaged community is present. The closing note says the Guidelines use their own income threshold and Census data years, stated in section 12.A, and prints no Guidelines dollar figure. The corridor report's equity table and the ATP screening packet carry the same lines, each number read from the constant the calculation uses. One tract prints as "1 tract". An application exported again prints the new lines; saved exports and the three recorded proof PDFs are unchanged. Not changed: the proxy itself, the Explore map's hover note and the corridor summary's sentences (KI-2026-11-16-122). The export now also says how many tracts had no reported median household income, or that an older run did not record it (KI-2026-11-16-121). Nothing to do on upgrade.
**Next.js moves from 16.4.2 to 16.4.6:** GHSA-mfr8-8qww-v76h, published November 16, 2026 (moderate), covers Next.js 16.3.0 through 16.4.4: a function marked `use cache` and called through `unstable_cache()` can disclose values across root params. 16.4.5 is the first fixed release. The deepmerge exception (GHSA-gcqx-w48m-w2h4) is removed from `openplan/audit-exceptions.json` because npm audit no longer reports it, which the audit treats as a stale exception. Both had turned the dependency audit in the qa gate red on main and on every open PR. No migration; redeploy as usual.
**OpenPlan has its third proven job (KI-2026-11-16-110):** on November 16, 2026 an agent took a California Active Transportation Program (ATP) application from sign-up to an exported application PDF on the hosted site, on commit `95be0369c`, in Trinity County, Yreka and the Hoopa Valley Reservation. The record, its three run files, the three PDFs, the inputs and a README are in `docs/product/capability-evidence/`, pinned by hash in the capability registry, and the direction check reads them again on every run. It is a rehearsal of the 2027 Small Infrastructure form: the statewide call closed June 22, 2026, nothing was submitted, every PDF is stamped DRAFT with 17 required attachments missing, and no person reviewed whether the PDFs are useful. Nothing to do on upgrade.
**The third proven job has a journey script, rehearsed on a local build in three places (KI-2026-11-16-039, -095, -100 to -105):** `qa-harness/atp-job-journey.js` takes an agent from sign-up to a downloaded Active Transportation Program application PDF in a California county, city or tribal area, in rehearsal mode on a local origin or proof mode on the hosted site, and assembles three runs into a record for the checker. It types the ten sections from an inputs file, marks checklist rows not applicable with their reasons, attaches nothing, and stops unless the count of required attachments outstanding is the same in the inputs, on screen, in the export's answer and on the PDF's DRAFT stamp. On November 16, 2026 it reached its end in Trinity County, Yreka and the Hoopa Valley Reservation on a local build (agent-run). Nothing is proven: no hosted run exists. The first rehearsal found one value in the job's definition that no run could meet (it asked for the crash source id `ccrs`; the product's id for California's crash file is `ccrs-ca`), and the definition now asks for the product's id, held to it by a test. In proof mode the journey stops when a required screen shows what the record checker refuses, checks Poppler before it opens a browser, and refuses to start beside a confirmation link file left from an earlier attempt. Two product fixes came with it. A city or Census designated place set as a study place is now saved with its state ("Yreka, CA"), as search shows it and as a county or tribal area already was; a label saved earlier is unchanged until the place is set again. The "Technical detail for whoever runs this deployment" line under a notice is no longer dimmed, which had put it below the contrast floor in light mode. The steps the first job's journey shares with this one moved to `qa-harness/journey-browser-lib.js` with no change in what they do. No migration, and nothing for an operator to do.
**The third proven job is defined and checked, and Appendix E says what a Census tribal area is not (KI-2026-11-16-090 to -099):** a California Active Transportation Program application in a county, a city and a tribal area now has a decision note, a definition entry and checker rules written to refuse a false record before any hosted run; a fresh-context review made 310 false records, its nine changes are made, and KI-2026-11-16-091, -096 and -099 list the kinds still accepted. The checker reads each exported PDF and requires the record's study place on the cover and in Appendix A, the 2027 template's ten section titles in order, the six appendix headings with their facts, California's crash file, and a DRAFT stamp with the count of required attachments outstanding. No hosted run, record or registry entry exists, so the job is not proven. For a planner, one thing changes: when the study place is a Census tribal area, Appendix E of an ATP application PDF now says that a Census tribal area is not a finding that the project is located within federally recognized Tribal Lands, and every application PDF keeps a section title whole on one page. Agent-run and local; no person reviewed it.
**An ATP application PDF states the facts OpenPlan holds, each on a line a text search finds (KI-2026-11-16-031, -032, -034 to -036, -038, -040, -074, -080 to -085):** the cover and Appendix A now name the linked project's study place as OpenPlan records it, for example "Study place: Trinity County, CA (county, GEOID 06105)", say "Study place not recorded in OpenPlan" when none is set, and say the study place does not state the project limits. In place of "Lead agency to be provided" the packet prints "Applicant not entered in OpenPlan": no record holds an applicant's name yet, and the workspace's name is never printed as the applicant. Appendix E lists the six disadvantaged community criteria of the CTC's 2027 ATP Guidelines, section 12.A, in the Guidelines' order, each "Not recorded in OpenPlan"; the AB 1550 row is gone, and for a project whose study place is a Census tribal area the Native American Tribal Lands row says so and nothing more. No row is a determination. Every appendix fact prints as one "Label: value" line that does not split across a page, the screening scores included; record ids and hashes print whole; empty cells print words; the crash appendix prints one requested year range and names the source's cutoff as the source's. The attachment checklist names each attached document by its title, with one line per attached item under the table. The cover no longer prints "Program: Not linked". These layout changes apply to SS4A applications too, and the PDF of an application seeded from the earlier ATP template changes with them (its sections and attachments do not). On screen, an opportunity tracked from a catalog card opens its template picker on that program, and the project page prints "Corridor Plan" where it printed `corridor_plan`. No migration. Agent-run and local: a county, a tribal area and an earlier-template application were exported on a local build and read back with Poppler.
**The first proven job's definition names its accessibility engine and the words of its limits (KI-2026-11-16-020):** a first-job record run on another axe version or a narrower set of rule tags, or whose limit says anything but its definition's words, is now refused, as the engagement job's already was. The record of November 14, 2026 is unchanged and still accepted. Nothing to do on upgrade.
**A tribal area that lies in one state reads that state's crash file (KI-2026-11-16-060 to -062):** crash retrieval and corridor analysis now read the Census Bureau's list of states for a picked or saved tribal area, so a reservation in one state reaches that state's crash file, as a county or city there does. When the Census list names several states, OpenPlan checks the study boundary itself and uses a state's file only if the boundary lies in that one state. Otherwise, or when the list or the boundary cannot be checked, it keeps the national fatal-crash file and the page says why. Where a state's file is read inside a tribal area, the Safety screen, the corridor narrative and the grant crash appendices add: "Crash reports on tribal land may be missing from the state's crash file, because a tribal agency may not share its crash reports with the state, and OpenPlan does not know whether any are shared for this tribal area." No migration and nothing to configure; a tribal-area project saved earlier picks this up on its next crash retrieval, and a corridor run for it can score differently than before because it now reads injury crashes. A state with no registered state crash file behaves as before.
**A new ATP application follows the Commission's 2027 application, and saved ones are unchanged (KI-2026-11-16-033, -070 to -074):** an application set up from the Active Transportation Program template now opens with ten sections in the order of the CTC's 2027 Small Infrastructure application: Part A1 to A4, Part A5 funding, Part A6 screening, then Part B questions 1 to 7, with Need and Safety as separate questions and sections for Scope and Plan Layout Consistency, Corps use and past performance. Its checklist holds 26 items: the 24 of the 2027 ATP Application Checklist and two the application's Part A5 asks for, each marked Required, Required if applicable or Optional. The checklist itself never says "Required"; that label is OpenPlan's reading of a line the checklist leaves unmarked. Section guidance states each question's maximum points from the Small scoring rubric, labeled as maximums; OpenPlan scores nothing and screens nothing. The template serves the Small application, and its first section names the questions Medium and Large applications add. ATP applications set up before this keep their seven sections and five attachments, still get the ATP scores panel and the six evidence appendices, and export the same document as before; nothing moves them to the new template, and a repeated set-up request for the ATP is refused for them rather than adding the 2027 checklist. The 2027 statewide call closed on June 22, 2026 (KI-2026-11-16-075), so a new application on this template is for learning the form and preparing for the next call. A new application's PDF is stamped DRAFT until each required item is attached and each "if applicable" item is attached or marked Not applicable. `us-ca.ts` is re-pinned in the readiness registry, so every saved v4 report packet reads "changed" once and asks to be regenerated. No migration.
**The ATP catalog entry states the 2027 guidelines, and five small ATP export and screen defects are fixed (KI-2026-11-16-030 to -040):** the Active Transportation Program summary, applicants, match, cycle note and cost-effectiveness guidance now state the CTC's 2027 ATP Guidelines (adopted March 19, 2026) instead of "flagship" and "Strong fit"; the promotional phrases in California's program text are gone (a test lists them). `us-ca.ts` is re-pinned in the readiness registry, so every saved v4 report packet reads "changed" once and asks to be regenerated; opportunities already tracked keep the summary they copied. In the ATP application PDF, appendix facts stay inside their cells and a run with no Census data no longer prints "0 tracts". The export button wraps at 390 px, and the Corridor Analysis tract theme select has a name.
**The first job's journey labels its campaign as a demonstration and closes it (KI-2026-11-16-010, -011):** `qa-harness/first-job-journey.js` now types a campaign title and invitation that say "Demonstration by an automated OpenPlan proof run", replaces the template's public text before the campaign goes live, stops unless an anonymous participant sees the invitation at 1440 and 390 px, and closes the campaign at the end whether it finished or stopped. Its inputs file needs `campaign.title` and `campaign.invitation`, and every comment must say it was entered by an automated proof run and represents no one. The run file records the mode, the harness checkout and the SHA-256 of the inputs and budget files, and both journeys write the public address to `public-address.txt` for one reading in a fresh session. First-job records dated from 2026-11-16 must carry each journey's mode, close and harness checkout; the record of November 14 is unchanged.
**A proven job record's place label must be the Census Bureau's name for its id (KI-2026-11-16-050):** the direction check now compares each recorded place with the Bureau's 2026 Gazetteer names, so a record cannot name one county, town or tribal area and carry another's Census id. The names are in `schemas/census_gazetteer_2026`.
**The proven job checker closes the small gaps reviews 59, 62 and 64 left (KI-2026-11-15-041, -043):** for every job, an executor must be an agent (a listed harness and a model id, never a person or "none") and a record must be dated no earlier than its last journey and no more than 14 days after it. For the engagement job, the accessibility engine and tags, the words of each limit and a ban on console errors on required screens now live in its definition and are checked; no public workbook value may hold a moderation note; a Windows line ending in a rejected text reads as a line ending; and a participant refusal names its journey. Both committed proven job records are still accepted. Nothing to do on upgrade.
**OpenPlan has its second proven job (KI-2026-11-15-042):** on November 15, 2026 an agent ran a public engagement campaign from staff sign-up through public comments, moderation, a staff review and a published response to the internal and public review files, on the hosted site, three times on one commit, in three places: Coos County, Oregon; Lander, Wyoming; and the Hopi Reservation, Arizona. The campaigns were labeled demonstrations and were closed when each run ended. The record, the twelve review files, the three run files and the inputs are in `docs/product/capability-evidence/`, and the direction check reads them again on every run. No person reviewed whether the artifacts are useful; the record's README lists what it does not show.
**The engagement job's checker refuses what review 59 found it accepted (KI-2026-11-15-020, -021):** `--assemble` refuses a run made on another origin, an unfinished run, a run that left its campaign open or names another commit, and a rehearsal run under the proof origin; the first job's assembler refuses the same for new runs. The record carries each journey's mode and close, and the checker requires proof mode and a closed campaign, ties the rejected text, the moderation reasons, the map points and the response, decision and staff review ids to the internal workbook, requires all six screens without sideways scroll at 390 px, and checks the health readbacks' status and order. Four new required limits say what stays on the journey's word. The journey names each participant refusal's journey, refuses a closed campaign whose public data still answers with its text, and deletes each confirmation link file once used.
**The engagement review PDF says what its numbers mean (KI-2026-11-15-040):** the cover and the Record identifiers page now say that entry numbers are positions in that copy, so the internal and public copies are matched by identifier, not by number. Survey answers are numbered in the order they print, and a status filter the file does not know is named instead of reading as every contribution.
**A demonstration campaign reads as one, and the review files say "Staff response" (KI-2026-11-15-010 to -012):** the engagement journey now replaces the safety study template's public description with its own invitation on the Setup tab before the campaign goes live, and stops and closes the campaign unless the portal at 1440 and 390 px and page 1 of both review PDFs show the invitation and not the template's sentence. The review PDF and workbook label the "We did" text "Staff response" instead of "Agency response". The closed-campaign notice, the portal error page and the not-found page now name tribal governments beside cities, counties and agencies, in English, Spanish and the 19 machine-translated languages.
**Safety action plans and SS4A packets read in planner words (KI-2026-11-14-304):** each high-injury row has a number its map mark carries and a location beside the road name, so tied rows can be told apart, and a mark that another mark would cover moves aside with a thin line back to its segment; stored codes print as words; every report time names its zone; a report with a saved safety action plan opens with the plan and puts OpenPlan's readiness, governance and evidence records in an appendix at the back; TIGER interstate names print as "I-80"; and the SS4A cover names the project and the workspace. Export again to get the new wording. No migration.
**The campaign review PDF reads in planner words (KI-2026-11-14-390):** times print in UTC to the minute, entries are known by number ("Answers contributions 1 and 3"), stored codes print as words and the cover says what the selection holds instead of printing filter JSON. Record ids and hashes move to a closing "Record identifiers" appendix that matches the PDF to its workbook and snapshot. The workbook and the ZIP's data files are unchanged. Review files saved earlier keep their old wording.
**The engagement job's checker reads the review files again itself (KI-2026-11-14-370, -371):** a record of the engagement job now carries the public review PDF and workbook and each rejected test comment's text. The checker compares the workbook's Summary counts with its own cells, the PDF and the journey, checks that the public copy states the same approved and answered counts and holds approved comments only, and searches every review file for the rejected comment: found in a public file, or missing from an internal one, the record is refused. The participant and second-account checks now ask for the campaign export and the rejected comment's history, two staff reads that exist, in place of a staff item list the app never served.
**The engagement job has a journey script (KI-2026-11-14-313):** `qa-harness/engagement-job-journey.js` runs a labeled demonstration campaign from sign-up to a published response and the review files, stops when any review file or the public response page disagrees on a count or a public surface holds the rejected comment, and closes the campaign at the end even when it stops early. Rehearsal only so far; no hosted record exists.
**The campaign review PDF names the study area the campaign's map used (KI-2026-11-14-323):** a campaign with no area of its own printed "Study area: Not supplied." although its map opened on the project's place. The PDF now names the project's place, or the workspace's home area, as recorded with the campaign's saved settings, and says the campaign has no area of its own. A project place set after the campaign was last saved is still not shown. No migration.
**The campaign review PDF states its counts as sentences (KI-2026-11-14-324):** the counts table is replaced by lines such as "Approved 3 contributions.", "Withheld 1 contribution." and "Answered 2 contributions with a published staff response.", with how many staff responses are published. A public copy says it leaves out withheld, pending and flagged contributions instead of printing a zero for them, and a copy filtered to one review state says the same of the others. The state words are the ones the review file picker uses: Approved, Withheld, Pending, Flagged for review. The review workbook's Summary sheet holds the same counts in labeled cells after its earlier rows, and the Contributions sheet gains a Review state column in the same words; the status column keeps its stored value. The ZIP manifest carries the same counts, and the public page's Comments count now includes approved replies, as the review files do (KI-2026-11-14-360): all four take their numbers from one function. Saved files do not change; a new export carries the sentences and cells. No migration.
**A staff theme in the campaign review PDF says how many comments it holds (KI-2026-11-14-321):** each staff group now prints its contribution count and a note that a count of comments is records, not people, and does not measure public opinion.
**A keyboard resident keeps their place between portal steps (KI-2026-11-14-320):** after Next, Back or a numbered step, focus moves to the new step's heading. Before, focus stayed on the button, and the step that turns Next into Send dropped focus to the page.
**Readiness lines catch up with the first proven job, and the SS4A summary states the NOFO (KI-2026-11-14-380 to -382):** the Nevada and California readiness rows that print in every safety action plan now cite the first proven job record and say only what it shows; none changed status, and "no Nevada journey is retained as evidence" is gone. A tribal area's "Not assessed here" now says why: OpenPlan records no state for a tribal area and assesses readiness only for states, DC and territories. The SS4A program summary states who may apply, the two grant types and the 80 percent federal share from the FY 2026 NOFO instead of "very accessible to small and rural agencies", and seven other federal summaries lost similar phrases. Opportunities tracked earlier keep the summary they copied. Both registries were re-pinned, so each saved report packet's jurisdiction check reads "changed" once and asks to be regenerated; only wording and citations changed. No migration.
**Every record page answers 404 for a record you cannot see (KI-2026-11-14-280):** plans, programs, projects, RTP cycles, benefit-cost analyses, county runs, contracts, land use plans and the public engagement portal now return HTTP 404 with the not-found screen for a record that does not exist, a malformed link or another workspace's record, instead of HTTP 200. A closed engagement campaign still shows that its comment period has ended, and a read that fails still says the record could not be read. A record in another workspace you belong to still opens without switching, except an RTP cycle, which needs its workspace to be current (KI-2026-11-14-330).
**OpenPlan has its first proven job (KI-2026-11-14-303):** on November 14, 2026 an agent took a safety action plan and an SS4A application from sign-up to two exported PDFs on the hosted site, three times on one commit, in three places: a rural county in California (Sierra County), a rural county in Nevada (Lincoln County) and a tribal area (the Pyramid Lake Paiute Reservation). The record and the six PDFs are in `docs/product/capability-evidence/`, and the direction check reads them again on every run. It shows that the job can be finished on the hosted site in those three places. It does not show that a planner finds the documents useful: no person reviewed them, the section text is a labeled demonstration that speaks for no county or tribe, and the benefit-cost ratio in it is not a finding about any project.
**The SS4A packet says what its countermeasure table is before the table (KI-2026-11-14-302):** Appendix C now opens with the sentence that the countermeasures are proposed by staff for review and are not an engineering finding. It used to follow the table, which can run for two pages. No migration.
**The proven job checker refuses more of what a record leaves out (KI-2026-11-14-303):** the direction check now refuses a first-job record whose cross-workspace checks do not cover every journey, whose journeys skip any of the nine required screens, store no crash, rank no segment, save no countermeasure or hold no approved comment or staff review, whose text items do not name their own headings as lines on their pages, whose map page lacks the words printed with the map, or whose matched source check names no crash-source address or says too little. It also renders each map page with Poppler's pdftoppm and refuses a page with fewer than 40 highlight-red pixels, the journey's own test; run it with Poppler's pdftoppm first on PATH. The first proven job's record still passes. Still not checked: the first record's PNG hash (records from now on carry a pixel hash the checker recomputes) and whether a place label matches its Census id. No migration.
**The proven job checker holds a second job (KI-2026-11-14-310 to -313):** the direction check can now accept a record of `engagement-campaign-review-and-response-in-three-places`, a public comment campaign with a review report and a published response in a county, a city or town and a tribal area. The first job's own rules (saved benefit-cost analysis, Nevada crash source, crash source check) moved into its definition entry; its verdicts are unchanged. No second-job record can pass yet: the review PDF's counts do not read back as phrases and no journey script exists.
**PDFs from the hosted site now come from the browser engine (KI-2026-11-14-301):** until now every PDF the hosted site made was a plain text version with no map, no table rules and no layout, because the bundled browser could not start on the hosted site's Node.js 24 runtime and the failure was silent. The bundle is updated to the release that supports that runtime, and a failed browser start is now written to the log with its reason. Reports and applications exported on the hosted site before this change can be exported again to get the full version. Self-hosted installations with Chrome installed were not affected. No migration.
**The hosted database is up to date with the code again (KI-2026-11-14-300):** on November 14, 2026 seven waiting migrations were installed on the hosted site in one transaction, after a fresh backup was restored and compared and the same change was rehearsed on that copy. The tables involved were locked for about three quarters of a second. Planners now get what those migrations carry: a benefit-cost analysis can be saved for a tribal area or a town, crash records can be stored for Oregon, Iowa, Ohio and the District of Columbia, large crash pulls no longer time out, application exports record a hash of the file, only an owner or an administrator can write client invoices, and a project can be linked only to an RTP cycle in its own workspace. Saved report packets ask to be regenerated once more.
**November migration window, seven files (history 448 to 455):** install `20261102100000` through `20261102140000` in one transaction before deploying this code; the inputs for the hosted install kit, with each file's locks and rollback, are in `docs/ops/hosted-install-windows/20261114-seven-migrations/`. The Oregon, Iowa, Ohio and DC crash adapters and the crash source registry now say their state's crashes are stored, so their pinned hashes and the readiness registry hash changed after the November 14 re-pin: saved report packets say their registry inputs changed and ask to be regenerated once more. An award handoff preview left open during the install is refused once at apply ("Sources, outcomes or terms pointers changed; review again") because the two new export columns change the grant's application fingerprint; previewing again fixes it, and stored handoffs do not change.
**The hosted site has a usable offsite backup again (KI-2026-11-14-160, -161, -118):** on November 14, 2026 the daily capture was moved to a new encryption key (fingerprint `6B42C7901DBC77AA85673DCCD6E12358C7B6C53A`), and capture `20261114T072635Z` was decrypted and restored into an empty database with no network, where every table's row count, the migration history and every Storage object matched the live site. Captures made before that time were encrypted to a key whose private half was lost with a wiped workstation; they cannot be read and age out within 30 days. The private key exists only on the operator's workstation, on two disks, so losing that machine loses the backups again; the operations page says so. The same day a deployment-wide AI key that should never have been set on the hosted project was removed from its Production and Preview settings; the app had not been using it. No migration.
**A report from another workspace answers 404 (KI-2026-11-14-060):** opening a report page for a report that does not exist, or one in a workspace the reader does not belong to, now returns HTTP 404 with the not-found screen instead of the same screen under HTTP 200. The report page reads the report once per request, as before.
**Place search finds a place by the name the search shows (KI-2026-11-14-230):** search now matches the start of the full Census name as well as the base name, so "Pyramid Lake Paiute Reservation, NV", "Navajo Nation Reservation, AZ-NM-UT", "Washington township, Shelby County, OH" and "Columbus, GA-AL Metro Area" each find their place, and names with accents, slashes or parentheses work. A match on the base name still ranks first.
**The first-job journey and the proven job checker read PDFs and cross-workspace answers the same way (KI-2026-11-14-060, -061, -190):** both read PDF text only with Poppler's `pdftotext` and refuse another one, such as the xpdf copy Git Bash finds first, with a message that says how to fix PATH. The journey finds each PDF item with the checker's own matcher and records the heading it searched. Each cross-workspace check now says whether it asked for a page or for data: data must answer 403 or 404, and a page may answer 200 only when the journey read the not-found screen on it and none of the first account's names; a record with such a page states that limit. The journey types each SS4A section's final text from an inputs file on screen instead of finalizing the seed unedited, and a proof run refuses the labeled rehearsal inputs.
**The hosted site has a usable offsite backup again (KI-2026-11-14-160, -161, -118):** on November 14, 2026 the daily capture was moved to a new encryption key (fingerprint `6B42C7901DBC77AA85673DCCD6E12358C7B6C53A`), and capture `20261114T072635Z` was decrypted and restored into an empty database with no network, where every table's row count, the migration history and every Storage object matched the live site. Captures made before that time were encrypted to a key whose private half was lost with a wiped workstation; they cannot be read and age out within 30 days. The private key exists only on the operator's workstation, on two disks, so losing that machine loses the backups again; the operations page says so. The same day a deployment-wide AI key that should never have been set on the hosted project was removed from its Production and Preview settings; the app had not been using it. No migration.
**Safety says when a save replaces a plan the list no longer shows (KI-2026-11-14-210):** the high-injury network save button counts only listed rows. When the report's saved plan treats places the current list does not show, such as half-mile squares saved before the place ranked road segments, one line says how many and that saving replaces it, and replacing it with an empty plan asks first.
**SS4A applications say when a newer Safety report exists (KI-2026-11-14-211):** the "Seed from Safety plan" panel names the date of the report the application was seeded from and the date of a newer generated Safety report for the project, and points to the picker to re-seed. It never re-seeds on its own, and a failed check says so.
**Safety wording and export layout (KI-2026-11-14-212):** the high-injury network coverage sentence agrees in number ("1 is not on this list"). In the report PDF, an item FHWA removed shows its list status as a small grey line under its name instead of large bold type, and Internet Archive URLs wrap inside the card in the report and the SS4A application. Safety snapshots saved earlier keep their wording.
**SS4A seed text prints plain dates, and the SS4A PDF ends on its last page (KI-2026-11-14-116):** a new Safety seed writes its acquisition and artifact dates as "Nov 14, 2026, 05:52 UTC" instead of ISO stamps; sections seeded earlier keep the stamps they were written with. The SS4A and ATP crash appendices no longer print the stored severity code (such as `kabco_full`) beside the plain severity coverage sentence. The SS4A PDF no longer adds a blank last page. The seed report picker dates each report in UTC, as the appendix does. A new benefit-cost analysis on a tribal area or town says "This analysis has no place." instead of calling itself legacy. The Safety "Save to report" select stays inside its panel on a phone.
**The SS4A application export prints no email address and says when it is a draft (KI-2026-11-14-200 to -202):** the provenance table names each section's finalizer by workspace role instead of email address. A packet whose final sections still hold `[VERIFY]` markers or unfilled Safety seed placeholders is stamped DRAFT with the count, and the application workspace shows each section's count and the stamp before export. The "Safety study" campaign template's survey asks about "this area" instead of "this corridor".
**Fatal-only places rank named roads (KI-2026-11-14-050 to -052):** when a project has no stored road lines, Safety now reads named U.S. Census TIGER/Line roads near every ranked crash and stores them, so a FARS county or tribal area ranks road segments instead of half-mile squares named by coordinates. A failed road read keeps the squares, which now name the nearest known road or say the name is unavailable. An all-tied list says so in one line on Safety, in the report and in SS4A Appendix A. The save button counts squares as squares, and the map marks each ranked segment at county zoom and lists the network in its legend. A plan saved against grid squares shows as unresolved on the benefit-cost Evidence tab once road lines are stored; save it again from Safety. No migration.
**Roadway-departure countermeasures for rural places (KI-2026-11-14-070, -071):** the Safety countermeasure list now carries all six items FHWA groups under Roadway Departure (adding longitudinal rumble strips and stripes, median barriers, roadside design improvements at curves, SafetyEdge℠ and wider edge lines) and Pavement Friction Management, read from FHWA's pages on November 13, 2026. No crash modification factor is filled in. FHWA's current list no longer shows road diets, bicycle lanes, appropriate speed limits or speed safety cameras; those entries stay for saved plans and are marked for checking.
**Four countermeasures say they are no longer on FHWA's list (KI-2026-11-14-071):** FHWA removed road diets (roadway reconfiguration), bicycle lanes, appropriate speed limits for all road users and speed safety cameras from its Proven Safety Countermeasures list between June 30 and July 10, 2026. OpenPlan keeps all four so saved plans keep them, and now prints "Not on FHWA's Proven Safety Countermeasures list since July 2026." beside each on Safety, in the report, in SS4A Appendix C and the seeded application text, and on the benefit-cost Evidence tab. Each links an Internet Archive copy of its former FHWA page instead of a dead link. Reports and SS4A seeds made before this release keep their old text until the report is generated again. No migration.
**Countermeasure notes name CMF Clearinghouse entries (KI-2026-11-14-290):** each of the 20 countermeasures now names one to three CMF Clearinghouse entries read on November 14, 2026, with the factor, star rating, crashes and roads each covers and what it does not cover, instead of a `[VERIFY]` marker. The safety action plan report, SS4A Appendix C and seed text and the benefit-cost Evidence tab print the new notes, and the Safety page's countermeasure list links each entry in place of the marker. No factor is applied by itself; the planner chooses. A report or Safety snapshot generated earlier keeps its old notes and is not marked stale: generate the report again to print the new ones. No migration.
**Report narrative facts print times in UTC on every host (KI-2026-11-02-055):** the times inside the facts an AI report narrative cites (project last updated, funding records current through, analysis run created) are now always formatted in UTC. The hosted site already runs in UTC, so its text and stored fact hashes do not change and no accepted narrative there is flagged. On a self-hosted copy whose server ran in another time zone, this is a one-time change: accepted narratives that cite one of these times show "Underlying data changed since acceptance". Nothing in the data changed and no action is needed. The notice stays on that narrative until the section is drafted again and the new draft accepted. Times shown on screens are unchanged. No migration.
**Report and SS4A PDFs read back as words on Linux (KI-2026-11-14-117, KI-2026-11-14-101):** labels in the safety action plan report and the grant application PDF use lighter letter spacing, so a search or a screen reader finds "Comments approved" instead of single letters; table rows no longer split across pages, so a long source URL prints whole on one page; and report tables are top-aligned with padded cells. Only styling changed, not wording. The proven job checker and the export test find PDF text with one shared matcher, and CI installs Poppler again so the PDF checks run there.
**Saved report packets show "changed" once after this release (KI-2026-11-14-015, KI-2026-11-14-023):** the CCRS and FARS attributions printed in exports and the federal grant catalog text (SS4A, BUILD, INFRA, PROTECT and transit programs) no longer use em dashes. Those three source files are pinned by hash in the jurisdiction readiness registry, and that hash is part of the readiness fingerprint stored with every saved v4 report packet, so each saved packet's jurisdiction check reads "changed" once and asks to be regenerated. Only wording changed: no stored crash record, count, source year or grant rule changed. Regenerating a packet records the new fingerprint, and it then reads current. The kept FARS annual files in this release already changed the FARS adapter's pin, so these wording fixes ride on that one regeneration rather than adding another.
**Benefit-cost analysis opens the saved version, and Safety finds the saved plan (KI-2026-11-14-112 to -114):** in a new browser tab the benefit-cost workbench opens the project's latest saved version and names it by date, instead of a blank analysis that could replace it in the report and the SS4A appendix. A draft in the tab still opens first and says so. Saving a blank analysis over saved work now takes an explicit "Start a blank analysis". On Safety, "Save to report" opens the report that holds this crash pull's plan and points to it from any other report. A refused comment approval no longer leaves the status reading "Approved", the SS4A seed picker prints plain dates, and SS4A appendix tables no longer split words. No migration.
**Hosted capture and install kit (KI-2026-11-14-160):** the procedure and
tools for proving an offsite capture and installing hosted migrations now live
in `scripts/ops/hosted-install/`, replacing the private kit lost with the
wiped workstation. Capture checks run in the backup worker's own image; a
restore passes only on exact counts, key hashes, Storage reconciliation and
access probes; migrations install in one transaction after a rollback-only
dry run, with timeouts and no retry. Hosted operations no longer use
`supabase migration up --linked`. No migration.
**The install kit holds no lock across a network round trip (KI-2026-11-14-240):** `scripts/ops/hosted-install/run_sql.py` now sends each transaction as one message instead of one statement per round trip. A new `rtt` step measures the round trip before the hosted dry run; the dry run and install print a lock-time estimate and refuse to start above 2 seconds; and the dry run's too-slow check reads the lock time measured on the server. In the local seven-file rehearsal at a 25 ms round trip, the dry run's lock time fell from 4.6 s to 0.26 s. No migration.
**The install kit reads a lost connection as unknown and pins the session pooler (KI-2026-11-14-260):** after a hosted install, `install-failed` now means only a database error on a live connection; a lost connection, a killed psql or a missing result reads `install-unknown`, because the server can commit the one-message install after the client is gone, and step 19 says to read `catalog` after anything but `installed`. The dry run and install wait at most 1 s for any lock (was 3 s); every statement check also refuses a transaction that reached the server in more than one message; `PGPORT` must be 5432; and the lexer keeps characters above U+FFFF inside an identifier, as PostgreSQL does. No migration.
**Human feedback never gates OpenPlan, permanently:** on November 13, 2026 Nathaniel
made the October 17 acceptance policy permanent; direction reviews do not reopen it.
Agent-run planner, operator and public-participant checks are the acceptance evidence
for milestones, merges, releases and v1, and each record names the executor. The
milestones, roadmap, contract, capability matrix, requirements ledger, handoff and
release policy no longer require real planners, practitioner review, human observation
or comparative human trials; each such line now names the agent-run task, and a
screen-reader check is an agent-driven NVDA or VoiceOver run. Agency adoption,
spending and publication decisions, exact-payload approvals, legal determinations and
staff moderation stay with people. Under his second November 13 direction, agents make
product, engineering, scientific and sequencing decisions themselves with a recorded
reason and a fresh-context review, and do not ask him for decisions or check-ins; the
fixed limits (no paid services or spending, no shared hosted AI keys, no printed or
committed credentials, a fresh capture before any hosted migration) are written into
`AGENTS.md`. A new test (`human-feedback-never-gates.test.ts`) fails if a gate or a
request for his decision returns to the active guidance. No statuses change; no
migration.

**Small text is easier to read (KI-2026-11-14-110, KI-2026-11-14-111):** secondary text is slightly darker in the Cartographic, Slate, Harbor, Meadow and Plum light palettes, so labels on tinted and secondary surfaces meet the 4.5:1 contrast standard. Inactive tab labels, the "Return to project" link, the public portal's "map cannot be shown" notice and several chips whose text matched their background are now readable. Dark mode, Signal, the accent colours and the status colours are unchanged. No migration.
**Safety to report, and single-comment review (KI-2026-11-14-020 to -022):** approving or rejecting one comment now asks for a "Review reason", the name the refusal message uses. A new report saves the crash data chosen in the new-report dialog, so it no longer needs a second save. From Safety, a project with no report gets "Create safety action plan report", which makes the report with this crash pull chosen and stays on Safety. Smaller wording fixes on Safety, the project page, the dashboard, a campaign template and the SS4A seed preview. No migration.
**Benefit-cost analysis offers Safety crashes (KI-2026-11-14-030, -032):** the Evidence tab lists each saved safety plan and the recorded fatal and serious-injury crashes on its treated segments by year, with source and coverage. A planner adds a safety stream with a crash modification factor and its CMF Clearinghouse ID; nothing is added without that step. The Safety page and grant application card link to the analysis, and the Project place panel shows plain dates. No migration.
**Safety action plan report and SS4A application carry engagement, the benefit-cost analysis and the network map (KI-2026-11-14-010 to -016):** the report's safety action plan section now prints the project's engagement summary and saved benefit-cost analysis, marks engagement partly covered when comments or a staff review are approved, and draws the ranked high-injury network. The SS4A engagement appendix states a finding from an approved staff review when no AI synthesis is saved, so a workspace with no AI key can cite community input. The countermeasure table stays on the page, the network map draws the study area without a stray line, and file update dates print as dates. No migration.
**Development dependency advisories cleared (November 13):** `hono` moves to 4.13.16 and `@hono/node-server` to 2.1.6 through lockfile overrides, for seven advisories published against earlier versions. Both come in only through the development tool `shadcn`; nothing served to planners uses them. The dependency audit in the QA gate passes again. No migration.
**Proven job records (KI-2026-11-14-100 to -102):** the capability registry is now schema version 3 and has an empty `provenJobs` list. The direction check refuses a listed job unless its record (`docs/product/capability-evidence/README.md`) shows three hosted journeys in a California county, a Nevada county and a tribal area on one commit, with committed PDFs whose hashes match, all required items, no DRAFT stamp, stored Nevada FARS crashes, zero serious or critical accessibility violations at 1440 and 390 pixels, and no email address or secret in the record or its PDFs. No job is proven and no cell status changed. No migration.
**FARS crash acquisitions keep a checked copy of NHTSA's annual files (KI-2026-11-14-040):** a Safety acquisition outside California downloaded three 33 to 35 MB national files every time, which could pass the hosted 60-second limit. OpenPlan now reads the years at once, refuses a short or wrong-year file, and keeps a reduced, hash-checked copy in private Storage (`network-packages` bucket, under `public-sources/fars/`), so a later acquisition takes about 2 seconds. The first acquisition of each year still downloads it, and a kept copy is read again when NHTSA replaces the file. Each file's URL, SHA-256 and read date are recorded on the acquisition. Because the FARS source file's pinned hash changed, saved report packets say their registry inputs changed and ask to be regenerated. No migration.
**First-job journey script (KI-2026-11-14-060 to -064):** `qa-harness/first-job-journey.js` drives the first proven job on screen in one place, from sign-up to both PDFs and a second-account check, and writes one journey file in the proven job record shape. `--mode rehearsal` runs only on a local origin; `--mode proof` runs only on the hosted proof origin and needs sourced inputs, a budget document and the expected commit. The confirmation link is read from a file and only its token hash is kept. Each key screen is checked at 1440 and 390 px in light and dark with axe-core 4.11.1, loaded from `openplan/node_modules` (not yet a declared dependency). App code is unchanged. No migration.
**Save in a guided form always acts on what the form shows (KI-2026-11-02-054):**
a Save click that landed just after the form updated from the server could run
with the form's previous state. In the invoice form, that could save after the
award terms changed and the review box was cleared, without a new review. Save
now uses the current state. No migration.
**County run files that this copy cannot reach (KI-2026-11-02-048):** opening or saving observed counts and bringing in validation results now say plainly that this copy of OpenPlan cannot reach the run's files, and change nothing about the run, instead of "file was not found" or an unexplained error. A copy with no county worker says so beside those steps. County validation still needs a county worker that shares files with the app. No migration.
**No em dashes in planner and public text:** screens, API messages, exports, report text, work-plan and stage-gate templates and the public portal now end the sentence or use a comma, colon or parentheses instead. A table cell with no value still shows a lone dash. Text that saved work is checked against (report narrative facts, grant cover caveats and the byte-pinned grant program and crash source files) keeps its wording, so nothing saved shows as changed. Nothing to do on upgrade; no migration.

**A malformed record ID is not found:** a URL such as `/projects/new`, whose ID
is not a UUID, now shows the not-found page instead of "could not be read" with
the database's `invalid input syntax for type uuid` message. 22 record pages and
the API routes that reached the database with such an ID now refuse it before
querying (each route family keeps its own 400 or 404). Valid IDs behave as
before, and a read that really fails still says so. No migration.
**Public plan pages publish only their own workspace's projects (KI-2026-11-02-053):**
the plan document page now reads project links only from the plan's own workspace,
and both public plan pages drop a link whose project belongs to another workspace
from the project lists, the financial summary and the map. No migration.
**Safety page: ranking retry, project warning and labeled totals (KI-2026-09-05-027, KI-2026-08-31-015, KI-2026-08-31-014):** when the crash-location ranking fails while the totals load, "Try the ranking again" asks for the ranking alone (`/api/safety/crashes?part=ksi_concentrations`) for the same acquisition, and the failure sentence stays until a ranking arrives. Retrieving with no project chosen now says first that the crashes cannot go into a report, and New report offers the chosen project's crash acquisitions as evidence. The fatal-or-serious headline and the high-injury network total each name their area and filters, with one line reconciling them. Nothing to do on upgrade; no migration.
**Safety starts beside the navigation rail (KI-2026-11-02-024):** on a desktop the
Safety page no longer runs under the 60px rail, so the active-project banner and
the map's left edge are fully visible.

**RTP project links stay inside one workspace (KI-2026-11-02-053):** both public
plan pages now publish only links, and linked projects, from the plan's own workspace.
Migration `20261102140000_project_rtp_cycle_link_workspace_scope.sql` refuses a link
whose project, cycle, horizon band or evidence run is in another workspace; the page
change does not depend on it.

**"Can OpenPlan do this here?" answers for every state, DC and territory:**
the jurisdiction support panel now has an entry for all 50 states, DC,
American Samoa, Guam, the Northern Mariana Islands, Puerto Rico and the U.S.
Virgin Islands, reviewed November 2, 2026 (registry 2026-11-02.3, review by
December 2). Each job shows what the code does there: the crash sources the
safety registry serves (FARS fatal-only in most states; Iowa, Ohio and DC
state layers read live and not stored; no source in the four territories
without FARS), the state grant bundle where one exists (Washington, Colorado,
Texas and Ohio added), no configured land-use bundle outside California, and no
model validation outside California. Project handoff reads "Not assessed here"
in the 53 newly listed places, because no journey there is retained as
evidence. California's land-use entry now says specific plans use their own
checklist, which has been true since October 7. The direction check fails if
any of the 56 entries is missing.

**One serious-injury statement for the same crashes (KI-2026-11-02-046):** the
Safety page, the corridor analysis, report caveats, the SS4A appendices, the RTP
safety line and the high-injury network now take serious-injury availability
from one function of the source's declared severity and whether its serious-injury
join ran. A California corridor run now joins the CCRS injured-person table like
a Safety acquisition does, so it reports the same serious-injury count instead
of saying serious injury is not separable; the injury total and the safety score
do not change. When the join cannot run, every surface says the injured-person
records were not joined, not that CCRS cannot separate serious injury. The join
now counts as not run when data.ca.gov does not answer or a requested year has
no injured-person table; before, an outage during an acquisition recorded zero
serious injuries as a finding. Nothing to do on upgrade; no migration.

**County search without a Census key:** county search and county boundaries
now come from the Census TIGERweb Counties layer, the same keyless service
cities, CDPs, towns, tribal areas and metro areas already used. An install
without `CENSUS_API_KEY` can search and pick counties and county equivalents:
Louisiana parishes, Alaska boroughs and census areas, Virginia independent
cities, Puerto Rico municipios, DC, Connecticut planning regions and the Island
Areas. Same-named counties are ordered by 2020 Census population, also from
TIGERweb; a Connecticut planning region has no 2020 count and ranks after
counties that have one. A picked county's saved label now keeps its full name
("Falls Church city, VA", not "Falls Church, VA"). The place search no longer
looks up the workspace's Integration keys, since nothing it reads needs one.
Census tract demographics, ACS corridor demographics and model zone attributes
still need a Census key.

**Every map draws without a Mapbox key (KI-2026-10-12-026):** with
`NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL` set and no Mapbox key, MapLibre now also
draws the Aerial index map, the aerial mission map, the mission area editor,
the flight plan editor, the traffic volume and model agreement maps, the
participation heat map and the extent preview in GIS layer import. A Mapbox key
still selects Mapbox and its styles. Without a key the mission map has no
satellite background and says so, and the Aerial index map uses your one style
in light and dark mode. Rebuild after setting the variable.

**Project packets trace comments to decisions (KI-2026-11-02-010):** a
packet's engagement section now lists each published staff response for the
linked campaign, the contributions it answers, its staff review theme and the
project decision it is linked to, with the link record ID and saved actions.
Its contribution, response and decision-link counts match the internal
engagement review files. A response or decision-link read that fails prints as
unknown with its cause. Withheld comments, names, review notes and
demographics stay out of the packet. Regenerate a packet to pick this up. No
migration.

**Engagement case fixes (KI-2026-11-02-011 to -016):** a rejected comment with
no category no longer holds a campaign's handoff readiness or tells staff to
categorize it, and new handoff packets no longer call reporting incomplete
because of it. On the public page, sending a comment moves focus to the
confirmation so screen readers announce it, the view buttons report which view
is open, and a comment repeats its original topic only when the topic has since
changed. Engagement review PDFs name each response's sources by register number
and title and say whether the response is published. Six build notes were
removed from staff pages. No migration.

**One IPv6 network is one connection for public limits (M9a):** every
per-connection limit on public input (comments, supports, photos, survey
responses and saved drafts, update sign-ups) now counts an IPv6 address by its
/64 network, so a phone or script that picks a new address inside its /64 no
longer gets fresh limits. IPv4 is counted exactly as before, and an IPv4-mapped
IPv6 address counts as its IPv4 address. Counts already stored against single
IPv6 addresses no longer match, so IPv6 connections start their limits again
once, on deploy. The sign-up email cap is a Supabase Auth setting, not app
code; [self hosting](openplan/docs/SELF_HOSTING.md#limits-on-public-signup-and-public-input)
describes it. No migration.

**Link a project to a tracked grant (KI-2026-11-02-043):** a funding opportunity
tracked from the Grants catalog without a project can now be linked from its
card on the Grants page, and the ATP panel's "Link a project" goes there. The
project must be in the opportunity's workspace, and viewers cannot change it.
Once an application section is final, a draft, export, Safety seed, map package
or award exists, the link no longer changes; track a new opportunity for the
other project. The database does not yet enforce these rules on its own.

**ATP application PDF carries its evidence (KI-2026-11-02-044, 045, 047):** an
application set up from the ATP template now exports with evidence appendices
drawn from the linked project's saved records: the ATP screening packet
(program facts marked `[VERIFY]` with the CTC's ATP page, and OpenPlan screening
scores or "Not recorded"), the latest crash acquisition, the planning-level
estimate, engagement, disadvantaged-community and equity inputs, and the
benefit-cost summary. A record the project lacks is listed as missing. The
export panel offers the same choice of appendices it offers for SS4A. Every
application PDF now names the person who finalized each section by their
workspace email, or says the person is not on record, instead of printing a
user id; lists only the standing caveats for evidence it includes; and prints
times in the workspace time zone. No migration.

**ATP report states what it knows (KI-2026-11-02-040 to 042):** the ATP report
downloaded from an ATP application now cites SB 535 to Health and Safety Code
§39711, calls its numbers OpenPlan screening scores rather than CTC scoring
areas, makes no disadvantaged-community eligibility claim, marks each
cycle-dependent program fact `[VERIFY]` with the CTC's ATP page, and names no
internal files. It prints the project's recorded summary and planning-level
estimate instead of "to be provided", and names the crash source, years and
retrieval date behind the safety score. The ATP panel no longer runs past its
border on a phone.

**My Work lists stale evidence:** the "Waiting on a person" section now lists
report packets the Reports page would ask you to refresh, and packets a newer
model run flagged, each linked to the report's change review. It also lists SS4A
applications whose seeded Safety evidence changed after the seed (new crash
records, a changed project place, or a different linked project), linked to the
application, and seeds that cannot be checked, such as seeds made before
November 2. Seeding again keeps final sections, so an application stays listed
while any final section still comes from an earlier seed whose evidence changed,
and the item names those sections. Archived reports and awarded or archived
applications are left out. A failed read is named on the page instead of shown
as an empty list. No migration is needed.

**My Work shows stopped jobs and one closed-award rule (KI-2026-10-12-015):**
the "Waiting on a person" section now lists model runs that were interrupted
or stopped reporting for more than 45 minutes, failed county runs, and aerial
processing jobs whose latest attempt failed or went silent past the mission
page's reporting window. Each item links to the page where the job is re-run.
A funding award recorded closed before its obligation date no longer appears
in My Work or the daily digest. A closed award recorded closed on or after
that date, or with no closure date, stays listed for review and is marked past
due once the date passes. No migration is needed.

**Crashes counted inside the place boundary (KI-2026-11-02-021):** a Safety
acquisition now keeps only crashes whose point lies inside the study area's
polygon (the project's stored place, a picked place, or a drawn area), not every
crash in the rectangle around it. In Alturas, California, that removes 9 of the
11 CCRS crashes from 2022 to 2025, including the only injury crash. The number
left out is recorded with the acquisition and shown beside the counts on the
Safety page, in the report and in the SS4A appendices. Acquisitions stored
before this change, and areas with only a rectangle, are labeled "Bounding
rectangle, not the place boundary"; retrieve crashes again to count by the
boundary. When retrieval stops at its record cap, the counts are the retrieved
crashes inside the boundary, labeled a lower bound, and the source's total for
the rectangle is shown beside them. The corridor scorecard also counts inside
the corridor polygon and divides crash density by the polygon's area. No
migration.

**Large crash acquisitions store again (KI-2026-11-02-020):** an acquisition
above about 100 crashes failed with "Failed to persist crashes: canceling
statement due to statement timeout". Each stored crash or person row updated its
acquisition and its project, so one 500-row write updated the project about
1,000 times. Migration `20261102130000_safety_crash_statement_revision.sql`
keeps the per-row locks and refusals and moves those updates to one per
acquisition and one per project for each write. Locally, 500 crashes on a
project with a 1.4 MB study polygon now store in about 0.15 s; before, 50 took
5 s. The acquisition's `evidence_revision` now advances once per write instead
of once per row; it is compared only for equality. Apply the migration before or
after deploying this code; the code does not depend on it.

**First proven cell journey fixes (KI-2026-11-02-020 to 025):** a place with no
fatal or serious-injury crash in the window can now save its safety action plan
from the high-injury network ("Save plan with no ranked segments"), so the
report gets its action plan section and the SS4A application can be seeded from
it. The action plan section no longer claims attached countermeasures when there
are none. Tracking a catalog program from Grants opened for a project links the
new opportunity to that project. Crash filter chips no longer print "(0)" beside
a severity that is switched off or a facet the source does not record. The
project page names the workspace's home geography when the project has no study
area. Workspace health now reports `NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL` as a partial map configuration (every map draws, without satellite view or place search on public maps) and offers it when neither is set. No migration (the crash
store fix in this list has its own).

**SS4A seed after logging the opportunity (KI-2026-11-02-022):** logging or
exporting the SS4A funding opportunity no longer makes the Safety report look
stale to "Seed from Safety plan". New Safety reports record the crash
acquisition's evidence revision and the project's place when they are
generated, and the seed compares those instead of the project's last-updated
time. A new crash, party or acquisition write, or a change to the project's
place, still refuses the seed until the report is regenerated. Safety reports
generated before this change keep the old check: regenerate one once to use the
new one. The benefit-cost analysis place review now asks again only when the project's place itself changed. No migration.

**Client invoice writes (KI-2026-10-12-007):** apply
`20261102120000_client_invoice_owner_admin_writes.sql` before or with this
code. The database now holds the invoice route's rule for every client,
including the Data API: only a workspace owner or admin can create, edit, void
or delete a client invoice or change its lines. Members and viewers can still
read invoices. No existing invoice or line is changed, including drafts a
member created earlier. Contract exports (the management snapshot tables and
the closeout accounting handoff) no longer list the billing source of a voided
draft invoice, so work billed again on a later invoice appears once. The source
row stays in the database as history, and a closeout package issued earlier
also leaves it out when downloaded again.

**Abandoned staged uploads (KI-2026-10-12-017):** a new cron route,
`/api/cron/sweep-staged-uploads`, runs daily at 11:47 UTC from `vercel.json`.
It removes a staged aerial, Knowledge Base or transit upload whose complete step
never ran (a closed tab or a failed upload) once its newest Storage timestamp is
24 hours old, so the file stops counting against the workspace's storage. It
removes only objects whose path matches the staged path the complete routes
check, at most 1,000 per bucket per run, and logs its counts as
`cron_sweep_staged_uploads_completed` or `_failed`; a failed bucket answers 500
with the counts of what finished. Operators: it uses the existing `CRON_SECRET`.
A self-hosted installation without Vercel Cron must add this endpoint to its
own scheduler. No migration.

**Dependency audit:** qs 6.16.1, follow-redirects 1.16.2 and @hono/node-server
2.1.3 fix advisories published October 27-30 (all development or build
tooling). The audit step now reads `openplan/audit-exceptions.json`: it still
fails on any advisory at any severity, unless the advisory is listed there with
a reason and a review date and every installed copy is development-only. Two
are listed until December 1: minimatch (no fixed release eslint 9 can use) and
deepmerge (no fixed release). Nothing to do on upgrade.

**Portal translations and scripts:** a participant page shows a catalog
translation only while it was made from the current English. Each entry records
a fingerprint of its English source; a mismatch shows English with the existing
partial-translation notice, and a test fails until the translation is refreshed
or listed as stale. Two Spanish entries ("Open for comments", "Closed for
comments") were translated from older English and now show in English, so
Spanish pages carry the partial-translation notice until a Spanish reader
refreshes them. Traditional Chinese (`zh-Hant`, `zh-TW`, `zh-HK`, `zh-MO`,
Cantonese) and Shahmukhi Punjabi (`pa-Arab`, `pa-PK`, `pnb`) requests no longer
receive the Simplified or Gurmukhi pages; they fall through to the next
language the reader accepts, or English. The picker names Chinese as 简体中文
and marks it `zh-Hans`. No migration.

**Storage limit and AI metering gaps (KI-2026-10-12-014):** a transit feed
fetched from an address is now checked against the workspace's remaining
storage at its downloaded size before it is stored; a feed that does not fit is
refused with the same 413 storage-limit message as uploads, and its version
closes as failed with code `workspace_storage_limit` and no stored archive. An
aerial preview copied into a report is checked at its own size before the copy;
when the packet itself is then refused or not stored, the copied preview is
removed. Planner Agent API tasks paid by the deployment key now record their
AI usage before the provider call and make no call when that record fails.
Corridor analysis interpretations now count against the workspace's staff AI
allowance (`grant_narrative_draft`) before the call; a used-up allowance or an
unavailable meter ships the deterministic summary. No migration. Operators of a
deployment with public signup must set `OPENPLAN_MONTHLY_RUN_CAP` and
`OPENPLAN_MODELING_QUEUE_DEPTH`; both stay unlimited when unset.

**AI drafts counted before the call (KI-2026-10-12-014):** grant narrative
and section drafts, report and RTP chapter narrative drafts, RTP document
reads, engagement close-loop drafts and moderation scans now count against
the workspace's AI allowance before the model call. When the deployment's
shared key pays and usage cannot be counted or recorded, the call is not
made. A failed model call still counts. An RTP document read that the
current five-minute allowance cannot finish is refused before it starts,
and a read stopped by the allowance answers 429 and keeps nothing.
Engagement scans and drafts that use the free fallback are no longer
counted. No migration.

**Atomic AI usage reservation and export hashes (KI-2026-10-12-014):** apply
`20261102110000_reserve_ai_usage.sql` and
`20261102110100_application_export_custody.sql` before deploying this change.
The first adds `reserve_ai_usage`, which counts a workspace's AI usage and
records the call in one transaction under the workspace lock the SQL
dispatchers already take, so requests sent at the same time can no longer pass
the 20-call window together. Only the service role can call it. If the function
is missing, a call paid by the deployment's shared key is refused and the error
names the migration; a workspace's own key keeps the earlier unlocked count.
The second adds nullable `sha256` and `appendix_manifest_json` columns to
`funding_opportunity_application_exports`. Application exports now store the
PDF's SHA-256 and, for SS4A, the appendix manifest; the export list and the document library show the hash. For older exports the document library says "SHA-256 not recorded". Until the second
migration is applied, application export and the export list answer 503 naming
it, and the document library reports grant application exports as waiting on a
migration.

**Engagement counts above 1,000 comments:** the database API returns at most
1,000 rows per request and reports no error when it stops. Several screens and
records read a campaign's comments in one request, so a campaign above 1,000
comments showed 1,000. These now read every comment, or ask the database to
count: plan, program and report pages and their APIs, the RTP cycle page, the
land use plan review closing record, the representativeness screen, the
dashboard comment chart, nearby crashes for comments, near-duplicate pairs and a
model run's corridor comments. A read that cannot finish shows as unreadable,
not as a lower number. Closing a land use plan review now refuses while any
comment is pending, including one past the first 1,000. No migration.

**Tribal areas and towns or townships as places:** the place search now finds
American Indian, Alaska Native and Native Hawaiian areas (reservations, trust
lands, Hawaiian home lands and tribal statistical areas) and county
subdivisions (New England towns, townships, boroughs). Either can be a
workspace home geography, a project or campaign area, a plan area or a
resolved project jurisdiction. A tribal area records no state, because many
cross state lines and state rules on tribal land are not a map fact; its states
appear in its name. A town records its state. A benefit-cost analysis can
record a project whose area or jurisdiction is either kind once
`20261102100100_bca_tribal_and_town_place_kinds.sql` is applied (see "Stored
state injury crashes and BCA place kinds" below).

**Crash sources follow the study area's state:** Safety now chooses a crash source
from the state of the linked project's place or the picked county, city or CDP,
not from a bounding-box rectangle. Study areas in Nevada and in border counties of
Arizona, Idaho, Oregon and Utah used to query California's CCRS and store no
crashes; they now get NHTSA FARS, labeled fatal-only. California places still get
CCRS. A drawn area, a metro area or an unconfirmed place gets FARS only, never
CCRS; pick a county or city to get a state crash file. Puerto Rico has its own
FARS file; see the next entry. Acquisitions saved before this change keep the
source they recorded; re-run an affected study area to replace an empty CCRS
pull.

**Puerto Rico fatal crashes:** Safety and the corridor scorecard now read NHTSA's
separate Puerto Rico FARS file, so a Puerto Rico study area gets fatal crashes
again, labeled fatal-only, for 2020 through 2024. NHTSA's Puerto Rico files for
2010 through 2019 have no crash locations, so those years show as not answered,
not as zero. The readiness panel now marks Puerto Rico safety analysis partial.
No action is needed to deploy.

**Corridor crash figures follow the state too:** the Explore corridor scorecard now
chooses its crash source by the same state rule as Safety. A corridor picked as a
county, city or CDP, or one that matches its project's place, gets that state's
source. A Nevada corridor now shows FARS, labeled fatal-only, instead of CCRS. A
drawn, uploaded or metro corridor, or a run launched from a model, gets FARS only,
and the safety line says the state was not confirmed. If CCRS cannot be reached
for a California corridor, the run uses FARS and names CCRS as unavailable. The
shared crash map layer also checks coverage by the workspace's stated state.

**Oregon injury crashes:** an Oregon live crash read and an Oregon corridor run now
read ODOT's published crash layer (Oregon Transportation Safety Data Explorer),
which carries ODOT's own KABCO severity, so they report serious-injury and injury
crashes instead of fatal-only FARS. Crashes ODOT could not locate are left out,
because the layer places them at a default point. A Safety acquisition in Oregon
stores these crashes once `20261102100000_persist_state_injury_crashes.sql` is
applied (see below). ODOT names no open license; the attribution says so. A research
note, `docs/research/STATE_INJURY_CRASH_SOURCES_2026-11-01.md`, records which
states publish open injury-crash data (California, DC, Iowa, Ohio and Oregon
qualify; 27 states publish with limits). No action is needed to deploy.

**Iowa, Ohio and DC injury crashes:** a live crash read and a corridor run in
Iowa, Ohio or the District of Columbia now read the state's published crash
layer (Iowa DOT Crash Data, ODOT TIMS crash locations, DDOT Crashes in DC), so
they report serious-injury and injury crashes instead of fatal-only FARS. Like
Oregon, a Safety acquisition stores them once
`20261102100000_persist_state_injury_crashes.sql` is applied (see below). Ohio's
layer has no casualty counts or crash day; DC's years are the years crashes were
reported; Iowa's newest year is partial.

**Stored state injury crashes and BCA place kinds (KI-2026-11-02-001,
KI-2026-11-01-001):** two migrations. Operators must apply both before
deploying this code, in this order:

- `20261102100000_persist_state_injury_crashes.sql` widens
  `safety_crashes.source_id` to admit `odot-or`, `iowadot-ia`, `odot-oh` and
  `ddot-dc`, and `safety_crash_ingests.coverage_state` to admit
  `state_injury_file`. A Safety acquisition in Oregon, Iowa, Ohio or DC now
  stores the state's crashes with KABCO severity (`kabco_full`) instead of
  fatal-only FARS. Ohio's stored crashes keep their missing casualty counts as
  blank, not zero. Person rows stay CCRS-only. Acquisitions saved before this
  change keep FARS; re-run a study area to store the state file.
- `20261102100100_bca_tribal_and_town_place_kinds.sql` lets a benefit-cost
  analysis record a project whose place or resolved jurisdiction is a tribal
  area or a town or township. Each GEOID is checked by its own kind's format;
  a city or CDP reference must now be 7 digits, as the reader already
  required.

Code deployed without them fails: an acquisition in those four places fails at
its first write, and a BCA save for those place kinds returns 409.

**CEQA screen on county runs:** the §15064.3 screening panel now appears only on
county runs whose county is in California.

**Neutral starter text:** the California LAPM profile's "submitted to" hint and the
project record placeholder no longer name Caltrans District 3. The complete streets
and countywide wayfinding engagement templates no longer tell residents the
campaign is a demonstration.

**Large aerial photos and documents upload on hosted installs:** mission photos
and Knowledge Base files (the library, work-program sources, estimated-cost CSVs
and portfolio imports) now go from the browser straight to private Storage
through a signed URL, as GTFS feeds already did. Vercel refuses a function
request body above about 4.5 MB, so RTPs, agency PDFs and drone frames larger
than that could not be added before. The per-file ceilings
(`OPENPLAN_AERIAL_IMAGE_MAX_BYTES`, `OPENPLAN_KB_DOCUMENT_MAX_BYTES`) and the
workspace storage limit still apply, checked once on the declared size and again
on the stored file. No migration. The body routes still work for API clients.
Staged files whose upload never finished stay in Storage under
`<workspace>/staged/` until removed by hand; nothing sweeps them yet.

**SS4A application evidence appendices:** the application packet export for an
SS4A application now adds evidence appendices from the linked project's saved
records: the high-injury network map and ranked list, the crash summary with its
source, years and severity coverage as stored, the countermeasure table, the
latest benefit-cost analysis with its limits, and the engagement summary. Each
names its source record, date and stored hash. Missing, unreadable and
deselected appendices are listed, never dropped. Planners choose appendices
before export; all are on by default. The map is drawn only when the stored
crash records and cached road lines reproduce the frozen ranking exactly. The
export response and audit log carry the PDF's SHA-256. The appendices need no
migration; storing the hash on the export record does (see "Atomic AI usage
reservation and export hashes").

**Award-condition handoff:** the existing Grants workspace retains source-backed
award terms, staff review and project handoff revisions. Managed invoices keep
their original currency, exact amounts and reviewed term revision. Incomplete
reads leave coverage unassessed. These records do not establish legal compliance
or replace a responsible person's review. Apply
`20261018000003_award_condition_handoff.sql`, then
`20261024200000_award_handoff_terms_variable.sql` and
`20261024200100_award_handoff_command_aliases.sql` before deploying this capability.
The additive corrections separate PL/pgSQL variables from query aliases. Twelve
isolated transaction and parent-DELETE contention cases pass. The visible workflow
remains pending.

**Managed award reopen correction:** apply
`20261024200200_managed_award_reopen_status.sql` after the three award migrations
above, and refresh the API schema cache before deploying the new caller. It
retains the selected not-started, active or delayed destination in the award,
receipt and response. Existing five-argument callers keep the active default.
Earlier native cases do not cover this new overload. RTP pages retain loaded
cycle data when funding reads fail. The cycle detail withholds dependent funding
figures; the registry identifies partial totals. Successful incomplete funding
reads still refuse.

**Award history privileges:** apply
`20261024200300_award_handoff_relation_privileges.sql` to remove residual
service_role creation grants. It restores only SELECT/INSERT on
`funding_award_handoff_revisions`, `funding_award_handoff_sources`,
`funding_award_handoff_occurrences` and `funding_award_closure_receipts`, and only
SELECT on `current_award_handoff_records`, `active_project_submittals`,
`active_project_milestones`, `legacy_calendar_funding_awards`,
`funding_award_handoff_fulfillment` and `funding_opportunity_issuance`.
Authenticated SELECT and object definitions remain unchanged. Source review
does not establish installed privileges.

**Safety seed entry order:** apply
`20261024200400_award_handoff_safety_seed_entry_lock.sql` after the award
corrections. `20261023190100_safety_comparison_inputs.sql` replaced
`apply_ss4a_safety_seed` after the award migration had added its entry lock, so
installations that applied them in version order lost that first statement.
This migration restores it without restating the function body. Installations
that already carry the lock are unchanged.

**Award migration versions.** The hosted installation already holds
`20261018000003_award_condition_handoff.sql` under this version. Leave that
history intact. Use the exception described above only for a verified base
missing this file. Four corrections moved from prerelease 20261019 versions
to 20261024200000 through 20261024200300, with unchanged bodies. If those
earlier versions appear in your history, stop and reconcile them with the
files before planning the upgrade.

**Security dependency update.** Zod moves from 4.4.3 to 4.6.7 for
GHSA-mrhx-c7xc-m3w5, a memory-exhaustion advisory in validating oversized
constrained collections; OpenPlan validates request bodies with Zod.
puppeteer-core moves from 25.6.0 to 25.16.0, which brings a `chromium-bidi`
build on fixed Zod. The development-only shadcn CLI moves from 3.8.5 to 4.22.1
for the same reason. The development-only `body-parser`, through Express, moves
from 2.3.0 to 2.4.0 for GHSA-27r3-jxmh-p828, a denial of service through
trailing bytes after a compressed request body. `undici` moves to 6.29.1
(used by the AI SDK at runtime) and 7.30.1 (development), and the
development-only `fast-uri` to 3.1.9, for advisories published the same day,
including GHSA-w74x-v6f9-j3xg, GHSA-xhq7-xmqj-769h and GHSA-wjr9-j795-jxcr.
`npm audit` reports no advisories afterward.

**Vercel builds skip Next's duplicate type check.** Next's type check needs
more than 5 GB of heap on its own, and on October 23, 2026 it pushed Vercel's
standard 8 GB builder out of memory. Builds with `VERCEL=1` now skip it. Every
other build keeps it, including the CI QA gate's `npm run build`, which
Vercel waits for before promoting. Self-hosted builds are unchanged.

The October group includes seven Models and Reports migrations plus
the estimate, Safety, BCA and two land-use migrations below. The managed
database received the seven Models and Reports migrations on October 23,
2026, in one transaction after a fresh capture and a rollback-only dry run.
Its history then held 438 rows, including the separate Award record.
The catalogue after installation equals the catalogue before plus exactly the
change measured in the dry run.

**Managed comparison readiness source candidate:** apply
`20261022070000_managed_comparison_readiness.sql` after the managed retry
migration. Ready snapshots can use current attempt-bound instruments while
retaining owner review and existing scope checks. Installation and native
authority checks remain pending; scientific acceptance is unchanged.

**Managed model recovery source candidate:** the proposed
`20261022050000_model_output_preserving_relaunch.sql` precedes its matching
recovery controls. It prepares an owner/admin decision to queue a fresh attempt
on the same failed or cancelled managed run with unchanged recorded inputs.
Original outputs, receipts and attempt-bound scientific records stay retained.
Unbound scientific records and registered population replacements retain their
reconciliation holds. Current-reader and worker admission joins are prepared in
source. General prepared scientific retry remains unfinished. A queued receipt
is not completed recovery; native installation, full worker execution and visible
acceptance remain unproved.

**Selected model comparisons in Reports.** Reports can retain an explicitly
selected comparison with separate method values, source identities and caveats.
Apply `20261022010002_guided_comparison_report_evidence.sql` before deploying
this path. New selected artifacts retain their identity, rendered body, selection
and writeback receipt. Ordinary writes cannot replace or delete that history,
including through report, project or workspace cascades. Legacy unselected
artifacts keep their existing behavior. These safeguards do not validate model
accuracy or establish project benefits.

**Guided comparison admission:** apply
`20261022010003_model_common_population_admission.sql` after the two population
migrations below and before deploying the route correction. Guided links and
ready snapshots require current fixed-population custody even when their claim
is missing or unchanged. Model intent and scope changes serialize with admission
and refuse changes affecting ready or evidence-bound snapshots. Admissions also
touch the scenario-set modification timestamp. This source correction awaits
native migration and concurrency verification; scientific claim limits stay unchanged.

**Population source profiles:** the source-only adapter correction adds
`20261022010004_model_common_population_profiles.sql` after the admission migration.
The catalog keeps the exact 2022 and 2023 retained profiles; new guided launches
use the selected adapter's admitted 2023 descriptor. Missing technical capabilities
remain unassessed. Native installation, worker images and scientific acceptance
remain unverified by this source correction.

**Common population comparisons and replacement runs:** guided comparisons retain
the same realized population across the separate AequilibraE and ActivitySim
tracks. An explicit replacement run can reuse a prospectively retained population
checkpoint while preserving the original failed run. Apply
`20261022010000_model_common_population_comparisons.sql` and
`20261022010001_model_population_replacement.sql` before deploying these paths.
Managed replacement and hosted snapshot transport remain unsupported. These
changes do not establish model accuracy or nationwide validation.

The model-run progress fix keeps elapsed time advancing during five-second
status refreshes that return fresh stage records.

**Safety input and applicability review:** project-status reports can retain one
influence area, No Build and treatment alternatives, stored crash membership,
sourced facts, missing inputs and exact historical estimate references. Save an
immutable revision, then generate its CSV, HTML or PDF. Every numerical effect,
forecast and priority remains unassessed. This is not a complete Safety action
plan or grant-ready SS4A analysis. Exact-year notice mapping is still unavailable.
Apply `20261023190100_safety_comparison_inputs.sql` after the estimate migration
below and before deploying this feature. It first carried an earlier October 19
version and moved after the v0.72.0 release mark.
The [dated status](docs/reviews/2026-10-19-safety-input-comparison/STATUS.md)
separates source, database, build and local browser evidence and their limits.

**Exact project estimates:** decimal entry, reviewed imports, report output and
exports preserve exact hundredths. Missing price years remain unknown. Project
estimates remain separate from management budgets, funding awards and
benefit-cost calculations. Apply
`20261023190000_project_estimate_exact_cents.sql` before deploying this
correction. It validates future amounts as positive values of at most
1,000,000,000,000,000 with at most two decimal places. It does not rewrite
retained estimates or recover precision lost in older source values. The
migration first carried an earlier October 19 version; it moved after the v0.72.0
release mark because released installations would skip an earlier version.

**BCA project place:** Apply
`20261023190200_bca_project_place_snapshot.sql` before deploying the BCA update.
The migration accepts new analysis versions with a retained project place and
checks that place against the current project when saving. Existing saved
analyses remain unchanged. It first carried an earlier October 19 version and
moved after the v0.72.0 release mark.

**PR332 review follow-up:** Project deliverable counts, delivery and activity
views distinguish pending or failed inputs from an empty project. Current
land-use publication refuses competing decisions, including a later repeal,
and checks the decision against the retained packet in one read snapshot.
Historical report decisions remain dated history. Operators must apply additive
`20261023190300_land_use_publication_decision_boundary.sql` after
`20261017030608_land_use_plan_publication_transaction.sql` and before deploying
the dependent public reader. This source patch does not establish migration,
concurrency, RLS or browser acceptance.

**Land-use review release cascades:** Apply additive
`20261023190400_land_use_review_release_cascade_guards.sql` to correct workspace
deletion when restored foreign keys reach review releases before their plan.
The guard continues to refuse direct release deletion while its owning plan
and workspace exist. Insert, frozen identity, close and withdrawal rules remain
unchanged. Both migrations first carried October 20 and 21 versions and moved
after the v0.72.0 release mark. The cascade fixture now fixes trigger order
explicitly, because foreign-key trigger names embed OIDs that differ between a
fresh migration chain and a restored archive.

## 0.72.0 (2026-10-22)

**Published October 23, 2026.** This entry packages the saved API workflow
first joined at source `2ab80e0db6dcdc4928d25d6857db0d718c17b26a`. The release
record below the security note states the main commit, hosted installation and
hosted checks. The candidate paragraphs that follow keep their original wording.

**Saved API drafts, human approval and original receipts.** A planner explicitly
selects a saved API connection and model, previews shared context and selected
projects, and accepts the canonical disclosure before a turn starts. Retained
turns expose progress and paginated history. A proposal opens its full executable
payload for separate human approval. Cancel and renewal retain the same intent
and payload hash. Approval uses the original action registry; Delivery shows the
original draft, and reopening recovers its original receipt without another
provider call or business write. Drafts remain unsubmitted.

**Upgrade before dependent deployment.** This tree contains exactly 430 source
migration files. The single addition since v0.71.0 is
`20261021215752_assistant_chat_turns.sql`. Compare installed history and apply
that pending additive migration before deploying dependent code. Never replay
installed history. A separately retained Award migration record on the managed
installation is not another source migration file. The chat migration seeds no
admission, and profile admission remains CLOSED by default. The exact temporary
admission used for the local synthetic journey is disabled.

**Bounded evidence.** The retained native record at `de1dc322` passes 35 catalogue
criteria, 24 native cases and nine signed local HTTP cases, with zero skips in
the two complete test files. Each filtered census/registry run separately passes
one case with 21 selector skips. A harmless installed comment survives; three
intended installed faults fail, and exact function state restores. Earlier
control-setup failures retain zero credit and remain unchanged.

The joined source passes 577 ordinary tests in 31 files with zero skips. One
0.71.0 production build, `5EgS0og6ORwp178xwJWAF`, passes webpack and configured
TypeScript at `2ab80e0d`. Its synthetic SDK-wire journey at 1440px and 390px
covers consent, cancellation, renewal, one approval per width, two original
drafts total, original receipts, Delivery and subject recovery through GETs.
Desktop reconnect reads 131 retained events in pages of 100 and 31. This is
local synthetic evidence, with no real provider, paid call or installed backend.

**Observed limits and pending gates.** The journey records 208 application API
responses with no HTTP 400-plus responses, but two reconcile responses have 200
headers and unread bodies after the 5000ms observation deadline, followed by
POST aborts. Their completion and abort causes remain unproved. The record
retains 159 aborted RSC GETs, two aborted POSTs, ten report-only CSP information
messages, two advisories and zero page errors. All 4,187 original build entries
and static bytes remain exact; 47 normal server/route-cache entries are added,
so whole-tree equality is false. This is not a clean-network claim.

The identified 0.72.0 build `btMlKhEDdbURkhJpreR7S` at `b2964165` passes
webpack and configured TypeScript. A final read-only view at 1440px and 390px
reaches the saved connection, readable light/dark Planner Agent entry and both
original Delivery drafts. Admission stays disabled and retained chat bodies
remain withheld. All original artifact entries and static bytes remain exact;
47 runtime cache entries are added. That pass retains 49 aborted RSC GETs and
report-only CSP information, with zero captured page errors or API errors.
It does not repeat or extend the synthetic approval outcome above.

At this recorded checkpoint, exact-head integration, current-main and hosted
acceptance remain pending. Intent-read audit pairing, audit-failure
atomicity, revocation races, deliberate after-effect reply loss and independent
restore remain unproved. All 19 contexts, general provider and installed-backend
acceptance, full A0, complete M2c and separate nationwide AequilibraE and
ActivitySim validation remain open. The existing Reports jurisdiction-readiness
P2 remains PARTIAL. No capability grade or historical failure changes.

**Security dependency update.** This release also carries #368, merged to main
before it:

- Next.js moves from 16.3.8 to 16.4.2, the first release outside every range in
  advisories published on October 22, 2026:
  - GHSA-2464-fhr4-w9xw: remote code execution through image optimization on
    glibc Linux, by way of `sharp`.
  - GHSA-673q-mjm6-r5xr: remote code execution in `use cache` functions that
    return typed arrays.
  - GHSA-p3m5-59mp-jv5r: CPU exhaustion through crafted Server Action requests.

  OpenPlan defines no `use cache` functions. The lockfile already resolved
  `sharp` to 0.35.5, the fixed version. The Server Action finding applies.
  **Self-hosted installations should upgrade.**
- The `ip-address` override moves from 10.7.2 to 10.7.4 for
  GHSA-rxp7-6hxx-x8q5. That advisory is a slow parse of long IPv6 zone
  identifiers, reached through `express-rate-limit` in the shadcn tooling
  dependency.
- `eslint-config-next` stays at 16.3.8. Its 16.4 line enables stricter React
  hook lint rules, which report 219 errors in existing code. That is a separate
  change.

**Release record, October 23, 2026.** Before publication, the repeat path in
`assistant_chat_private.intent` gained an original-approval guard: a repeat of
an unapproved proposal now refuses with `42501` instead of minting a new card.
The installed migration is that corrected file, SHA-256 `9fae4d97`. A new native
case covers the refusal and the approved clone; CI live RLS runs all 25 chat
native cases.

The managed database received the chat migration once, after a fresh read-only
database and Storage capture and passing reader and writer gates. History now
holds 431 rows; all 430 earlier rows are unchanged. Readback passes 35 of 35
catalogue criteria and the preservation check. Admission stays closed and the
four chat tables are empty.

Main `aed7d0675f86b7fb4bb3fa5b75b9d3d27f4ec95d` passes all recorded GitHub
checks, including QA, shuffled Vitest, live RLS, the upgrade path, worker
regressions and nightly QA. Vercel built that commit but did not promote it on
its own; the build was promoted manually after a health check. Production health
reports 0.72.0, that commit, 430 expected migrations and latest
`20261021215752`.

The hosted check signs in with an existing account through the ordinary form.
It reaches Dashboard, Planner Agent Activity, Projects, Reports, Travel modeling,
Plans and Grants at 1440px, each with HTTP 200 and its heading. It opens the
Planner Agent panel, and reaches Dashboard and Planner Agent Activity at 390px
without horizontal overflow. The window records zero console errors or warnings,
zero page errors and zero HTTP 400-plus responses, plus 36 aborted requests.
Vercel reports no runtime errors from the promotion through the check. No chat
turn, approval or business write runs on the hosted system, so hosted chat
behavior is not accepted by this record.

The limits in the candidate paragraphs still apply. The database capture is not
atomic, has not been restored, and is not offsite.

## 0.71.0 (2026-10-22)

**Signal palette and independent corners.** Appearance adds Signal beside the
five existing palettes. Rounded and Square remain separate from palette and
light/dark mode. Defaults remain Cartographic, Rounded and device mode.
Preferences persist across reloads and propagate between tabs. Square applies
to the shared application surfaces while selected status symbols stay round.
The Planner Agent launcher uses matching theme text, icon and background colors.

**No new migrations since v0.70.0.** The tree retains all 429 migration files,
with the same high-water version `20261019000002`. An installation already at
v0.70.0 needs no schema addition for this increment. Older installations still
compare their applied history and follow the earlier upgrade instructions.
The dependency graph remains unchanged from the joined appearance candidate.

**Verification and limits.** A fresh identified 0.71.0 candidate build passes
webpack and configured TypeScript. Ordinary front-door and cookie sign-in reach
Appearance at 1440x900 and 390x844. Keyboard selection, focus return, independent
palette/mode/corner choices, settled Square and Rounded radii, and the mobile
More menu work. Inspected Signal launcher text/icon contrast is 17.94:1 at rest
and hover. Forty distinct served static responses match build bytes. The run
retains 44 aborted requests and one report-only CSP warning; observed console,
page and body-reader errors are zero. No clean-system claim follows.

Earlier identified R7 observations separately cover reload, cross-tab propagation
and device mode, with their original controller failure and successful remaining
mobile continuation preserved. The current bounded journey does not replay that
whole matrix. The existing appearance record identifies both builds and their
limits. A fresh exact-lock npm installation and the maintained dependency audit pass,
with zero reported advisories at the recorded checkpoint. Final-main and hosted
delivery retain their separate release gates.

First paint, browser storage-disabled use, mobile keyboard, map/chart geometry,
universal control coverage and other-palette dark contrast remain unassessed.
The known Reports jurisdiction-readiness contradiction from v0.70 remains open
in this appearance increment. Complete M2c, all other roadmap requirements and
separate nationwide AequilibraE and ActivitySim validation remain open.

## 0.70.0 (2026-10-21)

**Manual source-page plan proposals.** Document review stages quoted records
from a retained page without an AI account. Pending proposals have separate
pagination from reading history. Manual chapter copies retain source authorship;
review and saving remain explicit.

**Exact crash-year selection and map focus.** High-injury network reads apply
each requested year, intersected with any range bounds, and refuse invalid or
disjoint inputs. Sparse-year disclosures list the selected years. Selecting a
ranked road reveals and focuses the existing map. The bounded desktop and 390px
map-focus checks retain their identified builds and earlier failed attempts.
Sparse-year browser selection remains unassessed.

**Dependency corrections.** The installed lockfile updates follow-redirects to
1.16.1, Hono to 4.13.11 and Vite to 7.3.7. Vitest and its matching packages use
4.1.12; Chai uses 6.3.0 and tinyrainbow uses 3.2.0. The maintained dependency
audit reports zero vulnerabilities at the final local QA checkpoint.

**Upgrade before dependent code.** This tree has 429 migration files. The single
addition since v0.69.0 is
`20261019000002_rtp_manual_source_page_proposals.sql`. Compare installed history
and apply the pending additive migration before deploying this capability. Do
not replay an already applied version or rewrite migration history. Keep the
previous compatible build and follow the self-hosting and recovery guidance.

**Verification and limits.** The release record identifies the tested source,
ordinary QA/build, shuffled order, applicable isolated RLS and worker checks,
affected local views and representative upgrade evidence. The GitHub release
records the final commit and publication. Hosted acceptance requires its own
identified deployment and schema record. Local synthetic source-page workflows
do not prove complete predecessor coverage, scanned OCR, source authority,
adoption or legal applicability. Requested crash years do not establish
complete observations, zero crashes in unavailable years, a valid annual
denominator, treatment effects or scientific validity. Full RTP, Safety,
nationwide AequilibraE and ActivitySim validation, and all remaining v1
requirements stay open.

## 0.69.0 (2026-10-19)

**Development release candidate, prepared for final release checks.** This
packages the already-main history through `99dfde596d0cf4f12c46965379cc832204a99254`.
It does not declare a tag, current hosted deployment or completed v1 milestone.
Open PRs #347, #350 and #352 remain outside this candidate.

**Project evidence into grant pursuit.** Report and evidence-bundle choices show
file formats, generation times and artifact IDs. Report generation retains its
writeback revision and jurisdiction snapshot; changed context requests a refresh.
The estimate editor retrieves the exact saved supporting document. Grant catalog
search filters recorded programs. Opportunity cards edit or clear recorded dates,
and My Work retains notices of those OpenPlan edits. The SS4A workspace prepares
six source-bound working drafts from a same-project Safety artifact, retaining
prior drafts, final text, checklist states and source caveats.

**Source reading and text inspection.** RTP document review now offers an
explicit policy-and-goal reading scope and identifies matching passages left
unread. Numeric reading remains the default; chapter text still passes through
draft staging and review. Engagement text inspection exposes hidden formatting
without changing the stored contribution or moderation decision. Neither change
adds a migration.

**Exercised outcomes and limits.** The dated records below retain agent-run
desktop and 390px interactions, report/bundle downloads, exact estimate-source
bytes and an inspected SS4A DRAFT PDF. These checks cover different identified
builds. The [first-week record](docs/ops/FIRST_WEEK_2026-10-17.md) remains nine
reached and three partial across builds, with its failed outcome gate intact.
Search does not establish eligibility or an open call; estimate retrieval does
not establish a current estimating basis. Notices describe saved OpenPlan edits,
not verified funder amendments. SS4A drafts are not a complete Safety journey,
grant-ready analysis, finalization or submission. Full v1, nationwide scientific
validation and human acceptance are not claimed. Planner feedback is post-v1
under the development release policy and does not gate this increment.

**Operator steps before deployment or tagging.** This tree contains 428 migration
files, including the 29 additions since v0.68.0 listed below. Compare exact file
and applied-history inventories, definitions and dependencies on the intended
installation. Apply the required additive migrations in order before deploying
dependent code, following [self-hosting](openplan/docs/SELF_HOSTING.md) and the
[runbook](openplan/docs/ops/RUNBOOK.md). Keep the previous compatible build.
Confirm the documented npm lockfile/webpack install and build path, applicable
QA, shuffled, isolated RLS and worker checks, and a populated v0.68.0 upgrade
that preserves representative records and artifact custody. Confirm separate
[restore evidence](openplan/docs/ops/BACKUP_AND_RESTORE.md) where affected.
This packaging change performs none of those installation or recovery operations.

The supplied hosted rollout record has 429 applied-history rows, including an
open-PR RTP migration, while this candidate has 428 files. Counts and the largest
version cannot establish compatibility. Do not blindly reapply migrations or
rewrite history. A saved backup readback reports `restorePerformed=false` and
`activeWritersExcluded=false`; it does not prove restoration or an atomic capture.
No current hosted Git/build/alias, managed schema or affected authenticated
workflow acceptance is established by this candidate. Bind those checks to the
actual deployment before claiming it runs this release.

Reminder transport still needs exact installed RPC and ordinary API evidence,
including inserted, duplicate and deferred results and preserved existing reminder
behavior. Application reminders and full reminder-kind coexistence remain pending
separate activation. Land-use publication, retained geography and public viewport
corrections retain their source-only limits and open native/browser boundaries.
Assignment-image and supported worker-install receipts remain separate; compact
graph and interpreter controls do not establish model accuracy. ActivitySim's
publication refusal remains under correction outside this release's claims.

### Migrations added since v0.68.0

- `20261016000028_gtfs_managed_execution.sql`
- `20261016000029_gtfs_submission_status.sql`
- `20261016000030_gtfs_human_review.sql`
- `20261016000031_gtfs_request_cancellation.sql`
- `20261016000032_model_kpi_receipt_float_precision.sql`
- `20261017000001_project_map_packages.sql`
- `20261017000002_engagement_survey_question_counts.sql`
- `20261017000003_aerial_private_dispatch_custody.sql`
- `20261017000005_money_integrity_corrections.sql`
- `20261017000006_permission_integrity.sql`
- `20261017000007_workspace_time_zone.sql`
- `20261017000008_historical_run_decisions.sql`
- `20261017000009_owp_program_type.sql`
- `20261017000010_workspace_storage_quota.sql`
- `20261017000011_aerial_preserve_held_custody.sql`
- `20261017000012_aerial_delivery_authority.sql`
- `20261017000013_artifact_storage_server_writes.sql`
- `20261017000014_work_program_evidence_date_workspace_calendar.sql`
- `20261017000015_node_queue_process_observations.sql`
- `20261017000016_project_jurisdiction_context.sql`
- `20261017000017_portfolio_skip_invalid_classifications.sql`
- `20261017000018_assistant_usage_limit_receipts.sql`
- `20261017000019_project_budget_complete_inputs.sql`
- `20261017000020_engagement_billed_summaries.sql`
- `20261017014010_land_use_plan_context_geography.sql`
- `20261017030608_land_use_plan_publication_transaction.sql`
- `20261017052401_public_designation_query_viewport.sql`
- `20261018000001_grant_deadline_changes.sql`
- `20261018000002_ss4a_safety_seed.sql`

### Retained development notes

The base tree's notes follow unchanged. Candidate, unapplied and pending labels
record each lane's dated evidence boundary; they are not a current installation
inventory or a claim that every included component is activated. Later evidence
must close the relevant boundary before deployment. Prior failures remain in
the linked records.

**Engagement text inspection:** staff can inspect hidden formatting characters in
comments, restricted history, survey answers and saved synthesis sources. The
optional view shows counts, code points and escaped text while preserving the
readable contribution. It does not change moderation or infer intent. No
migration is required.

**Linked estimate sources:** the project estimate editor opens its exact saved
supporting document, including one older than the recent-document list. Read
failures, unavailable originals and missing price years stay visible. The link
uses the existing authorized document download route. No migration is required.

**Recorded grant deadline changes:** My Work retains notices when an opportunity's
application or decision deadline is added, changed or cleared in OpenPlan. Each
notice preserves the old and new dates and identifies an unknown actor when
needed. These notices describe OpenPlan edits, not verified changes to a funder's
official notice. The initial rollout keeps the deployed reminder key and leaves
application reminders explicitly pending. Complete decision/application reminder
coexistence needs a separate activation after older writers retire. The existing
opportunity card now edits or clears its recorded dates, shows the browser time
zone, and sends only changed fields so untouched timestamp precision remains.
Failed saves keep the draft visible. Apply
`20261018000001_grant_deadline_changes.sql` before deploying this capability.

**Safety plan seeds:** the existing SS4A application workspace previews six
source-bound working drafts from an exact same-project Safety artifact. Source
snapshots, draft origin and export caveats stay attached; final text, prior
drafts and checklist states remain. Review each section and its missing inputs
before finalizing. Apply `20261018000002_ss4a_safety_seed.sql` before deploying
this capability. The [source status](docs/reviews/2026-10-18-ss4a-safety-seed/STATUS.md)
records the separate native, browser and artifact checks and retained failures.

**Compact assignment graph preparation:** a worker-owned adapter checks complete
car-eligible link incidence before excluding a proved nontraversable sink chain.
It retains the native compressor's IDs and checks signed path correspondence
before skimming. Unsupported or ambiguous graphs still refuse. Assignment image
builds now require the reviewed CPython 3.11 Linux x86_64 engine bytes; other
wheels are not accepted by version alone. This correction does not validate
earlier exclusions or establish model accuracy. No migration is required.

**Grant catalog search:** find programs by name, administering agency, project
type or displayed catalog details. Results show a count, a clear control and an
empty state. Jurisdiction coverage remains visible while filtering. A search
match does not confirm eligibility or an open call. No migration is required.

**Local model interpreter checks:** AequilibraE launchers check the repository's
numerical dependency requirements before worker entry. Import success alone no
longer admits an incompatible environment. `OPENPLAN_AEQUILIBRAE_PYTHON` binds an
external absolute interpreter path, including paths with spaces; an invalid
explicit selection stops without fallback. Install the updated worker
requirements, which include `packaging` for version parsing. ActivitySim retains
its existing execution and preflight-only selection. These checks do not prove
model behavior or scientific validity. No migration is required.

**Safety road context:** the crash view and report generation use the retained
acquisition's registered source capability to select road context, including for
uploaded or drawn study areas without a Census place. Missing provenance does
not become a country claim. Failed cache reads stay unavailable, and reports
still exclude road facts whose cache write fails. No migration is required.

**Safety source restoration:** the current study area's retained crash acquisition
loads independently of the eight most recent workspace imports. Newer pulls for
other projects or extents no longer hide its source and coverage. A failed current
lookup is disclosed and withholds the fallback map read; a history-only failure
still permits the verified acquisition to load. No migration is required.

**Evidence bundle file selection:** report candidates show their file format,
generation time and artifact ID, including in checkbox labels. Files with the
same report title can be distinguished before freezing a bundle. A missing
generation time stays unavailable; generation order does not establish source
freshness. No migration is required.

**Report handoff consistency:** date-only deliverable deadlines keep their
calendar day in report previews and exports. New v4 jurisdiction snapshots are
checked against current jurisdiction and registry inputs; a change requests a
refresh, and an unreadable assessment is disclosed separately. Historical
snapshots retain their existing treatment. No migration is required.

**Report generation and jurisdiction handoff:** completed report generation now
records its exact writeback revision. A later report edit or interrupted
writeback still requires a refresh. The external jurisdiction-readiness payload
uses schema v4 and fingerprints jurisdiction context and registry inputs, so
creating a PDF no longer changes that assessment hash. Full project revisions
and evidence-bundle freshness checks remain separate. No migration is required;
existing v3 artifacts retain their original bytes and schema.

**Project-budget snapshot and land-use publication, source candidates:**
`20261017000019_project_budget_complete_inputs.sql` supplies the caller-scoped
complete budget snapshot. `20261017030608_land_use_plan_publication_transaction.sql`
saves a publication packet and its pointer within one transaction. Operators must
apply each migration before deploying its dependent application code, after the
installation's migration and recovery checks are accepted. This source correction
does not apply either migration or establish native, hosted or release acceptance.
See the [budget source record](docs/reviews/2026-10-16-project-budget-classification-joined/STATUS.md)
and [publication source record](docs/reviews/2026-10-16-land-use-publication-transaction/REPORT.md)
for their separate evidence limits.

**Public designation viewport correction, source candidate:** wrapped map views
retain both longitude intervals, unreadable views clear earlier shapes, and
blank coordinates refuse instead of becoming zero. The loader uses one dedicated
viewport RPC and rejects incomplete or duplicate replies. Additive migration
`20261017052401_public_designation_query_viewport.sql` is unapplied. Source review
and focused checks pass; native SQL/RLS, performance and identified-build browser
acceptance remain open. Do not deploy this code before its migration and relevant
checks are accepted. See the [source checkpoint](docs/reviews/2026-10-17-viewport-reviewed-root-integration/STATUS.md).

**Land-use saved geography, unchecked source candidate:** the candidate PATCH
guard directs study-area changes through the existing context editor. Additive
migration `20261017014010_land_use_plan_context_geography.sql` guards retained
context/geography agreement across table writers. The CLI-generated filename is
allocated; the migration is unapplied and focused checks remain pending. Deploy
the app only with the migration installed and the relevant checks accepted.
Historical context and frozen snapshots are not backfilled. See the
[preparation record](docs/reviews/2026-10-16-land-use-context-geography-correction/STATUS.md).

**Engagement invoice-summary completeness, source candidate:** candidate migration
`20261017000020_engagement_billed_summaries.sql` adds a caller-scoped stable
snapshot of gross sent/paid subtotals and separate draft subtotals. Dashboard
engagement totals no longer depend on the 500-row register. Invoice warnings
and PDF/evidence assembly use the same reader and disclose an unavailable or
pending source without inventing zero totals. Authorized draft creation stays
warn-only. Aggregate currency and legacy agreement terms remain unassessed.
SQL20 is unapplied and unreleased. Native role/RLS, raw SDK precision,
upgrade/recovery, atomicity and identified-build browser/PDF proof remain open.
It adds one source migration after the existing 422-file history; it does not
change the existing SQL19 native controller's source binding. See the
[candidate record](docs/reviews/2026-10-16-engagement-summary-completeness/STATUS.md).

**Planner Agent CLI and usage-limit candidates:** the configured connector's
`install-check` command offers inspected, version-pinned npm guidance without
running an update. Structured Codex usage-limit failures retain a scoped receipt
and appear as limited. A generic failure has no reported reset because the
current protocol cannot bind its quota bucket. Tokens, cost and recovery stay
unknown when unreported. Candidate migration
`20261017000018_assistant_usage_limit_receipts.sql` preserves service-only
execution and the effective temporary-schema ordering. It remains unapplied in
this lane. Native SQL/RLS, consented provider recordings and identified-build
browser acceptance remain open. See the [source review](docs/reviews/2026-10-16-a0-corrections-and-install-check-independent/REVIEW.md).

**Portfolio import skip correction, candidate:** migration
`20261017000017_portfolio_skip_invalid_classifications.sql` lets skipped rows
retain invalid source status and delivery phase in immutable audit records.
Selected rows still pass project classification, cost, confirmation, source
custody and duplicate checks in the same transaction. Apply the migration before
claiming this correction on an installation. Native rollback checks pass on an
isolated test target; browser retry remains pending. See the [candidate evidence](docs/reviews/2026-10-15-portfolio-skip-invalid-transaction-fix/STATUS.md).

**Integration secret rotation, candidate:** the optional private
`OPENPLAN_INTEGRATION_KEY_PREVIOUS_SECRET` reads retained workspace keys and
sealed worker credentials while new writes use the primary. Prepare both
secrets on every reader before switching the primary. Do not overwrite an
occupied second slot while retained records need it. Reads do not re-encrypt
records, and no hosted secret is changed. Follow the
[rotation procedure](openplan/docs/SELF_HOSTING.md#rotate-the-integration-encryption-secret)
and retain the [verification limits](docs/reviews/2026-10-15-integration-secret-rotation/STATUS.md).

**Node queue process observations, candidate:** eight existing queue commands record private process states under one captured instance and build. Deep health keeps missing, stale, stopped and unavailable observations separate from job completion. Candidate migration `20261017000015_node_queue_process_observations.sql` must precede deployment; hosted application is pending. Existing worker handlers retain shutdown ownership. The caller checker allows 30 seconds for three serial probes. See the [scope and proof limits](docs/reviews/2026-10-14-node-queue-observation/STATUS.md).

**Project jurisdiction context, candidate:** the existing project editor separates
human-declared jurisdictions from study geometry. Multiple declarations and explicit
unresolved state carry through project readiness, new reports and evidence exports.
Workspace readiness keeps its single-place contract. Candidate migration
`20261017000016_project_jurisdiction_context.sql` is additive and unapplied by this
lane. Isolated native authorization, upgrade/restore, build and browser evidence
remain required before rollout. See the [implementation record](docs/reviews/2026-10-15-project-jurisdiction/implementation/STATUS.md).

**Explicit owned worker command, candidate:** private operator settings, credential
roles and preset options start the existing owned service through
`workers/odm_worker/runtime_service_cli.py`. The command preserves original
admissions and shutdown ownership, restores signal handlers and keeps private
inputs out of diagnostics. It does not replace the legacy command, activate a
hosted worker, adopt unsealed roots or establish processing acceptance. See the
[operator instructions](docs/reviews/2026-10-14-owned-worker-cli/INSTALLATION.md).

**Explicit original worker assembly, candidate:** joins the existing input,
processing, observation, artifact and callback journals under sealed settings.
Source and callback address policies are explicit. Changed transports, roles and
resource settings refuse before operation. Actual local cancellation checks have
separate native and default-worker limits. See the [assembly record](docs/reviews/2026-10-14-runtime-assembly/STATUS.md).

**Explicit operator configuration, candidate:** a new private worker root binds
its installation, target, application, engine and resource settings before
admission. Exact replay preserves the original seal. Existing unsealed roots
require separate adoption. This candidate does not activate the default worker.
See the [configuration record](docs/reviews/2026-10-14-runtime-binding/STATUS.md).

**Original recovery scheduling, candidate:** an explicit supplied worker graph
attempts old-outcome repair, held original recovery and new admission in that
order. Each attempted stage ends its step. Lifetime ownership and pinned
component joins must remain unchanged. The default worker still does not select
this scheduler. See the [scheduling proof](docs/reviews/2026-10-14-recovery-execution/STATUS.md).

**Original local outcome recovery, candidate:** an explicit worker adapter preserves
an older failure record and binds a separate recovery receipt to acknowledged
original delivery. Saved acknowledgements repair bookkeeping without another
callback POST. Pending sends retain original engine facts and require current
actor access plus the saved command hash. Default worker selection remains
pending. See the [recovery proof](docs/reviews/2026-10-14-outcome-recovery/STATUS.md).

**Aerial held-file custody, candidate:** migration
`20261017000011_aerial_preserve_held_custody.sql` prevents a later write from
replacing the original facts of a held file. Attempt counts and timestamps can
still advance. Deploy the callback recovery code first, then take a fresh backup
and apply this migration before merging the dependent guard. On the hosted installation, this migration is applied and independently read
back before the candidate merge. Full worker integration remains pending. See the
[guard proof](docs/reviews/2026-10-14-aerial-held-custody/STATUS.md).

**Original aerial delivery authority, candidate:** migration
`20261017000012_aerial_delivery_authority.sql` adds a service-only observation
for original artifact access and terminal delivery. Processing access stays
limited to active jobs. Completed terminal replay must match the callback
actually applied to the original job. The retained download adapter keeps its
original token and expiry; default worker wiring remains pending. The hosted migration is applied and
independently read back before the candidate merge; this does not activate a
worker.

**Operating the live site.** `/api/health` now reports how many migrations
the deployed build expects and the latest one, read from
`openplan/supabase/migrations` at build time. A new token-protected
`/api/health/deep` reads the database and Storage once each, gives each
modeling worker's heartbeat age, and lists every expected migration; it is off
until you set `OPENPLAN_HEALTH_TOKEN`. The Production Health workflow also
runs after each successful Vercel production deployment, and a second step
fails when the deployed code expects a migration the hosted database has not
applied. It compares whole sets, because hosted migrations may be applied out
of order. That step needs the repository variable
`OPENPLAN_SUPABASE_PROJECT_REF` and the secrets `OPENPLAN_HEALTH_TOKEN` and
`SUPABASE_ACCESS_TOKEN`; until they are set it prints a notice. Error pages
now send a scrubbed report (path with share tokens replaced, error type,
message, digest and stack; no user, cookie or query string) to
`/api/client-errors`, which logs it and, only when `OPENPLAN_SENTRY_DSN` is
set, forwards it and server request errors to Sentry from the server. The site
serves `robots.txt` (public pages open; app, API and account pages
disallowed), drops the `X-Powered-By` header, and sends a report-only
content-security policy without `'unsafe-eval'` beside the enforced one, so
violations are reported before anything is blocked. Hosted operators: see
`openplan/docs/ops/HOSTED_OPERATIONS.md` for monitoring, rollback, key rotation
and where each secret lives. Deep-health deadlines cancel the actual SDK reads;
malformed error-reporting configuration does not reject reporting, and public
UUID-shaped link tokens are scrubbed. No migration.

**My Work dates on the workspace calendar.** Grant decision dates,
application close times and award obligation deadlines on My Work now show the
day they fall on in the workspace time zone, not the UTC day. An obligation
due at 11 p.m. Pacific on October 20 reads October 20, and the dashboard's
date windows keep it on the 20th. Dates stored without a time do not move.

**Work program authority dates follow the workspace's day.** An adoption,
external acceptance, spending authorization or withdrawal can be dated today
on the workspace's calendar. Before, the database compared the date with the
UTC day, so a workspace far east of UTC was told today was in the future, and
one far west could record tomorrow's date. With no workspace time zone saved,
the database uses UTC as before. Apply migration
`20261017000014_work_program_evidence_date_workspace_calendar.sql`; it changes
one database function, and the app works the same before or after it runs.

**Dates on the workspace calendar.** More planner dates now follow the
workspace time zone instead of the server's UTC day, which turns over at 5 p.m.
Pacific. Engagement participation open and close times are entered and shown
in the workspace zone, and the form names it; with no zone set it says UTC.
These also use the workspace calendar: review-file and Documents date filters,
the daily intake chart, dashboard dates, weekly comments and runs this year,
contract and work program form dates, a spend entry saved with no date, and
contract and receivable invoice aging. The reminder digest counts "due in the
next N days" and "waiting N days" on each workspace's calendar. Record lanes,
invoice registers and grant invoice badges no longer call a record overdue the
evening before it is due; they use the same rule as the overdue counts. No
migration.

**Account and storage limits:** one person may own 5 workspaces and one workspace may store 5 GiB unless the operator sets `OPENPLAN_MAX_OWNED_WORKSPACES` or `OPENPLAN_WORKSPACE_STORAGE_QUOTA_BYTES`. Apply migration `20261017000010_workspace_storage_quota.sql` before deploying; workspace creation and uploads fail until it runs.

**Generated reports and exports count against the storage limit.** Report PDF and HTML files, grant application exports and engagement review files are now refused when they would put a workspace over its storage limit, with the same message uploads give. Signed-in members can no longer upload straight into the report and grant export file stores with their own sign-in, which let them pass the limit; the server now stores those files. Existing files stay readable. Apply migration `20261017000013_artifact_storage_server_writes.sql` together with this code: older code fails to store report PDFs once the migration runs, and this code works before or after it.

**Evidence bundles and work program exports count against the storage limit.** Freezing a project evidence bundle and preparing a work program export now refuse with the same storage message when the file would put the workspace over its limit, or when storage use cannot be read; the bundle is recorded as failed and nothing is stored. A retried engagement review or work program export is charged only for files not already stored from its earlier attempt, so a retry near the limit is no longer refused for its own files. No migration.

**Close comments on a live engagement page.** Staff can now close and reopen
public comments from the campaign's Publish panel. The public page stays up as
view only, and comment, photo and survey submissions are refused while closed.
The close time is recorded from the server clock. Until now nothing in the app
set it, so the view-only state could not be reached. No migration.

**Publish checklist map step.** The "Choose where the map opens" step now counts
the linked project's area, which the resident map already opens on when the
campaign has no area of its own. It no longer tells staff a pin will land in the
middle of the country in that case. It also counts the workspace home area, the
resident map's next fallback, and names it.

**Reopening comments after the participation end date.** The public page, the
submit routes and the database refuse comments once the participation end date
has passed, but the console still said "accepting submissions" after a reopen.
The console now says "Comments are closed because the participation period ended
on <date>", in the workspace's time zone, and links to the end date. A reopen
request after that date is refused with the same sentence; the end date is never
moved for you. No migration.

**RTP comment record counts every comment.** The comment-response record on
the RTP cycle page and in the exported packet read approved comments, responses
and consultations in one request each, so a plan with more than 1,000 comments
showed only the first 1,000. It now reads every page, and a read that stops part
way is shown as a failed read, not a short count. The Grants queue now says how
many projects have no funding target, or have an invoice to link to their
award, instead of counting "funding lanes". No migration.

**Safety action plan, first part:** Safety now ranks a high-injury network from
the project's stored crashes and road lines, draws it on the map, and lists it
with method, years, source and coverage. A source with only deaths gives a
network labeled "fatal crashes only". Planners can attach countermeasures from a
cited FHWA list (crash modification factors left out and marked [VERIFY]) and
save them to a project report, which prints a "Safety action plan (draft)"
section listing the SS4A components it does not cover. No migration.

**Aerial journal correction:** tolerate a retired SQLite companion only after a
fresh lookup confirms its name is gone. Keep owner, mode, type and link checks
for present files, including dangling or reappeared aliases. See the
[dated proof](docs/reviews/2026-10-13-odm-retired-sqlite-companions/STATUS.md).

**Planner Agent funding words.** The assistant panel's funding answers, quick
links and the prompts it sends after an action counted "project funding lanes"
and "reimbursement lanes" and offered to "Create funding need anchor". They now
count projects, one or many, and name the funding target, the invoice or the
Grants page. The panel summary no longer reads "3 missing a funding targets".
Action ids, kinds and payload fields are unchanged. No migration.

**Native engine observer, candidate:** add an explicit Linux NodeODM observer
for the configured original container, image, process-mounted configuration and
private endpoint. It requires the same host PID namespace and permission to read
that process root. Keep shared deadlines, ownership and parent lifetime. Defaults
and processing commit remain held. See the
[dated evidence](docs/reviews/2026-10-12-odm-native-engine-attestation/STATUS.md).

**Money record corrections.** Apply `20261017000005_money_integrity_corrections.sql`
before deploying. Work-program labor can no longer be counted twice, an issued
report rechecks its adoption, a second amendment cannot overwrite one in
progress, a voided contract draft releases its billed sources, finance approves
only reviewed consultant invoices, and client invoices past draft can change only
their status, enforced in the database for every writer. Existing records are not
rewritten; the rules apply to new writes.

**Overall Work Program type.** Apply `20261017000009_owp_program_type.sql` before deploying; programs can now be typed Overall Work Program (OWP/UPWP), and the Work program entry shows on those programs and on any program that already has work program records.

Apply `20261017000008_historical_run_decisions.sql` before deploying. Owners and admins can now keep a model run recorded before recovery tracking as a read-only record, or close it and start a new run; either choice saves an audited receipt and leaves the run and its results unchanged.

**Action for single-agency installations that use `ANTHROPIC_API_KEY`:** a
production build no longer lets workspaces without their own key spend the
deployment's Anthropic key unless `OPENPLAN_SHARED_AI_KEY=allow` is also set. On
a deployment with public signup, leave it unset; each workspace adds its own key.
Development runs keep the old behavior. Sign-in and sign-up now refuse redirect
values that only look local, the sign-up confirmation notice says to check spam
and can resend the link, and the pages no longer promise a workspace before the
email is confirmed.

The aerial private-dispatch candidate adds
`20261017000003_aerial_private_dispatch_custody.sql`. It retains exact original
application request text and its actor, workspace, project, mission and job scope.
The worker-only read reports current access separately from saved custody and
does not grant engine permission. Apply this additive migration before enabling
dependent reader code. It remains a candidate, with hosted rollout and default
worker activation pending. See the [producer evidence](docs/reviews/2026-10-11-odm-private-dispatch-producer/STATUS.md).

The local control panel keeps its update/recovery caption visible at the
minimum window size and double display scale by reducing the summary gap.
The [combined worker integration evidence](docs/reviews/2026-10-12-m3-owned-stack-integration/STATUS.md)
records its layout controls and the retained worker candidate's verification limits.

The managed transit import candidate moves URL, catalog, ZIP and refresh imports
to an installed worker when the installation explicitly enables it. The worker
retains exact private bytes, recovers interrupted attempts and leaves completed
versions for planner review and adoption. The default remains disabled. This
candidate is not a released version; final checks and release verification remain
unfinished. See [operation and recovery](openplan/docs/ops/GTFS_MANAGED_INGESTION.md)
before configuring an isolated candidate installation.

The candidate includes four additive migrations, applied in order:

- `20261016000028_gtfs_managed_execution.sql` adds managed execution, receipts,
  guarded publication and recurring cleanup of late uploads.
- `20261016000029_gtfs_submission_status.sql` adds retained request-status reads.
- `20261016000030_gtfs_human_review.sql` adds planner review and checked adoption.
- `20261016000031_gtfs_request_cancellation.sql` adds cancellation of retained
  requests, including requests whose admission reply is uncertain.

Transit downloads stop when their worker is cancelled. The download deadline
also bounds stalled DNS and redirect cleanup. Interrupted responses cannot
publish partial archives. Recurring cleanup preserves open imports, ready feeds
and files without recorded deletion authority. Candidate migrations have not
been applied to the walkthrough instance.

Public comment, survey and subscription forms clip their hidden anti-spam fields
in place. Right-to-left pages no longer gain a horizontal scrollbar from those
fields; their anti-spam handling and keyboard exclusion remain in place.

Apply `20261016000032_model_kpi_receipt_float_precision.sql` before deploying
hosted model workers. It preserves full floating-point precision in the two KPI
receipt functions, so exact immutable receipt checks accept the recorded values.
Hosted artifact downloads can use verified private Storage copies when
`OPENPLAN_HOSTED_ARTIFACT_MIRROR=1` is set in both workers and the web app.
Model timestamps now show UTC consistently across server and browser rendering.

**A public map without a Mapbox key.** A deployment with no Mapbox key used to
give residents a words-only form. Set `NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL` to a
MapLibre style and the participant map draws with it: a local `.pmtiles`
extract served by the deployment (no outside requests), or a free public style
such as OpenFreeMap's. Pins, groups of pins, comments beside the map, marking a
spot, find-my-location and 3D buildings work as before; place search and the
background picker still need Mapbox. A Mapbox key, when set, still wins. Other
maps in OpenPlan still need a key. Setup is in `openplan/docs/SELF_HOSTING.md`.
Adds `maplibre-gl` and `pmtiles` (both BSD-3-Clause); run `npm ci`.

Apply migration `20261017000001_project_map_packages.sql` before deploying the
app. It adds map package records, their file list and the private
`project-map-packages` storage bucket, which accepts objects up to 1 GiB.
Packages arrive through short-lived signed upload URLs, so the storage
service's own upload limit must allow them. The repository's local Supabase
configuration now sets `file_size_limit = "1GiB"`; restart a running local
stack (`npm exec -- supabase stop`, then `start`) to pick it up. A hosted
project needs the same limit in its storage settings.
`OPENPLAN_MAP_PACKAGE_MAX_BYTES` lowers the ZIP size the app accepts.

Apply `20261017000006_permission_integrity.sql` before deploying the app. It
stops signed-in users from asking about another person's contract access,
requires a map package's grant application to belong to its project and refuses
retries that change the client or practice marking, and limits census tract
loads to workspace writers at 20 counties per person per hour.

**Maps.** A new Maps page lists map packages for every project in a workspace:
figures as PDF, PNG and SVG, map books, a web map, a Google Earth file, a QGIS
project, an ArcGIS Pro builder and an Illustrator kit, in one ZIP. Claude Fable
5.1 builds a package on the planner's own computer with the transportation GIS
skill, through the connector's new `maps` command and the planner's Claude
subscription. No other model may build one; GPT-6 Astra through Codex is not
open yet. A planner can also add a package they built by hand. Projects and
grant applications link to Maps. OpenPlan reads every uploaded file back and
checks its size and sha256 before a package shows as ready. The connector's
controls for a run have been exercised with a stand-in for Claude Code, not a
live model run; see the [design note](docs/reviews/2026-10-10-map-packages/DESIGN.md).

**Model defaults.** Without an override, the assistant, narrative drafts and
plan extraction use Claude Opus 5.5, and comment moderation, synthesis,
translation and grant interpretation use Claude Haiku 5.5, both at high effort.
The `OPENPLAN_*_MODEL` overrides still take precedence; an override to a model
outside the defaults is sent without an effort setting. Cost estimates use the
current list prices.

**A meeting room on one Wi-Fi can take part.** Public comment limits were per
connection, so everyone sharing a network counted as one person. Each browser
now sends a random token, stored only as a hash and identifying no one. Support
is one per device per comment instead of one per connection. Per connection,
the limits are now 12 comments (was 3), 120 support votes (was 30, now 30 per
device), 15 photo uploads (was 5) and 12 sign-ups for project updates (was 3)
per 10 minutes. The same text twice is
refused only from the same device, so two neighbours may say the same thing.
Comments are still moderated before they appear. No migration.

**Public pages in 21 languages.** The participant pages (map, comments, form,
survey, "You said / We did") now carry OpenPlan's own wording in every offered
language except Diné Bizaad, which OpenPlan does not machine-translate. The 19
new catalogs were machine-translated on 2026-10-11 and have not been reviewed
by fluent readers; each page in one of them shows a "Machine translation" label
beside the language name. The agency's own text keeps its separate labels. To
mark a catalog as reviewed, see `PORTAL_MACHINE_TRANSLATED_LOCALES` in
`portal-i18n/messages.ts`. Chinese is Simplified; Hmong is White Hmong.

When a browser loses a response, OpenPlan now says the action may have completed
and asks the user to inspect saved records before retrying. A lost response no
longer implies that nothing was saved.

The [October 10 hosted relaunch record](docs/ops/HOSTED_RELAUNCH_2026-10-10.md)
tracks the managed installation and unfinished acceptance work. Optional operator
SQL blocks client Data API writes to the managed PostGIS reference catalog while
preserving catalog reads and the application's existing RLS.

Hosted container definitions run the existing application queues with persistent
journals, and both model pollers with a shared artifact volume and separate
Python environments. Process supervisors fail when a queue disappears. The
Vercel configuration enables deployments from `main`; the managed project
requires GitHub checks before assigning production domains. Database migrations
remain a separate, controlled operation.

**Public engagement map.** Residents can now read comments beside the map. A
Comments button opens a list with search, topic filters, previous and next, and a
support button. The list and the map show the same comments, and a filter
applies to both. Tapping a pin opens its comment. Each comment has its own link
(`?item=<id>`). Pins take their topic's colour, using a colour-blind-safe
palette when the operator set none. Close pins group into a count until the
resident zooms in. The map adds find-my-location, a compass, and a 3D buildings
switch. Mapbox's own buttons now speak the resident's language.

**Find a street or place.** A search box on the public map moves the map to an
address or place and hands focus to the map, so a keyboard user can press Enter
to mark the spot. What a resident types goes to Mapbox's geocoder on the
existing map key. Set `OPENPLAN_PUBLIC_PLACE_SEARCH=off` to remove it.

**What happened to a comment.** An open comment on the map shows the team's
published response to it and its approved replies. On the about page, each
"We did" entry lists the comments it answers, each linking to that comment on
the map in the reader's language.

**Embed.** The `/embed/<token>` widget agencies place in an iframe now serves
the same map-first surface as `/engage/<token>`, instead of the older tabbed
page with a small inline map. Its one link out opens in a new tab, because the
pages behind it refuse to be framed. Existing embed snippets need no change.

**Older photos.** `npm run ops:strip-engagement-photo-metadata` reports stored
engagement photos that still carry location or device metadata from before
uploads were re-encoded. Add `-- --apply` to clean them in place. This cannot be
undone, so back up Storage first.

**Fixed.** Tapping someone else's pin to read it also moved the resident's own
mark onto that pin. A tap on a pin or a line now opens the comment and marks
nothing. A tap on empty map still marks.

**Fixed.** On a busy consultation the public comment rate limit (three per
connection per ten minutes) could stop applying, because it checked only the
campaign's 25 newest comments. The database now returns exactly this
connection's recent comments and any recent comment with the same text. The
rules themselves are unchanged.

**Privacy.** Uploaded engagement photos are re-encoded before storage, which
removes EXIF location, device and timestamp metadata. The original bytes are
not stored. A file that cannot be decoded is refused with a 415. `sharp` is now
a direct dependency at 0.35.5. Photos uploaded before this change are not
altered until an operator runs the command under "Older photos" above.

**Less text.** The map rail drops the camera-framing sentence (kept only when
the map opens wide), the always-on draft-saving note, step-by-step help that
repeated "optional", and the five step chips, now a progress bar. The about page
drops the posture card, fact tiles and mode labels. Tabs read "Add a comment"
and "Comments". A comment count is withheld, not shown as zero, when comments
could not be read. The public-claims guard now follows relative imports.

Not done: a map that works without a Mapbox key, replying from the map, and
observation with residents. See
`docs/reviews/2026-10-10-engagement-map-sweep/README.md`.

Apply `20261017000002_engagement_survey_question_counts.sql` before deploying
this change. It adds a function that returns a campaign's approved survey
response count and per-question answer counts, with no answers, to members of
the campaign's workspace. The Planner Agent reads survey counts through it; its
survey read failed on every campaign before, because survey answers are closed
to every client role.

Apply `20261017000007_workspace_time_zone.sql` so owners and admins can set a workspace time zone in Workspace setup; claims, allocations, invoices, statements, grant facts and the Planner Agent then date "today" in that zone instead of UTC (without it, dates stay UTC).

AI moderation flags comments that try to instruct the screen, under a new
"Instructions to the screen" label, and sends them to a person for review.
Before, such a comment fit no category and came out "approve" even when the
rationale asked for review.

The Planner Agent can now set a funding opportunity's closing date when it
proposes the record. Before, a planner who gave it a due date had to enter the
date again on the record. The date is part of what the planner approves; a
request carrying a different date is refused.

Corridor crash density now divides by every year the crash source answered,
including years with no crash in the study area. It divided by the years that
returned a crash, so an empty year raised the annual rate: a downtown test area
read a third too high, and one crash in four years read as one a year. The run
summary also states the non-fatal injury crash count, which the Planner Agent
reads; without it the agent said injury crashes were not recorded.

RTP document extraction now returns project costs. The prompt told the model
that a figure's exact digits must appear in its quote, so it left out costs a
plan prints as "$24 million" rather than risk losing the project row. The
prompt now states the rule the checker applies: "$24 million", "$24M" and
"24,000,000" are the same figure.

## 0.68.0 (2026-10-09)

This development version includes land-use and engagement workflows, model
recovery safeguards, GTFS failure cleanup, restore integrity and navigation
corrections. The [release evidence](docs/reviews/2026-10-09-v068-final/RELEASE_RECORD.md)
records the application checks, populated upgrade, archive restore and identified
workflow builds. Version 1.0 and its scientific and observed practitioner
outcomes remain unfinished.

There are 399 migrations through
`20261016000027_run_project_workspace_foreign_keys.sql`, including 26 additions
since v0.67.0. Stop model workers, preserve a restorable backup, and apply the
migrations in order before updating the app and workers. Migration 27 validates
existing project relationships and takes table locks; schedule a maintenance
window. Follow the [upgrade and recovery guide](openplan/docs/ops/V068_UPGRADE.md)
for retained worker journals, installation identity and interrupted-run review.
The detailed changes and unfinished boundaries follow.

My Work names the stage-gate decision's original project relationship explicitly.
This keeps blocked-project reads working after migration 27 adds a second,
workspace-scoped project foreign key. Permissions and latest-decision rules stay
unchanged.

Navigation links stay in place during pointer and keyboard focus in short
desktop windows. Group headings retain their compact spacing rather than moving
later destinations while a click is in progress.

GTFS failure messages wrap long source details and file controls fit their panel
on narrow screens, keeping the current feed and failed-attempt history readable.

Model recovery controls now wrap within narrow run cards. Review, restore, retry
and download actions remain inside the card at a 390-pixel viewport.

Migration `20261016000027_run_project_workspace_foreign_keys.sql` replaces
project-lookup CHECK constraints with validated composite foreign keys for
analysis, model and county runs and stage-gate decisions. Project links retain
the same workspace boundary and deletion behavior. The relationships restore
after table data, avoiding the reproduced nonempty model-run restore failure.
Invalid existing relationships refuse the migration rather than being rewritten.
Apply during a maintenance window because validation acquires table locks.

Migration `20261016000026_gtfs_failure_closure.sql` makes normal GTFS failure
cleanup transactional. Ready versions remain available even if a late failure
arrives. Unfinished versions retain their failure receipt and private-object
cleanup request; the scheduled sweep retries object removal. Apply migrations
25 and 26 before the updated app. This does not provide resumable worker execution.

Migration `20261016000025_gtfs_abandonment_fence.sql` protects completed GTFS
versions from stale cleanup and prevents abandoned attempts from resuming writes.
Apply it before deploying the updated app and scheduled GTFS sweep. Private-file
cleanup requests remain saved through Storage interruption and are retried by
later sweeps. A closed attempt requires a new ingest version; existing current
feeds remain available. This does not move long ingestion into a resumable worker
or establish a local process timeout.

Apply `20261016000024_model_attempt_instrument_member_read.sql` before using
retained instrument evidence in planner views and exports. Workspace members
may read evidence only through a visible model run in the same workspace.
Client roles cannot write instrument custody or read private command records.

Apply `20261016000022_model_reaper_recovery_boundary.sql` before deploying.
Automatic timeout now applies only to unstarted queued model work. Started or
managed work retains its execution records for explicit recovery review.

Apply `20261016000023_model_recovery_decisions.sql` for owner/admin abandonment
review and exact retry receipts. Abandonment revokes database write authority;
it does not verify process termination or authorize restart. Recovery decisions
retain the original execution snapshots. Normal managed dispatch remains off.

Count-source summaries distinguish acquisition history from current file
availability. Missing or unreadable files cannot retain an available label or
report zero eligible rows as though those rows were measured.

Assignment now retains the selected count CSV and source metadata before engine
work. Later stages receive the retained path. Interrupted captures are preserved
for reconciliation instead of being overwritten or silently reused.

Count validation no longer substitutes a default when the assignment's recorded
count file is missing. It reports unavailable observations with no measured
station count, error metric or validation gate. Explicitly recorded defaults
remain usable.

Bound model state publication now retains and registers a separate original-state
file before completion. Lost registration replies require receipt recovery; they
do not resume computation. Package transfer and consumer path mapping remain open.

Migration `20261016000021_model_attempt_prepared_artifact_identity.sql`
allows the managed artifact command to retain an explicitly prepared artifact ID.
Existing callers can still request a generated ID. ID collisions refuse the new
registration, and receipt failure rolls back the artifact insert. Apply this
migration before using prepared IDs with managed output commands. Both workers
now route artifact and KPI registration through the admitted attempt when a
managed writer is explicitly bound. Normal claim dispatch remains unchanged;
complete managed continuation is still unfinished. Bound invocations now allocate
exclusive attempt directories with retained ownership records and descriptor-based
state publication. They refuse existing attempt directories. ActivitySim retains
registered predecessor files through verified, no-overwrite copies and checks a
bound destination against its owned attempt directory. Complete AequilibraE
predecessor handoff and full normal dispatcher activation remain unfinished. Agreement input reads now also require a completed producing stage and consistent active-attempt ownership before reading its local artifact. The calculation uses separate copies verified
against registered hashes and byte sizes; interrupted copies are not overwritten.

Migration `20261016000020_model_blocked_stage_receipts.sql` adds a
service-only blocked-stage command with immutable retry receipts. It checks the
current predecessor under lifecycle locks before skipping unclaimed queued work.
A successful skip protects that stage history; a no-op receipt alone does not
count as execution or prevent a first claim. Apply the migration before using
the updated workers. Both normal workers now retain blocked-stage decisions and
stop on uncertain delivery. Set `OPENPLAN_DEPLOYMENT_ID` and preserve their
skip-command journals. Stage claims and the remaining writes still need the
complete managed execution and recovery integration.

Migration `20261016000019_model_recovery_status.sql` adds a private,
workspace-scoped recovery reader. Historical worker runs display a reconciliation
notice beside their saved status. Unavailable recovery records have a separate
warning. These states withhold relaunch and live progress claims while preserving
saved outputs. The page does not automatically reap these records. Unfinished
ActivitySim runs now reach the same recovery panel as AequilibraE runs.
This is an inspection step, not a completed reconciliation or stage-resume
workflow. Apply the migration before deploying its reader. The
[recovery acceptance record](docs/reviews/2026-10-09-recovery-mobile/VERIFICATION.md)
covers the bounded rendered review and exact retry controls; it does not
establish continuation.

Migration `20261016000018_model_execution_retention.sql` protects
retained model outputs and records stage starts before local computation. The
launch route refuses retained or unreconciled work before changing its inputs
or records. Stop model workers before applying this migration. Existing
worker-backed runs remain readable but refuse writes until reconciled; new runs
receive separate enrollment records. Historical reconciliation and full
continuation remain unfinished. Retention and explicit abandonment do not
authorize restarting interrupted computation.

Migration `20261016000017_legacy_kpi_command_receipts.sql` adds private KPI
recovery receipts. It preserves exact requests and rejects old rows whose stage
cannot be established. Both normal worker KPI writers now retain exact requests
and stop on unconfirmed delivery. Apply this migration before starting the
updated worker. The recovery CLI retrieves the original receipt after a lost
reply. Isolated upgrade, reapply and native lost-reply checks pass. Complete
stage replay remains disabled.

Migration `20261016000016_legacy_artifact_command_receipts.sql` adds private
artifact recovery receipts. Apply it before starting the updated AequilibraE
worker. Primary link-volume registration retains its prepared identity and
request in the stage journal. The recovery CLI can retrieve a committed receipt
after a lost reply. Keep the journal with the original source files. Secondary
computation and stage ownership recovery still prevent safe replay of the complete stage.

Migration `20261016000015_legacy_assessment_command_receipts.sql` adds private
assessment command receipts. Apply it before starting the updated AequilibraE
worker. Configure `OPENPLAN_DEPLOYMENT_ID` and retain the worker's assessment
journals with their source files. A lost reply can be recovered through the saved
request without creating another assessment. This does not resume the full stage
or establish scientific acceptance.

Migration `20261016000014_model_attempt_command_custody.sql` adds private model
attempts, exact command receipts and guarded output writes. Apply it before
deploying code that uses these commands. Normal stage claims still use the
legacy path; managed-attempt dispatch remains disabled. Migration 18 separately
records execution enrollment and protects historical records. These changes
prepare recoverable model execution; they do not establish scientific acceptance
or enable complete managed continuation.

A Linux setup command generates reviewable systemd user units for the existing
synthesis preparation and execution workers. It checks private paths and pins
the chosen checkout and journal directory without installing or starting a
service. Initial supervision evidence covers a synthetic process, not real
worker dispatch, boot or host-loss recovery.

Project evidence now distinguishes linked engagement campaigns from retained
report evidence. My Work preserves conflicting award and milestone deadlines
and asks staff to review them. Project delivery displays calendar-only dates
without shifting them to the preceding day in western time zones.

Closed awards with recorded obligation deadlines remain visible for review.
Invoice coverage or an imported closure does not establish timely obligation.
Reopening requires a written reason and an explicit destination status. The
reopen form fits narrow cards and identifies the previous closure basis.

The historical observation-study verifier accepts an explicit original matcher
source file. It verifies retained bytes without executing that source or
presenting an old study as validation of the current matcher. The default
continues to reject mismatched source bytes; scientific outcomes are unchanged.

New rules-v4 assessments exclude observations with unknown source-supported
bounds from decisive metrics and scientific pass/fail decisions. Raw diagnostics
and original grades remain visible. This corrects a possible grade-B false pass;
it does not rewrite historical assessments or establish model accuracy.

Published distributed model results verify retained hashes, identities, summary
agreement and required values before display. Missing evidence stays unavailable.
AequilibraE and ActivitySim remain separate and scientifically inconclusive.
No frozen study, model default or untouched acceptance set changes.

Staff can explicitly queue a saved synthesis execution allowance. A continuous
local worker discovers these requests and reuses the segment, context and thematic
schedulers. Saving permission alone does not start execution. Apply additive
migration `20261016000013_synthesis_execution_queue.sql` and configure the worker
as described in the [runbook](openplan/docs/ops/RUNBOOK.md#explicit-synthesis-execution-queue).
Retain its private journals across restarts. A scheduling receipt does not mean
that outputs are complete, approved or published.

Context and thematic request forms now expose the task-byte budget. The worker
reports intact tasks that exceed their saved limit without shortening source
text. The staff page now shows resource assessments based on retained task
material and verified earlier results. This does not establish whether a provider
call occurred. Synthetic-provider checks cover retained outputs, staff import and
interrupted recovery; they do not establish interpretation quality.

Engagement review filters and exported summaries now call reviewed contributions
Approved. Approval does not establish public release.

Engagement review files now identify contribution intake sources and count
records by source. Staff-authored notes remain distinct from resident submissions
in PDF and workbook output. Existing saved files keep their original contents.

Engagement handoff reports now use a newly linked project without requiring a
page reload. Explicit project choices remain preserved, and a removed choice
still blocks report creation until corrected.

Repeated inspection of an engagement contribution now returns keyboard focus
to its retained evidence. Desktop and 390px T3 checks cover both pointer and
keyboard activation. This correction changes no source records or approvals.

Implementation-report creation now saves the report, artifact, frozen action-status
snapshot and exact-command receipt in one database transaction. Apply additive
migration `20261016000012_land_use_plan_implementation_report_commands.sql` before
using this backend. An explicit retry returns the retained receipt after checking
current write access. The [recovery evidence](docs/reviews/2026-10-07-land-use-authority/IMPLEMENTATION_REPORT_RECOVERY_2026-10-07.md) records browser retry and retained command checks.

Restored workspace deletion now permits finalized GIS versions and features to
follow their deleted parent. Direct edits to finalized records remain refused,
including moving a feature out of a finalized version. Migration
`20261016000011_workspace_gis_cascade_guards.sql` removes the cascade-order
dependency without changing foreign keys or row-level security.

Land-use plans retain their own boundaries, responsible bodies and applicability
assessment. Staff can save incomplete browser drafts, retry an uncertain save
without creating a second change, and review older drafts against current facts.
Frozen versions retain their original plan identity, descriptor rules and context.
Atomic freeze checks the displayed draft revision and current write permission.
Creation now uses the plan area and assessed bodies instead of office location.
The form retains incomplete drafts and exact requests, with explicit retry after
an uncertain reply. Bounded desktop and mobile creation, context and stop-recovery checks are recorded
in the [creation acceptance report](docs/reviews/2026-10-07-land-use-authority/CREATION_CONTEXT_ACCEPTANCE.md).

The staff workbench can open earlier reviewed editions using their retained
identity, context and checklist. Current creation and editing now select rules
for the specific plan kind, including distinct California general-plan and
specific-plan requirements. Changing a kind requires another checklist review.
Earlier frozen editions remain unchanged. Staff can review missing checklist
sections and default applicability changes before adding them to a working draft.
The workbench preserves earlier content, retains exact requests for explicit retry,
and blocks reconciliation or refresh over unsaved edits. Staff form saves retain
text entered after submission. Migration
`20261016000010_land_use_plan_rule_reconciliation.sql` adds its private receipt
journal. The [checklist recovery report](docs/reviews/2026-10-07-land-use-authority/RULE_RECONCILIATION_ACCEPTANCE.md) records identified desktop/mobile and recovery-file checks with their limits.

Parent deletion now tolerates restored foreign-key cascade order while preserving
direct frozen-content and receipt protections. Migration
`20261016000009_land_use_plan_cascade_guards.sql` applies this correction.
Release verification must retain the separate restore-drill result; migration
inventory checks alone do not establish restoration.

Apply these additive migrations in order before using these changes:

- `20261016000002_land_use_plan_context.sql` adds nullable historical context and
  private exact-command custody. It infers no authority for existing plans.
- `20261016000003_land_use_plan_draft_revision.sql` tracks changes relevant to
  freezing a working plan.
- `20261016000004_land_use_plan_freeze_commands.sql` adds atomic freeze commands
  and retained receipts.
- `20261016000005_land_use_plan_freeze_server_path.sql` restricts freeze transitions
  to the permission-checked server command.
- `20261016000006_land_use_plan_retained_study_area.sql` preserves an unchanged
  saved boundary during authority edits and aligns the plan's displayed geography.

The initial backend creation checkpoint adds
`20261016000007_land_use_plan_creation_commands.sql`. It creates a plan, first
version, checklist, assessed context and immutable retry receipt in one
permission-checked transaction. Individual plan deletion cannot erase that
creation identity and make an old retry create another plan; workspace deletion
still removes its owned records. The route and creator now use this transaction.

`20261016000008_land_use_plan_creation_cancellation.sql` adds an explicit stop
command for an unresolved creation request. Under the same transaction lock as
creation, it either returns the already-created plan or retains a stop receipt
that prevents later creation from that request. It never deletes a plan. The
browser retains stop intent before sending, and imported receipts require server
confirmation before the form treats creation or stopping as settled. After a
confirmed stop, staff can restore the draft to a new copy and review current rules.

The [context editor evidence](docs/reviews/2026-10-07-land-use-authority/CONTEXT_EDITOR.md)
and subsequent creation acceptance report retain the original partial results
and later bounded rendered checks. The [creation workflow evidence](docs/reviews/2026-10-07-land-use-authority/CREATION_WORKFLOW.md) records request recovery, stopping and their remaining acceptance limits.
These records describe isolated verification, not acceptance of an agency
installation. The GitHub release and tag identify the published source.

## 0.67.0 (2026-10-07)

Grants gains a project-bound benefit-cost workbench with annual Build/No Build
inputs, current program methods, source and data-gap tracking, quantity helpers,
separate saved model comparisons, element results, sensitivity, immutable
versions and recoverable saves. The analysis package includes a formula workbook,
annual data, full JSON and a PDF/HTML method report. Apply
`20261016000001_bca_workbench_versions.sql` after the earlier migrations.
This is supporting analysis, not native Cal-B/C parity or agency acceptance.
See the [workbench guide](docs/ops/BCA_WORKBENCH.md) for use and limits.

Internal staff-generation work adds exact request HTTP recovery and an explicit
preparation queue with stage identity, worker leases, interruption recovery and
original completion seals. Apply
`20261015000012_engagement_synthesis_preparation_queue.sql` after the earlier
unreleased migrations, followed by
`20261015000013_engagement_synthesis_request_discovery.sql` for staff request
history and `20261015000014_engagement_synthesis_preparation_recovery.sql`
for retained worker outcomes that finish after lease expiry. A superseded token,
cancelled request or revoked requester still cannot finish. Staff can browse saved requests from each saved campaign source,
including stages, original authors and cancellation status. The preparation
worker supports explicit queued jobs; browser creation/preparation controls
remain unfinished. Preparation grants no provider execution or spending authority.

Transient unavailable synthesis proposal, review and approval reads now use
bounded authenticated GET retries. Write recovery remains separate; exhausted
reads keep an explicit unavailable state.

The unreleased Analysis UI now includes discovery and inspection of saved thematic
proposals, an explicit replacement preview and exact import recovery. Imported
reviews display their original machine evidence and uncertainty. Apply
`20261015000011_engagement_synthesis_thematic_discovery.sql` for private saved-source
browsing. Component and native checks are recorded in the
[UI work record](docs/reviews/2026-10-02-thematic-ui/PROGRESS.md); full QA and identified
browser acceptance remain pending. This supersedes the import-control gap in the
backend checkpoint below without closing complete M9b or model-quality evidence.

Source task serialization now fixes source-field order so identical identifiers
produce the same retained plan regardless of caller object insertion order.
Approval-history refresh clears recovered read failures while preserving
unconfirmed save errors and exact retry requests.

Internal thematic import now creates an exact-parent staff draft from the original
selected proposal. It retains machine authorship, citations and uncertainty,
replays imported history, preserves prior approvals and recovers lost replies.
Additive migration `20261015000010_engagement_synthesis_thematic_import.sql` extends review custody. The connected Analysis
import controls and browser acceptance remain unfinished. See the
[import evidence](docs/reviews/2026-10-01-context-history/THEMATIC_IMPORT.md).

Internal thematic history now reconstructs the complete selected proposal under
current staff permission after earlier requesters depart or cancel their work.
Original task, dispatch and capture checks preserve incomplete states and machine
authorship. Fresh execution still requires its own authority. No new migration is
required. [History evidence](docs/reviews/2026-10-01-context-history/THEMATIC_HISTORY.md)
records the boundary; explicit staff import and the connected Analysis workflow
remain unfinished.

Internal thematic execution now supports `--all-tasks --thematic` for one explicit
authorization. Its saved schedule includes the final proposal, preserves original
attempts, stops at unresolved predecessors and recovers observed output without
new provider calls. Recovery also preserves and checks complete temporary
schedules left before rename. No additional migration is required. [Scheduling evidence](docs/reviews/2026-10-01-context-history/THEMATIC_SCHEDULER.md)
records the current boundary; derived proposal history and staff import remain
unfinished. This supersedes the automatic-scheduling gap in the earlier execution
checkpoint below.

Internal thematic execution now supports an explicitly authorized frame or final
proposal task, exact original-response custody and recovery without a second
provider call. Apply `20261015000009_engagement_synthesis_thematic_execution.sql`
before using `--task-index INTEGER --thematic` with an authorization. Automatic
thematic scheduling, derived proposal history and staff import remain unfinished.
[Execution evidence and limits](docs/reviews/2026-10-01-context-history/THEMATIC_EXECUTION.md)
record the current boundary. Earlier checkpoint notes below retain their dated
scope; this execution increment supersedes their unfinished single-task execution
statements.

Internal thematic staging now retains exact evidence frames with bounded batches,
recoverable retries and a separate final proposal reference. Preparation replays
original inputs; cancellation stops fresh writes while preserving exact recovery.
Apply `20261015000008_engagement_synthesis_thematic_plans.sql` before using these
internal worker commands. Staging grants no provider execution permission.
[Evidence and limits](docs/reviews/2026-10-01-context-history/THEMATIC_STAGING.md)
retain the unfinished execution, proposal-storage and staff-import work.

Independent review corrections tighten Storage object paths, artifact upload
roles and exact Planner Agent approval fields. Retained invalid native-provider
results finish without authorizing a replacement call. Agent profile creation
refuses to overwrite a profile saved after approval preparation.

Apply `20261015000001_measure_period_fund_integrity.sql` and
`20261015000002_security_artifact_storage_writes.sql` before deploying these
corrections. Financial children now enforce their period/fund/workspace parent.
Existing mismatches are preserved and flagged for reconciliation, with no
automatic reassignment or deletion. See the
[correction record](docs/reviews/2026-10-01-independent-fixes/FINANCE_AND_READS.md).

Recipient rounding stays nonnegative. OWP histories and generated project
evidence read through capped responses or refuse an incomplete result. The
dashboard reads project submittals through their actual project relationship.

Public portal retries request a fresh page and no longer claim an unverified
submission receipt. Malformed authentication destinations return to the local
dashboard. Current ACS numeric overlays retain missing-value provenance; zero
income and missing income use different fills. Legacy saved counts and aggregate
Census classifications retain their existing interpretation.

The optional ActivitySim HTTP wrapper now requires a token and operator-owned
bundle/output roots. Request-level execution configuration is refused; follow
its updated deployment guide. County cancellation terminates its owned POSIX
process group with bounded waits. A successor observation matcher refuses
unproven directional comparisons on bidirectional links. Frozen studies and
published metrics remain unchanged. These corrections do not claim full
engine recovery or new scientific validation.

Internal synthesis preparation now retains a new staff request and its chosen
historical context inputs. Exact retries preserve original bytes after
cancellation, and current staff can inspect earlier work after its author leaves.
Thematic worker execution, machine-proposal storage and staff import remain
unfinished. Apply `20261015000003_engagement_synthesis_thematic_requests.sql` and
`20261015000004_engagement_synthesis_thematic_choices.sql` before using these
internal commands. These migrations add private tables and preserve existing
records. [Verification](docs/reviews/2026-10-01-context-history/THEMATIC_INPUTS.md)
records the checks and remaining limits.

The internal thematic worker reader now reconstructs a chosen historical input
under the new requester's current access. It checks the original source,
selection anchors, provider captures and pinned context hashes. Cancelled or
departed earlier authors retain their original attribution. Apply
`20261015000005_engagement_synthesis_thematic_preparation.sql` for its named
service authorization commands. Durable input seals and thematic execution remain
unfinished. [Preparation checks](docs/reviews/2026-10-01-context-history/THEMATIC_PREPARATION.md)
record this boundary.

The internal thematic worker can retain each reconstructed contribution's exact
original output and input bindings. Recovery reads and exact retries preserve
custody after cancellation; fresh writes still require current preparation
authority. Staff history remains available after the earlier author leaves.
Apply `20261015000006_engagement_synthesis_thematic_inputs.sql` before using these
commands. This additive private table is not a whole-source seal or execution
grant. [Custody checks](docs/reviews/2026-10-01-context-history/THEMATIC_CUSTODY.md)
record the evidence and remaining work.

The internal thematic worker can now seal the complete retained input set. Native
checks compare every original item and survey-answer identifier, reject missing
or substituted inputs, and bind the exact proof and output hashes in a fixed
order. Bounded reads support interrupted preparation; exact seal retries remain
recoverable after cancellation. Apply
`20261015000007_engagement_synthesis_thematic_input_seals.sql` before using these
commands. Execution, proposal storage and staff import remain unfinished.
[Complete-source custody checks](docs/reviews/2026-10-01-context-history/THEMATIC_SEAL.md)
record the evidence and limitations.

The internal thematic preparer now reuses verified immutable source and parent
records within one request. Each contribution still reconstructs its original
context, rechecks current authority and reaches the native input writer.
Cancellation and uncertain acknowledgements retain their existing behavior.
No new migration is required. [Shared preparation checks](docs/reviews/2026-10-01-context-history/THEMATIC_SHARED_PREPARATION.md)
record the evidence; thematic execution and staff import remain unfinished.

The internal thematic reader now reconstructs every chosen context under its
complete-source seal, compares exact retained proofs and original outputs, and
rechecks current access before returning proposal inputs. Original note text and
uncertainty remain attached to each contribution. No new migration is required.
[Proposal input checks](docs/reviews/2026-10-01-context-history/THEMATIC_PROPOSAL_INPUTS.md)
record the evidence and limits. Task execution and staff import remain unfinished.

Internal thematic planning now frames original evidence under a separate frozen
recipe and replays checked responses before creating an unreviewed proposal.
Explicit byte ceilings preserve incomplete work without clipping source records
or uncertainty. No new migration is required. [Continuation checks](docs/reviews/2026-10-01-context-history/THEMATIC_CONTINUATION.md)
record the evidence; native execution and staff import remain unfinished.

## 0.66.0 (2026-09-30)

[Verification](docs/reviews/2026-09-30-synthesis-generation/CONTEXT_CLI_RELEASE.md) records release scope and candidate checks. [Publication](docs/reviews/2026-09-30-synthesis-generation/CONTEXT_CLI_PUBLICATION.md) records final checks, tagging and local handoff.

Internal synthesis readers join selected attempts to their original provider
responses, task records and execution receipts. Current campaign staff can inspect
retained choices after cancellation or the original requester's departure, using
their own authenticated access. Explicit sequence anchors preserve earlier choices.
These reads do not renew execution permission or make provider calls. Apply
`20261014000036_engagement_synthesis_generation_history.sql` before using the
new authenticated history command.

Context preparation binds every retained source record and selected result to a
fixed dependency inventory. It preserves complete original source parts, selected
observations, citations and uncertainty through bounded frames, including reply
cycles and unavailable parent references. Dependency records do not inflate
participant counts. Incomplete results stay incomplete.

The internal context-request command retains the new staff actor and exact parent,
selection, result and content bindings. Cancellation and exact acknowledgement
recovery preserve the original request. The service reconstructs these bindings
from authenticated retained history and refuses incomplete inputs. Apply
`20261014000037_engagement_synthesis_context_requests.sql` before using it.

Context staging retains original frame text, ordered prefixes and completion seals.
Interrupted acknowledgements resume the same plan. A private frame table preserves
escaped Unicode strings that PostgreSQL cannot decode into normal JSON fields.
Cancellation prevents new storage while preserving exact retries. Apply
`20261014000038_engagement_synthesis_context_plans.sql` before using this service.
A storage seal establishes byte custody, without authorizing a provider call.

Internal context execution reconstructs every retained source frame and selected
predecessor response before claiming the next task. It preserves cumulative notes
and uncertainty and stops when the complete task exceeds its configured byte
limit. The shared worker records context mode in its private journal, dispatches
each attempt once and recovers original responses after interrupted
acknowledgements. An unknown dispatch remains unobserved. Apply
`20261014000039_engagement_synthesis_context_execution.sql` before using these
commands. Its private immutable table retains exact dynamic task bytes and
predecessor references. Native authorization checks current access, provider
configuration, resource limits and the complete selected predecessor chain.

The local worker now accepts `--context` with `--all-tasks` or `--task-index`.
It saves the dependent task schedule before processing, respects grant limits and
reuses the same single-task journals. An unobserved dispatch stops the schedule
before any successor. Saved output custody can recover after cancellation or
access loss. The CLI reports scheduled tasks that remain unprocessed. Exit 0
establishes output custody for the saved schedule, without establishing a valid
interpretation. See the [runbook](openplan/docs/ops/RUNBOOK.md) for commands and
recovery behavior.

Live database tests keep one runner worker even when an inherited worker-count
override requests more. Ordinary tests retain their requested parallelism.

Proposal import and the staff generation interface remain unfinished. Synthetic
provider checks establish custody and recovery, without proving interpretation
quality, representativeness, real provider billing or practitioner usefulness.

## 0.65.0 (2026-09-30)

[Verification](docs/reviews/2026-09-30-synthesis-generation/RELEASE_VERIFICATION.md) records the release scope, engineering checks and publication status.

Pin Next.js and its lint configuration to 16.3.8, which includes the fix for
[GHSA-vcvr-r3jv-pc5j](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j).

Private synthesis execution commands retain explicit resource authorizations,
task claims, one-time dispatch permissions and original output captures. Exact
dispatch retries do not renew permission to call a provider. Repeating an attempted
task requires explicit retry authorization; cancellation and current access or API
changes prevent new dispatch. Late outputs retain their original bytes after
cancellation or access loss, including unusual Unicode strings. These internal
commands support an explicit local worker for one authorized task. Its private
journal retains the same attempt and original response across interruption.
An unknown dispatch outcome makes no replacement call. The staff generation
interface remains unfinished.
The local worker also accepts `--authorization UUID --all-tasks`. It saves the
authorized task list, respects the remaining attempt allowance and reuses the
single-task journals. Uncertain dispatches remain unobserved; they do not trigger
automatic replacement calls. Saved outputs recover after requester access is
revoked. Draining a grant does not establish complete or valid synthesis.
Current-status reads do not extend dispatch permission. Explicit result choices
retain predecessor history and stable sequence-based pagination. Retried or late
outputs do not silently replace a choice; clearing one preserves its source task.
Apply `20261014000035_engagement_synthesis_generation_execution.sql` before
using these execution commands.

Private synthesis plans now retain a versioned recipe, immutable task batches and
completion receipts. Interrupted staging resumes at a verified task boundary;
exact retries preserve the original bytes. Cancellation and revoked requester
access prevent new planning work. Sealing checks the expected task count, byte
total and ordered checksum chain. Plan preparation alone does not authorize
execution. Final consolidation and the staff generation interface remain unfinished.
Apply `20261014000034_engagement_synthesis_generation_plans.sql` before using
these native planning commands.

Private native synthesis requests now retain exact source and saved API revision
references, original request bytes and cancellation receipts. Exact retries recover
the original after a configuration change or cancellation. A cancellation received
before creation prevents late creation. A request alone does not authorize or
dispatch provider calls; execution uses the separate resource authorization above.
Apply `20261014000033_engagement_synthesis_generation_requests.sql` before using
the new native request commands.

Internal preparation for resumable engagement synthesis preserves complete saved
source bytes across verified input frames. It includes every selected contribution
and retains original numeric values, long text and historical definitions.
Complete logical records retain historical relationships and exact numeric tokens
without clipping long contributions. Typed fields preserve complete literal text,
container counts and unambiguous paths for request planning. Bounded segment tasks
and retained result accounting preserve original outputs, exact configuration
revisions and incomplete processing states. The worker above executes an
explicitly authorized task or saved task list. Record/context consolidation and
the complete staff generation workflow remain unfinished.

## 0.64.0 (2026-09-30)

Staff can link an approved synthesis group to a saved response in Engagement
Analysis, inspect retained originals, refresh corrected evidence and withdraw a
link. Interrupted saves retain the exact request. Browser recovery copies keep
unfinished reasons, including text held on screen after storage refusal.

**Database update required before restarting the app:**

- `20261014000029_engagement_synthesis_response_links.sql` adds private retained link events and source membership, complete history and navigation readers, current public-evidence checks, and automatic response withdrawal when linked evidence changes.
- `20261014000030_engagement_decision_synthesis_history.sql` adds versioned private decision captures of retained synthesis history. Earlier packets and exact retries remain unchanged. Private decision previews, saved history and review files now retain the source, staff review, approval and response chain.
- `20261014000031_engagement_decision_resolution_guard.sql` preserves cancellation of unresolved decision requests after the synthesis upgrade. Exact saved receipts remain replayable.
- `20261014000032_application_temporary_schema_order.sql` puts temporary tables after trusted tables for 176 application functions. This closes a demonstrated campaign-access bypass by a native SQL caller with temporary-table privileges. Function bodies and grants remain unchanged.

Apply migrations before building and restarting. No new worker, provider key or
paid service is required. Links do not publish responses or grant agency
approval. Internal PDF, XLSX and ZIP files include the retained chain; public
copies exclude it. Earlier files remain unchanged after correction. Optional
generation and the wider M9b workflow remain open.
The [release verification](docs/reviews/2026-09-27-synthesis-response-links/RELEASE_VERIFICATION.md) records engineering evidence and publication status.

## 0.63.0 (2026-09-27)

Staff can approve an exact saved synthesis revision, withdraw that approval with
a reason, and inspect the private approval history in Engagement Analysis.
Corrections keep their own approval state. Earlier sources, preparation, drafts
and approval evidence remain unchanged. Approval does not publish findings,
establish representative support or grant agency authority.

An interrupted acknowledgement preserves the exact request for retry, including
when a later correction exists. Browser storage failures keep the latest reason
on screen and require preservation before another operation. Recovery across a
reload cannot be guaranteed while storage is unavailable. Concurrent requests
retain one event for an identical command and refuse competing stale commands.

**Database update required before restarting the app:**

- `20261014000028_engagement_synthesis_approvals.sql` adds private append-only approval events and current-staff read/write functions tied to exact retained review versions.

Run `npm exec -- supabase migration up` on the configured local stack, then build
and restart. No new worker, provider key or paid service is required. Agent-origin
approval writes remain refused until the action registry supports them.
Source-to-response/decision links, reviewed synthesis exports and optional
complete resumable AI generation remain unfinished. This release makes no new
planning-usefulness, legal-sufficiency or scientific-accuracy claim.

## 0.62.0 — 2026-09-14

Engagement Analysis now preserves complete selected comments and survey answers,
including their historical definitions, before staff prepare a private synthesis.
Staff can reopen source history, inspect full contribution text, create reviews,
correct wording and group membership with reasons, and inspect earlier versions.
Original source, preparation and revision checksums remain available. Exact saved
requests can be retried after interrupted acknowledgement without creating a
second review. Browser storage failures block transport and keep the newest text
on screen for preservation; unavailable storage cannot guarantee recovery after
leaving or reloading.

The earlier generator is retired because it omitted comments beyond 300 and
survey input and could report success after a failed save. Old POST requests now
receive a private, audited HTTP 410 without model or database writes. Earlier
summaries remain read-only with their original counts and explicit coverage
limits. New source preparation begins unassessed; staff drafts do not approve or
publish findings. Optional complete AI generation, exact-output approval,
response/decision linkage and reviewed synthesis exports remain unfinished.

**Database update required before restarting the app:**

- `20261014000025_engagement_synthesis_sources.sql` retains immutable selected sources and staff-only capture/read functions.
- `20261014000026_engagement_synthesis_source_list.sql` provides scoped source history without recapturing current contributions.
- `20261014000027_engagement_synthesis_reviews.sql` retains private reviews and append-only reasoned corrections with exact retry and stale-parent protection.

Run `npm exec -- supabase migration up` on the configured local deployment, then
build and restart. No provider key, paid service or new worker is required for
source preparation and staff review. Desktop/390px engineering journeys, full
QA, shuffled tests, installed isolation and populated-upgrade evidence are
recorded in the release verification; no broader planning or scientific claim
is promoted.

## 0.61.1 — 2026-09-14

Saved consultation reports without a project now load through the report detail
API instead of returning a project lookup error. The response preserves the
report's sections, cited runs and artifact records, with an explicit null project.
Reports that name a project still load it and report genuine lookup failures.
Desktop/390px checks retained original PDF/XLSX/ZIP hashes and denied anonymous
access. **No migrations or worker changes.** Pull, build and restart the app.

## 0.61.0 — 2026-09-14

Saved consultation reports now open with their consultation context, retained
files and permission-scoped title, summary and status editing. Metadata edits
preserve the original file contents and citations.

New internal PDF/XLSX/ZIP snapshots retain the entire consultation's private
decision-link history, including original links, reviewed corrections and
withdrawals. Contribution date, status and category filters do not narrow that
history. Public packets exclude it. Earlier files remain unchanged and disclose
that their old format did not retain this history. Unknown or unreadable formats
remain unknown. Repeated source occurrences retain separate workbook continuation
rows, and exact payload/context bytes remain available in the portable archive.

Stop all Documents export workers for this installation, apply
`20261014000024_engagement_report_decision_history.sql`, then restart the app and
workers from the matching release. An older process can claim a new-format job
and fail it; after upgrading the worker, Retry saved snapshot retains the exact
original request. The additive migration preserves
existing snapshots, including unreadable legacy records. No paid service is
required. Desktop/390px engineering journeys cover original/corrected/withdrawn
downloads, exact retries, old-format files and public exclusion. Final release CI
and publication are recorded separately. It does not establish decision approval, implementation, representative
participation or agency publication authority.

## 0.60.0 — 2026-09-14

Staff can link an engagement response to a saved project decision, retain the
reviewed sources and reason, and correct or withdraw that link while keeping its
original evidence. Interrupted requests retain recovery copies and can be resolved
without deleting saved links or allowing an unsaved request to arrive late.
Decision links stay private and do not approve decisions or publish explanations.

Explicit private/internal contribution flags now restrict public reads, photographs,
translation sources, replies, votes and report selection independently of approval
status. Privacy edits require a current review and retain history while withdrawing
affected staff responses. Previously prepared public files are refused when their
source is no longer publicly available. Staff can download unchanged internal
originals and prepare corrected public PDF/XLSX/ZIP packets. An interrupted export
request recovers the same saved job.

Production builds now give TypeScript subprocesses a 6 GiB heap after a clean CI
build exhausted Node's default allowance. Type checks remain required. Leave
memory for the operating system and other build processes as well.

Apply `20261014000021_engagement_response_decision_links.sql`,
`20261014000022_engagement_decision_request_resolution.sql` and
`20261014000023_engagement_public_copy_privacy.sql` before restarting the app and
workers. These additive migrations preserve existing records. The existing local
Documents export worker prepares report files; no new paid service is required.

Desktop and 390px engineering journeys cover saved originals, public explanations,
privacy changes, actual downloads, photographs and interrupted retries. Internal
report decision lineage remains unfinished. The engagement report detail page
still shows unrelated project/grant panels. There is no new UI privacy toggle;
explicit metadata flags are enforced through existing writes. Earlier snapshot
formats do not acquire missing historical authorization evidence. This release
does not establish planner usefulness, representative participation or legal
publication authority. See the [release evidence](docs/reviews/2026-09-14-m9b-decision-reports/RELEASE_VERIFICATION.md).

## 0.59.0 — 2026-09-14

Engagement translations now recover interrupted work while retaining originals. Staff can save exact
source-bound wording, retain reasons and original versions, review durable
machine output, and recover interrupted writes, generation and resolution
requests. Publication uses the retained output; accepting or withdrawing it
preserves the generation and history records. The old staff write route returns
410 and directs callers to preserve their unsaved wording and reopen the editor.

Public comment translations now use the retained worker queue. Checking an
uncertain request does not create another attempt. A failed attempt needs an
explicit new request, and its predecessor stays retained. Existing valid cached
words remain readable without new generation. The original comment stays visible;
source changes and public-link rotation prevent access through stale requests.
Share settings follow saved publish changes while preserving local drafts, and
Save sends only edited fields. Empty feedback map frames no longer leave a blank
box above the comment list.

Apply these migrations before running the code:
`20261014000010_engagement_translation_commands.sql`,
`20261014000011_engagement_translation_snapshot.sql`,
`20261014000012_engagement_translation_history_receipts.sql`,
`20261014000013_engagement_translation_generation.sql`,
`20261014000014_engagement_translation_generation_reads.sql`,
`20261014000015_engagement_translation_generation_catalog.sql`,
`20261014000016_engagement_translation_retained_publication.sql`,
`20261014000017_engagement_translation_command_activation.sql`,
`20261014000018_engagement_translation_shared_reads.sql`,
`20261014000019_engagement_translation_generation_resolution.sql`, and
`20261014000020_engagement_public_translation_queue.sql`.

Migration 17 enables authenticated staff commands and retires ordinary direct
translation writes. Migration 18 permits concurrent retained reads while keeping
exclusive writes and staff access checks. Migration 19 adds immutable resolution
receipts and blocks late creation retries. Migration 20 adds anonymous public
source authority, private request mapping and atomic public allowance reservations
through the existing worker, without inventing a staff actor.

Desktop and 390px synthetic journeys cover staff and public recovery, retained
output, explicit public retries, link revocation, original history and legacy
cache compatibility. Provider traffic is intercepted locally in those checks.
They establish engineering behavior, not translation quality or agency approval.
Full QA, shuffled tests, isolated RLS, worker checks, populated upgrade and
production-browser acceptance passed. The release record tracks final main CI
and publication separately.

## 0.58.1 — 2026-09-13

The workspace selector stays visible on narrow screens, and its open menu is no
longer clipped by the workspace label. Long workspace names wrap in the menu.
On phones the workspace card occupies its own header row, so invited members
can choose a workspace without widening the browser.

No new database migration is required. The existing 328 migrations through
`20261014000009_engagement_translation_history.sql` remain unchanged. Workspace
membership rules and the selection API are unchanged. This patch does not
include the unfinished translation command or generation workflow.
[Engineering verification](docs/reviews/2026-09-13-workspace-switch-patch/VERIFICATION.md)
records the production browser and isolated release checks.

## 0.58.0 — 2026-09-13

Translation history retains private original, corrected, accepted and withdrawn
wording with its recorded model and author. The editor reads and verifies retained
copies independently of the current fields. Apply
`20261014000009_engagement_translation_history.sql` before using the history reader.

For new model calls, the translation helper preserves supported source text and
refuses incomplete model output. Previously cached translations lack completion
provenance and have not been revalidated by this change. The existing output-token
ceiling remains; long translations may be unavailable rather than being presented
as complete. Atomic translation writes,
source-text custody and durable generation remain in development. Earlier source
words and correction reasons remain unknown unless retained separately.
Publication and final CI are recorded in the translation-custody review.

## 0.57.1 — 2026-09-13

Translation writes now enforce that the workspace, campaign and source field
belong together, including direct authenticated database API requests. Previously,
a writer could combine their own workspace with another campaign's identifiers
and alter that campaign's retained public configuration. Native database
constraints now reject those forged relationships while preserving legitimate
translation corrections and withdrawal.

Apply `20261014000008_engagement_translation_scope.sql` before using this release.
Existing inconsistent translation rows stop migration validation; the upgrade does
not silently delete or reinterpret them. Referenced sources cannot move to a
different campaign. Deleting a source still removes its current translation.

Desktop and 390px journeys exercised original, corrected and withdrawn wording,
lost-response retries and retained original configuration hashes. Full private
translation-version history and durable machine generation remain unfinished;
this patch does not expand language-quality, map or scientific-validation claims.

## 0.57.0 — 2026-09-13

Engagement response saves retain exact retry requests, reject stale corrections,
and record change reasons in private history. Publication queues subscriber updates
for the local email worker. Activity shows complete preparation and delivery
counts, including unknown outcomes, without exposing participant addresses.
Uncertain delivery attempts are not automatically resent. History preserves the
original copy after correction, refreshes after saves and keeps keyboard focus.

Apply these migrations before using the updated editor and local worker:

- `20261014000003_engagement_response_recovery.sql`
- `20261014000004_engagement_delivery_summary.sql`
- `20261014000005_engagement_delivery_authority_locks.sql`
- `20261014000006_engagement_response_rpc_policy_cleanup.sql`
- `20261014000007_engagement_conflicts_without_transaction_retry.sql`

The worker serializes claims with unsubscribe and campaign closure. A message
already claimed may be in flight; provider acceptance does not prove inbox delivery.
Recovery copies remain in the browser tab, which can be lost when that tab closes.
Translation-version history and broader engagement workflow completion remain
unfinished. Source-linked responses are withdrawn when a linked contribution or
its parent changes; private history retains the original copy and withdrawal reason.
Stale save conflicts return promptly through PostgREST, and a successful review
retry clears its previous read-failure warning.

## 0.56.1 — 2026-09-12

Email delivery now requires a saved outbox record. If that save fails, OpenPlan
makes no delivery attempt and tells staff which update emails could not be saved.
It no longer misreports that failure as an empty subscriber list.

Public signup keeps the email address and retry button available when confirmation
preparation or delivery fails. Retrying preserves the subscription, and the
message reflects the recorded delivery outcome. Desktop and 390px journeys cover
write refusal, keyboard retry, confirmation and preserved response history with
a local transport stub. No external email delivery was tested.

No new migration is required. Complete subscriber reads, durable delivery retries,
response-write conflict protection and translation history remain unfinished.

## 0.56.0 — 2026-09-12

Engagement now retains private response copies through corrections, publication
changes and removal. Open **Response history** in the campaign's You said / We did
section to find prior words, recorded actors and source references, including
responses removed from the current list. Reads verify each retained checksum and
revision sequence; unavailable history offers a retry and never appears empty.

Apply `20261014000001_engagement_response_history.sql` and
`20261014000002_engagement_response_history_reader.sql` before running this version.
Existing responses receive a labelled baseline; earlier edits are unknown.
Desktop and 390px journeys covered correction, removal, preserved originals,
failed reads, keyboard recovery and the complete 1,005-response history fixture.

Correction reasons, prevention of stale overwrites, durable write retries and
translation-version history remain unfinished. This increment does not complete
M9b, establish agency usefulness or grant publication/adoption authority.

## 0.55.2 — 2026-09-12

Engagement response lists could silently stop at the database API's 1,000-row
limit. Staff, resident and translation response readers now retrieve a complete,
campaign-scoped snapshot in a stable order. Invalid or failed reads remain errors;
private drafts stay out of the published response list.

Apply `20261013000001_engagement_response_snapshot.sql` before this app. The
additive migration installs a read-only function and preserves caller access rules.
Desktop and 390px browser journeys recovered 1,005 unchanged staff responses and
showed all 1,001 published responses in the resident preview. Interrupted staff
and preview reads showed warnings and recovered without changing saved records.
See [verification](docs/reviews/2026-09-12-m9b-response-snapshot/VERIFICATION.md).

This repairs existing response reads. Retained correction/publication history,
decision links and broader campaign administration remain unfinished. The snapshot
uses database/app memory; it does not establish unlimited campaign size or a
performance benchmark. Final main CI and release publication are recorded separately.

## 0.55.1 — 2026-09-12

A failed staff-response read in Engagement used to look like an empty response
list. The page now says the responses could not be loaded, withholds misleading
counts and offers a retry before edits. A failed retry preserves any responses
already held; a successful retry checks the returned campaign and restores the
saved drafts. No new database migration is needed beyond v0.55.0.

Desktop and 390px journeys create and recover a synthetic draft through the
actual interface while a local proxy interrupts database reads. The original
saved response remains unchanged. See [verification](docs/reviews/2026-09-12-m9b-follow-through/VERIFICATION.md).
Response revision/decision tracking and full campaign administration remain
unfinished. Final QA and exact main CI are recorded separately.

## 0.55.0 — 2026-09-12

The project Planner Agent can now use a saved workspace API destination and its
configured model IDs. Workspace settings retain each configuration revision and
keep credentials separately protected. Select Saved API in the
existing project task, review the destination and shared project record, and
acknowledge any provider charges. A local API worker processes the queued request;
no paid hosting or provider account is created automatically.

Original packets, selected revisions and results survive response loss,
configuration correction and revocation. Cancellation and process interruption
stop publication without automatically retrying generation. A completed worker
journal retries delivery only. Proposed submittals still use the existing exact
approval flow. The native connector also handles killed lock processes without
waiting for an exit event that already occurred.

Apply `20261012000001_workspace_provider_api_revisions.sql` and
`20261012000002_assistant_api_turns.sql` before this app, then run
`npm run worker:provider-api` from `openplan/` with the app's private database and
encryption configuration. See [self hosting](openplan/docs/SELF_HOSTING.md).
The supported protocol is OpenAI-compatible Chat Completions with structured
output. Live provider availability, billing and answer usefulness remain
unmeasured. Desktop and 390px acceptance uses a real local worker/SDK and
synthetic responses; see [verification](docs/reviews/2026-09-12-api-project-ui/VERIFICATION.md).
Broader agent tasks, additional protocols/native account modes and the full v1
scope remain open. Final candidate checks and publication are recorded separately.

## 0.54.0 — 2026-09-12

The existing project task adds an installed OpenCode 1.18.30 Linux connection
using native OpenAI API credentials. The selected provider, account mode and
model remain bound to each saved request. API requests require explicit charge
acknowledgement. OAuth/subscription modes and other OpenCode providers remain
unfinished; the offline catalog does not establish live account access.

Apply `20261011000002_assistant_opencode_connections.sql` before running this app.
It extends the existing provider/account constraints and request-creation lock
checks while preserving prior connections, answers and their composite identity.
No native binary, provider credit or paid service is installed automatically.
Desktop and 390px journeys through the actual native executable cover connection
files, frozen answers, exact retries, approved drafts, cancellation, revocation
and retained history. Native tests use synthetic credentials and local scripted
Responses data; live model availability, billing and usefulness remain unmeasured.
See [verification](docs/reviews/2026-09-10-opencode-native-spike/VERIFICATION.md).
Final commit CI and publication are recorded separately.

The existing Codex adapter also refuses filesystem-root scratch paths and
credential profiles nested inside scratch directories, including symlink aliases.
Normal connector-created scratch directories are unchanged. The catalog test
fixture now uses the Node executable running the suite, fixing a CI-only launch
failure without changing production catalog handling.

## 0.53.0 — 2026-09-10

The existing project task now offers installed Claude Code 2.1.263 on Linux in
addition to Codex and the direct Anthropic API. New connection files bind their
provider and native account mode explicitly; existing Codex files remain readable.
Saved questions, frozen packets, answers, delivery retries and draft-submittal
review use the existing private project workflow. Provider switching clears the
previous connection choice. Claude's native adapter requires subscription sign-in
and an exact model ID; it never substitutes a different provider or billing mode.

Apply `20261011000001_assistant_claude_connections.sql` before running this app.
It extends the existing provider/account checks and adds a foreign key binding
retained requests to the connection's provider and account. Existing rows and the
original connection RPC remain valid. No native binary or paid service is installed.

Claude transport checks use the installed CLI with synthetic OAuth and a local
scripted response server. They do not establish live model quality, availability
or account allowance. Subscription limits apply, and OpenPlan cannot inspect paid
extra-usage settings. Desktop and 390px journeys cover connection downloads, exact retries, saved
answers, approved drafts, cancellation, revocation and private-history retention.
See [verification](docs/reviews/2026-09-10-claude-native-spike/VERIFICATION.md);
final commit CI and publication are recorded separately.
Additional providers, broader grounded tasks and MCP remain roadmap work.

## 0.52.1 — 2026-09-10

Development dependencies now use patched versions of Vitest, filesystem/URL/YAML
parsers, Browserslist and its support data, esbuild, and the component CLI's HTTP
parsers. The complete dependency audit is included in QA, so development-tool
advisories can no longer pass through the production-only audit.

No new migration is required. Install the locked dependencies with `npm ci` and
rebuild. The scoped provider task and all agency/scientific authority boundaries
remain as released in v0.52.0. This is dependency maintenance, not another provider
backend. [Verification](docs/reviews/2026-09-10-development-dependency-patch/VERIFICATION.md)
records dependency changes, challenged audit behavior and applicable checks.

## 0.52.0 — 2026-09-10

Projects now offer a narrow Planner Agent task using installed Codex or a selected
Anthropic API model. It shares the selected project's stored name, summary and
status fields plus the user's question. Answers retain the original source packet
and can propose a draft submittal through the existing approval flow.

Personal computer connections are project-scoped, revocable and time-limited.
The outbound connector uses native authentication and retains completed delivery
for an identical retry. Interrupted execution never automatically generates again.
Saved requests survive reload; cancellation reports the actual retained state.
Account/model changes fail without switching providers or billing modes. API
requests require explicit acknowledgement of provider charges.

Apply `20261010000001_assistant_provider_connections.sql` before the new app.
It adds private connection/request tables, scoped transaction functions and project
history retention guards. Project deletion counts private history without revealing
its contents; the database preserves that history if a deletion bypasses the dialog.
The optional connector requires Linux, Node 24, bubblewrap and standalone Codex 0.154.0.
See [connector setup](workers/planner_agent_connector/README.md).

[Engineering evidence](docs/reviews/2026-09-10-planner-agent-provider-connection/VERIFICATION.md)
covers desktop/390px keyboard journeys, actual native ChatGPT-account answers,
retained retries, cancellation, private access and competing database transactions.
Direct API integration used a local scripted Anthropic transport with no API charges;
it does not establish live Anthropic model quality or availability. Full QA/shuffle,
isolated RLS and worker checks accompany the release. Final main CI and the populated
previous-release upgrade are inspected before tagging.

Broader chat, additional native/API backends, MCP clients, full assignments and
professional usefulness remain unfinished. This increment does not change agency
authority, prescribed forms, automatic reminders or scientific validation claims.

## 0.51.0 — 2026-09-10

Approved project submittals now retain their exact approved request and original
creation receipt. Planner Agent Activity can check a saved result after an
interrupted response or explicitly resume the same unexpired consent. Concurrent
retries return the same submittal. The recovery card shows the original project
name, status and type even after a later manual status change.

Apply `20261009000001_assistant_submittal_receipts.sql` before running this version.
It extends the existing receipt constraint and adds service-only read and submittal
transaction functions. Historical rows remain unchanged. Earlier approvals without
retained context cannot be resumed; inspect existing work before reviewing a new
request. Manual project-record controls retain their existing behavior.

[Engineering verification](docs/reviews/2026-09-10-agent-submittal-receipts/VERIFICATION.md)
records full QA/shuffle, isolated RLS, rollback/concurrency/connection-loss checks,
workers, retained pre-upgrade records and desktop/390px keyboard browser recovery.
Final main CI and the populated previous-release upgrade are checked before tagging.

The action still creates only a submittal on an existing project. It does not assign
staff, submit anything to an agency, add an external agent identity or provider
adapter, supply prescribed forms, or change scientific validation claims.

## 0.50.0 — 2026-09-10

Approved Planner Agent HOLD decisions now retain their exact request and a durable
result receipt. Planner Agent Activity can check the original result after an
interrupted response or explicitly resume unchanged, unexpired consent. The HOLD,
its receipt and approval consumption commit together; concurrent retries return
the same decision. Other actions retain their existing recovery limits.

Apply `20261008000001_assistant_hold_receipts.sql` before running this version.
It adds retained context and result columns plus service-only transaction/read
functions; historical audit rows remain unchanged. Older approvals without the
exact request cannot be resumed through the recovery screen.

[Engineering verification](docs/reviews/2026-09-10-agent-hold-receipts/VERIFICATION.md)
includes desktop/390px keyboard recovery, concurrent requests, database connection
loss, retained pre-upgrade consent and isolated RLS. Questions typed while context
is loading also remain intact. Final main CI is checked before tagging.

No external agent identity, delegated
assignment, provider adapter, prescribed agency form or scientific validation is
claimed by this increment.

## 0.49.4 — 2026-09-10

Development release. [Verification](docs/reviews/2026-09-10-explicit-agent-consent/VERIFICATION.md)
records the engineering checks and remaining limits. No new database migration.

- Retain explicit Planner Agent approval on actions whose tier makes approval
  optional. Validate consent before creating a report or generating an artifact.
- Record RTP artifact actions with their verified consent. Preserve completed
  report results when separate audit persistence throws.
- Add download links to each retained RTP report artifact, including older versions.
  Keep history within narrow screens, space financial table columns and improve
  heading/card breaks in printed packets.
- Require separate explicit approvals for packet-record creation and artifact
  generation. Existing quick links without separate approval keep their behavior.

## 0.49.3 — 2026-09-10

[Verification](docs/reviews/2026-09-10-write-outcome-truth/VERIFICATION.md)
records the engineering checks and remaining limits. No new database migration.

- Keep the RTP planning-period form open for unconfirmed saves, and keep saved
  period controls within the page at narrow widths.
- Stop claiming creation when measure, RTP or VMT-determination inserts return
  no confirmed result. Ask users to check saved state before retrying.
- Distinguish explicit zero-row database responses from ambiguous or multiple-row
  singular-response errors, preserving established update/delete refusals.
- Require a matching `next dev` launch process before accepting an unstamped
  local listener as live source during browser verification.

## 0.49.2 — 2026-09-10

Development release. [Verification](docs/reviews/2026-09-10-assistant-audit-outcomes/VERIFICATION.md)
records the tested outcomes and remaining boundaries. No new database migration.

- Stop marking a rejected stage-gate decision as a successful Planner Agent
  action. Missing decision responses no longer claim a saved decision.
- Preserve an action's original result when its separate audit request throws.
  Failed audit persistence remains an operator warning; this does not provide
  durable execution receipts or automatic recovery of missing audit rows.

## 0.49.1 — 2026-09-10

Development release. [Verification](docs/reviews/2026-09-10-planner-action-followup/VERIFICATION.md)
records browser acceptance, checks and remaining limits. No new database migration.

- Keep Planner Agent actions marked completed when their request succeeds but a
  later context read or follow-up fails. Both quick links and approved chat
  proposals retain a warning instead of presenting the successful write as failed.
- Offer a context-only refresh that does not execute the completed action again.
  Unfinished follow-up requests remain explicit; launched background jobs still
  need their own result checks.
- Keep Planner Agent status/history in the scrollable conversation so recovery
  and Send remain reachable. Isolate RTP report previews so exported document
  styles cannot change the surrounding application layout.
- This repairs browser follow-up handling. It does not establish server-side
  exactly-once execution, durable assignments or complete provider choice.

## 0.49.0 — 2026-09-10

Development release. [Recovery evidence](docs/reviews/2026-09-09-owp-full-recovery/VERIFICATION.md)
records completed checks and remaining limits. No new database migration.

- Add `npm run ops:restore-drill -- --full-archive` for complete database and
  Storage recovery between fresh, matching local Supabase stacks. Preserve database
  ownership, grants and settings, Auth identities, original approval history,
  sequence positions and file bytes. Keep the target bootstrap database intact.
- Independently reconstruct overlapping OWP cycles before and after recovery,
  including unpaid claims, outstanding commitments, refunds and corrected
  carryover without duplicating costs. Restore checks use synthetic records;
  prescribed agency forms and real bank/eligibility verification remain separate.
- Fix Documents hiding the download link for reports retained as inline HTML.
  It now offers the existing private report download route; missing or malformed
  content does not acquire a download link. Stack the date filters so both remain
  visible in narrow library columns.
- Run the full archive drill and repeatable failure probes in the Restore Drill
  workflow. External worker files, protected configuration, custom roles, hosted
  topology and production cutover remain outside this bounded recovery procedure.

## 0.48.0 — 2026-09-09

Development release. [Engineering evidence](docs/reviews/2026-09-09-v048-release/VERIFICATION.md) covers saved OWP reconciliation, closure, refund matching and multiple successor allocations. No human review or finance sign-off is required for this release.

- Split unfinished OWP work among adopted successor elements and funds, or combine old elements in a successor. Saved reconciliation retains each allocation, original approval and correction history without copying expenses. Combined source/successor funding limits include earlier approved mappings. Apply `work_program_multi_carryover` (`20261007000001`). Independent two-cycle reconstruction and exact restore remain open.

- Match outgoing OWP refunds to existing approved payments, preserving unknown, partial and excess refund balances. Receipt/refund conflicts and over-allocation across approved baselines are refused by physical entry identity, including after correction. Matched late refunds remain protected by period closure. Apply `work_program_refund_matches` (`20261006000001`). Payment direction is a reviewer decision with evidence; this does not verify a bank transfer or add a cost.

- Close an OWP accounting period against its current approved reconciliation, with retained authority/reason and authorized reopening. Closed dates, linked claims and matched receipts reject later changes; a later reporting period can proceed. Open balances remain open. Apply `work_program_period_closure` (`20261005000001`) after the reconciliation migration. Browser and final CI acceptance are recorded with the implementation evidence.

- OWP closeout now retains private reconciliation drafts, approval evidence and reopening history. Match receipts to current claims, assess commitments/refunds and map approved carryover to exact adopted successor work and funding without copying costs. Unresolved balances stay visible. This records human review; prescribed forms and agency usefulness remain unfinished. Apply `work_program_closeout_reconciliation` (`20261004000001`) before using it.

- Begin OWP closeout review from an issued management report: inspect the retained baseline, corrected claim requests, unresolved settlement and unfinished work, and save a private JSON review with its source records. This preparatory review does not approve carryover, settle obligations or close a cycle.

## 0.47.0 — 2026-09-09

Development release. [Engineering verification and limits](docs/reviews/2026-09-09-v047-release/VERIFICATION.md) cover local operation, retained file downloads and upgrade from v0.46.0.

- Review contract remaining work, staff calendars and shared capacity; retain forecasts, PM responses, settlement and closeout with their original baselines and source evidence. Scoped consultant invoices, agency billing direction and accounting reconciliation keep cost, fee, cash and reimbursement separate.
- Prepare OWP reimbursement supporting packets from issued reports, reviewed eligibility and balanced fund/match shares. Return and correction retain earlier packets and reserve each physical source against duplicate claims. Private PDF/XLSX files remain in Documents with retained checksums.
- Retain exact pending commands across interrupted saves and run long calculations in resumable local workers. Start `npm run worker:contract-calculations` for forecasts, response comparisons, accounting imports and closeout; `npm run worker:document-exports` prepares retained files.
- Record invoice currency explicitly. Missing legacy currency, unassessed capacity and overlapping holds remain unknown. Closed consultant assignments preserve invoice access. The measured forecast case covers 200 tasks, 100 staff and 731 days; this is not an unlimited-history or simultaneous-load claim.
- Desktop Control shows the running demo commit beside freshly checked GitHub main. Update to main backs up and upgrades the identified local demo database, then promotes a prepared build while retaining the previous build.
- Human agency PM and independent finance acceptance remain outstanding. Supporting packets do not establish prescribed agency-form compatibility, eligibility or external authority. Automatic reminder installation/delivery remains pending; the proposed notification constraint replacement is excluded. Full OWP year-end closeout/carryover is next under M2d.4. Model validation and the other core roadmap obligations remain open.

Apply these 28 additive migrations before running the new application. The release contains 307 migrations through `20261003000001`; original issued files and historical formats remain retained.

- [contract_master_authorization](openplan/supabase/migrations/20260912000001_contract_master_authorization.sql)
- [contract_scoped_access](openplan/supabase/migrations/20260912000002_contract_scoped_access.sql)
- [received_consultant_invoices](openplan/supabase/migrations/20260912000003_received_consultant_invoices.sql)
- [contract_accounting_reconciliation](openplan/supabase/migrations/20260912000004_contract_accounting_reconciliation.sql)
- [legacy_order_authorization](openplan/supabase/migrations/20260912000005_legacy_order_authorization.sql)
- [contract_delivery](openplan/supabase/migrations/20260913000001_contract_delivery.sql)
- [contract_management_responses](openplan/supabase/migrations/20260914000001_contract_management_responses.sql)
- [contract_settlement_closeout](openplan/supabase/migrations/20260915000001_contract_settlement_closeout.sql)
- [contract_management_reports](openplan/supabase/migrations/20260915000002_contract_management_reports.sql)
- [contract_closeout_relationships](openplan/supabase/migrations/20260915000003_contract_closeout_relationships.sql)
- [contract_calculation_jobs](openplan/supabase/migrations/20260916000001_contract_calculation_jobs.sql)
- [contract_staff_schedule_integrity](openplan/supabase/migrations/20260917000001_contract_staff_schedule_integrity.sql)
- [contract_mutable_source_cutoffs](openplan/supabase/migrations/20260918000001_contract_mutable_source_cutoffs.sql)
- [contract_pm_proposal_inputs](openplan/supabase/migrations/20260919000001_contract_pm_proposal_inputs.sql)
- [contract_pending_reviews](openplan/supabase/migrations/20260920000001_contract_pending_reviews.sql)
- [contract_indexed_source_files](openplan/supabase/migrations/20260921000001_contract_indexed_source_files.sql)
- [contract_billing_direction](openplan/supabase/migrations/20260922000001_contract_billing_direction.sql)
- [contract_forecast_billing_custody](openplan/supabase/migrations/20260923000001_contract_forecast_billing_custody.sql)
- [contract_staff_import_visibility](openplan/supabase/migrations/20260924000001_contract_staff_import_visibility.sql)
- [contract_export_source_receipts](openplan/supabase/migrations/20260925000001_contract_export_source_receipts.sql)
- [contract_participant_and_accounting_work](openplan/supabase/migrations/20260926000001_contract_participant_and_accounting_work.sql)
- [contract_participant_caller_view](openplan/supabase/migrations/20260927000001_contract_participant_caller_view.sql)
- [contract_completed_review_dates](openplan/supabase/migrations/20260928000001_contract_completed_review_dates.sql)
- [contract_source_visibility_receipts](openplan/supabase/migrations/20260929000001_contract_source_visibility_receipts.sql)
- [contract_participant_closed_state](openplan/supabase/migrations/20260930000001_contract_participant_closed_state.sql)
- [contract_forecast_evidence_envelope](openplan/supabase/migrations/20261001000001_contract_forecast_evidence_envelope.sql)
- [contract_delivery_read_cost](openplan/supabase/migrations/20261002000001_contract_delivery_read_cost.sql)
- [work_program_reimbursement](openplan/supabase/migrations/20261003000001_work_program_reimbursement.sql)

## 0.46.0 — 2026-09-08

- Reconcile a planning contract from Projects or the existing engagement register.
  Retain original and amended approved scope, fee, internal budgets, task/staff
  allocations, deliverables and agreed deadlines. Proposals do not raise approved
  budgets. Assigned tasks connect to My Work.
- Enter and import source time, costs and documented opening balances without an
  OWP. Keep effective cost/billing rates, split allocations, private member time,
  corrections and shared-source identity. Incurred cost, commitments, gross fee,
  retention, documented payments and credits stay distinct.
- Issue private dated PDF/XLSX management snapshots through Documents. Remaining
  estimates and source coverage control actual-plus-remaining cost. Prior reports,
  agreement files and original CSVs are retained.
- Correct the legacy cross-project time attribution gap and stop treating client
  billing plus direct spending as project cost. Legacy net receivables retain
  their payment meaning; gross-fee drawdown is explicit.
- Internal management only. Scheduling, accounting replacement, funder forms,
  contract closeout and practitioner usefulness remain open. M11 is not complete.
  See [operator guidance](docs/ops/CONTRACT_RECONCILIATION.md) and
  [engineering evidence](docs/reviews/2026-09-07-contract-reconciliation/VERIFICATION.md).

Apply these additive migrations before starting the updated application:

- `20260911000001_contract_reconciliation.sql`: `contract_reconciliation`
- `20260911000002_contract_billing.sql`: `contract_billing`
- `20260911000003_contract_documents.sql`: `contract_documents`
- `20260911000004_contract_imports.sql`: `contract_imports`
- `20260911000005_contract_relationships.sql`: `contract_relationships`
- `20260911000006_contract_staff_assignments.sql`: `contract_staff_assignments`
- `20260911000007_contract_evidence.sql`: `contract_evidence`
- `20260911000008_contract_source_deletions.sql`: `contract_source_deletions`

## 0.45.0 — 2026-09-07

- Administer an OWP reporting period from Programs or My Work. Record agency time
  without a client contract, map existing contract time/expenses, preview CSV
  imports and retain documented opening balances.
- Separate incurred costs, commitments, billed amounts, payments and dated
  remaining-work estimates. Owners/admins approve effective cost rates and source
  valuations; members enter and correct their own draft time.
- Review, return, issue and correct internal PDF/XLSX management reports through
  the Documents worker. Each issued snapshot retains its adopted baseline,
  source cutoff, original valuations and correction history. Later amendments
  leave earlier files unchanged. Private costs are restricted in APIs, SQL,
  Documents and storage.
- Internal management only: funder forms, claim eligibility, payroll/accounting
  replacement, scheduling and closeout remain future work. M11a and M2d.3 remain
  partial; no scientific claim or historical partial journey is promoted.
- Candidate acceptance and release status: [reporting evidence](docs/reviews/2026-09-07-owp-reporting/IMPLEMENTATION.md).
- Additive migrations: `work_program_actuals`, `work_program_reporting`, `work_program_report_exports`.

## 0.44.0 — 2026-09-07

Development release under Nathaniel's revised [release policy](docs/product/DEVELOPMENT_RELEASE_POLICY.md).
The September 6 full campaign remains nine passes and three partial outcomes.
Safety treatment/cost/benefit work, credible model forecasts and complete visible
model-evidence explanations remain incomplete. The distributed-loading candidate
stays retired and scientifically inconclusive; no model default or validation
claim is promoted.

- OpenPlan Control now opens on a compact Demo tab, with separate Development
  and Diagnostics tabs and a persistent activity pane. The updater preserves
  tracked symbolic links, fixing its self-created dirty-checkout failure, and
  retains a build log and failure reason. Existing update recovery remains.
- Routine development releases use relevant engineering and workflow checks.
  The complete twelve-journey assessment and strategy-review age no longer
  freeze unrelated improvements. Evidence-integrity checks remain required.
- Hosted deployment is deferred. Automatic Vercel Git deployments are disabled,
  scheduled hosted health polling is removed, and pilot preflight skips hosted
  checks without configured targets. Local operation requires no Vercel account.

- OWP review development adds exact-version reviewer assignments, return/resubmit,
  separately documented adoption and authority, amendment baselines and retained
  review packets. It requires additive migrations
  [work_program_review](openplan/supabase/migrations/20260909000001_work_program_review.sql) and
  [work_program_review_packets](openplan/supabase/migrations/20260909000002_work_program_review_packets.sql)
  before application and Documents worker updates. Historical preparation records
  gain no approval or spending authority.

- Engagement workflow development retains campaign definitions, retry receipts and
  private moderation history, and adds queued PDF/XLSX/ZIP review files through the
  existing Documents worker and Reports. Engineering verification is recorded in the dated engagement review; human
  usability and comparative superiority remain unproved.
- Engagement requires these additive migrations before application and worker updates:
  [engagement_record_custody](openplan/supabase/migrations/20260908000001_engagement_record_custody.sql),
  [engagement_configuration_versions](openplan/supabase/migrations/20260908000002_engagement_configuration_versions.sql),
  [engagement_public_copy_guards](openplan/supabase/migrations/20260908000003_engagement_public_copy_guards.sql),
  [engagement_report_jobs](openplan/supabase/migrations/20260908000004_engagement_report_jobs.sql),
  [engagement_report_delivery](openplan/supabase/migrations/20260908000005_engagement_report_delivery.sql),
  [engagement_survey_receipts](openplan/supabase/migrations/20260908000006_engagement_survey_receipts.sql),
  [engagement_setup_reuse](openplan/supabase/migrations/20260908000007_engagement_setup_reuse.sql),
  [engagement_export_access_paths](openplan/supabase/migrations/20260908000008_engagement_export_access_paths.sql),
  [engagement_bundle_access](openplan/supabase/migrations/20260908000009_engagement_bundle_access.sql),
  [engagement_review_intent](openplan/supabase/migrations/20260908000010_engagement_review_intent.sql),
  [engagement_campaign_configuration_scope](openplan/supabase/migrations/20260908000011_engagement_campaign_configuration_scope.sql).
  Historical contributions without a retained configuration remain explicitly unavailable.
  Campaign PDF rendering uses installed Chrome to preserve multilingual text and maps.

- OWP preparation development adds immutable extraction versions, structured funding,
  staffing and match calculations, draft recovery, and retained revision-specific
  HTML/PDF/XLSX rendering in the Documents worker. Engineering acceptance is still
  in progress; no adoption, spending authorization or release pass is claimed.
- Apply these additive migrations before the updated application/worker:
  [document_extraction_recovery](openplan/supabase/migrations/20260907000001_document_extraction_recovery.sql),
  [work_program_extraction_versions](openplan/supabase/migrations/20260907000002_work_program_extraction_versions.sql),
  [work_program_preparation_references](openplan/supabase/migrations/20260907000003_work_program_preparation_references.sql),
  [work_program_export_custody](openplan/supabase/migrations/20260907000004_work_program_export_custody.sql),
  [work_program_recovery_forward_repair](openplan/supabase/migrations/20260907000005_work_program_recovery_forward_repair.sql), and
  [document_extraction_cancel](openplan/supabase/migrations/20260907000006_document_extraction_cancel.sql).
  The forward repair supports a development stack that applied the first four
  versions before their final function corrections. Original files, old revisions
  and existing search chunks remain retained. The Documents bucket additionally
  accepts private generated HTML files.
- Local `db:sync` now verifies that the app and migration target name the same
  Supabase origin, using Next.js environment precedence. Set
  `OPENPLAN_SUPABASE_WORKDIR` when operating an isolated local stack.

- Programs now has an initial OWP/UPWP preparation editor: retain predecessor PDFs,
  review page references, propose continuing work and budgets, save revisions and
  export a draft PDF/XLSX for independent preparation review. This does not complete agency-wide
  reconciliation, adoption or the full OWP lifecycle. Browser downloads remain
  blocked in the local acceptance profile; see the September 6 handoff evidence.
- Before running the preparation editor, apply additive migrations
  [program_work_program_preparation](openplan/supabase/migrations/20260906000001_program_work_program_preparation.sql) and
  [program_work_program_source_snapshot](openplan/supabase/migrations/20260906000002_program_work_program_source_snapshot.sql). The second captures
  each revision's source inventory. Also apply
  [program_work_program_conflict_response](openplan/supabase/migrations/20260906000003_program_work_program_conflict_response.sql)
  so stale saves return a conflict instead of triggering PostgREST transaction retries. Early development revisions without that
  inventory retain readable text; save a new revision for PDF/XLSX export.
- The aerial roadmap now includes an ODX comparison and WaypointMap mission/controller
  workflow reference, with DJI Mini 4 Pro identified by Nathaniel. Processing speed,
  quality and controller transfer are separate tests; no engine replacement is claimed.

- First-week browser checks use a locked local MCP launcher that avoids script
  injection from iframe-reference normalization. Console errors still fail the
  gate. Run `npm ci` in `qa-harness/` before running these checks.

- Links inside report previews now open the actual project or source page instead
  of trying to load it inside the scriptless preview. Frozen report files and
  sandbox protections are unchanged; no migration is needed.

- The run's screening explanation now converts stored trip shares to percentages
  and uses the same interpretation as the adjacent zone-resolution panel. It no
  longer displays 29.7% as 0.3% or assumes missing advice supports link comparison.
  Stored results and scientific thresholds are unchanged; no migration is needed.

- Older model-evidence panels now save attachments without disrupting subsequent
  downloads or model navigation. Comparable-observation files show their exact
  filenames and frozen hashes beside the controls. Existing scientific records
  are unchanged. Acceptance runs no longer treat a stopped agent's early report
  and zero exit code as proof of completion.

- Reports retain overlong draft text and explain the existing title and summary
  limits before saving. Packet generation now waits for a successful save of
  edits and evidence choices instead of producing the older version after a
  failed save. Existing artifacts are unchanged; no migration is needed.

- Project study-area changes now use the latest successful input. Uploading a
  boundary after choosing a county no longer silently saves the county instead,
  and a later drawing or clear replaces an older upload. No migration is needed.

- Project evidence archives no longer require a linked plan or exactly one report
  PDF. Missing prerequisites remain explicit. Submitting an archive for governed
  approval still requires the exact linked plan, one current PDF, and the existing
  evidence, freshness, and authorization checks. No migration is needed.

- Printable Safety street context now preserves geographic proportions instead
  of stretching each axis to fill the page. Screen and report drawings disclose
  their approximate local projection and omit unsuitable scale bars. Existing
  report artifacts are unchanged.

- Work-queue warnings no longer infer that a failed crash-data pull means no
  evidence exists for its study area. They preserve failed-pull counts and
  direct users to review completed acquisitions in Safety.

- Safety and report displays no longer treat crash-file update timestamps as
  coverage cutoffs. Apply `20260905000003_crash_resource_update_provenance.sql`
  (`crash_resource_update_provenance`) before deploying. It allows file-update
  metadata without a coverage date while preserving genuine date/provenance
  pairs. File identities and update dates remain source metadata; older
  acquisitions are interpreted without rewriting stored evidence.

- Safety repeat acquisitions now retain separate crash and person records. Apply
  `20260905000002_safety_acquisition_custody.sql` (`safety_acquisition_custody`)
  before deploying. Existing rows
  remain intact; missing historical membership is not reconstructed from newer
  pulls. Unreconciled acquisition counts and exports are withheld.

**Migration required.** `20260905000001_portfolio_unknown_price_year.sql`
(`portfolio_unknown_price_year`) lets reviewed CSV and workbook imports retain
an unknown cost price year. The importer no longer supplies the current year
when the source has none. Blank years remain unknown, with a visible warning;
amounts and source links are preserved. Existing estimates are not rewritten.
Review price-year defaults from earlier imports before relying on those costs;
stored metadata cannot establish whether an older default was verified.

**Migration required.** `20260904000001_persist_fars_crashes.sql`,
`persist_fars_crashes`, allows
national FARS fatal-crash acquisitions to be saved and attached to project
reports. It changes the source constraint without deleting crash records.
FARS does not establish all-severity or serious-injury totals. Safety clears
previous-area evidence when the study area changes, and reports withhold
legacy summary prose that contradicts their recorded source limitations.

Saved land-use plan content can now be edited from the plan workbench.

Unsourced land-use legal descriptors no longer show a source-review date.
Model agreement maps now use the worker's exact rounding without widening the
validation tolerance. Stored model artifacts download as files rather than
opening raw JSON in a separate browser tab.

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying. Migrations
`20260831000001_distributed_work_loading_custody.sql` and
`20260831000002_distributed_work_loading_custody_guards.sql`
(`distributed_work_loading_custody` and
`distributed_work_loading_custody_guards`) add
service-role-only, append-only custody for each exact distributed work-loading
input, assignment-blind audit, and post-output development comparison. The
second migration makes incomplete scientific metadata and non-conserved demand
fail closed; a rejected transaction leaves none of its three artifacts behind.

The seven-county development instrument now uses exact 2023 Census LODES 8.4
home-to-work relationships to distribute only source-covered work-trip
endpoints. Non-work trips retain their prior loading. Cross-boundary,
unavailable, suppressed, explicit-zero, unmapped, unroutable, and missing-pair
states remain separate; no point, gateway, runtime, or jurisdiction cap is
introduced. AequilibraE and ActivitySim preserve their own work totals and stay
separate. The checkpoint remains `inconclusive`; it changes no model default
and makes no calibration, California-completeness, nationwide-validation, or
v1-readiness claim.

The Models page exposes the exact input, pre-output audit, comparison, hashes,
and development gate for each county and method. Reports, assistant evidence,
and project evidence bundles carry the same custody when a run is attached.
Method downloads now include geography and method in their filenames.

Corridor GeoJSON exports now state their exact layer inventory and CRS, and
workbook users can inspect every parsed mapping row before choosing a sheet.
Public engagement no longer reports a honeypot-filtered submission as received.

## 0.43.0 — 2026-08-28

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying. Migration
`20260828000005_structural_demand_diagnosis_custody.sql`
(`structural_demand_diagnosis_custody`) adds service-role-only, append-only
custody for each exact pre-output structural audit and its separate post-output
diagnosis. Members may read records in their workspace; changed hashes,
cross-workspace records, updates, deletions, and mutation of bound artifacts are
refused. A failed transaction leaves the run visibly scientifically unchecked.

The seven registered development counties now have fourteen separate demand and
network-loading diagnoses. Each records productions and attractions, source and
LODES gaps, distance and intrazonal shares, conservation and unreachable demand,
all boundary crossings before gateway caps, dropped and paired crossings,
external-volume and through-share evidence, components, connectors, restrictions,
facility coverage, and loadable versus structurally unreachable links before any
assignment output is opened. Post-output records retain loaded, unloaded,
unreachable, excluded, ambiguous, unsupported, and missing-output observations.

LODES remains home-to-work job-location evidence, not all-purpose or vehicle-trip
evidence. Its vintage and role stay unknown where the frozen package does not
prove them; non-work through travel stays unsupported. AequilibraE and
ActivitySim keep their exact internal matrices, raw values, differences, and
ratios separate while sharing the frozen network and external layer. This is a
structural coverage diagnosis, not calibration or improved accuracy. All
fourteen outcomes remain `inconclusive`; California and nationwide modeling
capability remain `partial`.

## 0.42.0 — 2026-08-28

**No migration required.** Pull and deploy after the normal backup and upgrade
rehearsal. The database high-water mark remains
`20260828000004_comparable_observation_v2_custody.sql`.

Workspace setup and project pages now answer “Can OpenPlan do this here?” from
one versioned readiness registry before a planner relies on a result. The first
release slice covers five existing jobs across California, Oregon, and Puerto
Rico. Each answer carries applicability, honest limitations, official source
pages where applicable, exact local evidence paths and SHA-256 hashes, and a
download of the complete registry-bound response. Unknown or multistate places
remain unassessed; a failed geography read is shown as unreadable rather than
laundered into absence.

The same five-job payload and full registry hash flow into generated reports,
assistant grounding, and immutable project evidence bundles. Direct California
crash and grant adapters, the federal grant adapter, and the Oregon adapter are
hash-bound so code drift invalidates the release gate. Oregon and Puerto Rico do
not inherit California law or sources. This is a coverage and handoff release,
not a claim that every state works, that California is complete, or that either
travel model is accurate.

## 0.41.0 — 2026-08-28

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying. Migration
`20260828000004_comparable_observation_v2_custody.sql`
(`comparable_observation_v2_custody`) binds the exact observation input,
pre-volume match audit, comparison basis, assessment, and diagnosis in one
service-role-only transaction. Members may read their workspace records;
custody rows and all five bound artifacts reject mutation and deletion. A
failed transaction leaves the visible run `scientifically unchecked`.

The seven-county development instrument now separates physical sites from
station/direction/lane/year series and retains every exact source measurement.
The US adapter decodes TMAS signed WGS84 coordinates, direction, and lane codes,
and preserves HPMS route, LRS limits, facility facts, and complete LineString or
MultiLineString sections. Country and source selection remain registry-owned.

Matching now uses point-to-full-line distance and section overlap or
full-geometry distance within the registry's 2,000-metre boundary. Direction,
facility, and route/name support must leave one unique link, one explicit
bidirectional link, or one supported carriageway pair. Ties and proximity-only
candidates remain ambiguous; unavailable, unsupported, excluded, unresolved,
genuine-network-absence, missing-output, and unloaded records remain visible.

Rules v5 proves the existing representative peak-hour `0.10` expansion chain
but names the quantity **synthetic expanded daily traffic, not AADT**. It treats
vehicles and PCE as equivalent only when the exact assignment profile records
`class_pce = 1`. Raw residuals, zero and negative observations, source intervals
where present, and empty or unloaded output states are retained. Because no
use-specific acceptance rule was frozen, the scientific outcome remains
`inconclusive`.

The Models page keeps the v0.40 diagnosis as history and adds authenticated,
hash-verified downloads for the v0.41 observation package, match audit, input
bundle, basis, assessment, and fourteen separate county/method diagnoses. The
same custody and hashes flow into model reports, assistant evidence, and project
evidence bundles. This repairs the validation instrument; it does not calibrate
either method, select a candidate, change model defaults, define a threshold,
or open a holdout. California and nationwide modeling capability remain
`partial`.

## 0.40.0 — 2026-08-28

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migration
`20260828000003_model_validation_structural_diagnosis_custody.sql`
(`model_validation_structural_diagnosis_custody`) adds append-only custody for
one exact structural-diagnosis artifact bound to the same workspace, run,
inconclusive assessment, and assessment hash. Members may read it; only the
service role may create it; custody rows and bound artifacts reject mutation
and deletion.

OpenPlan now publishes the assignment-blind structural diagnosis of the frozen
v0.39 seven-county instrument. The diagnosis measures missing usable
coordinates, full-link versus centroid distance, candidate counts, name and
facility evidence, ambiguous lineage, exclusions, and genuine network absence
without opening model output or changing a match. Only after all seven frozen
readiness gates pass does it inspect loaded, zero-volume unloaded, and absent
output rows and compare AequilibraE with ActivitySim on identical frozen links.
Raw method values, differences, and ratios remain separate; there is no average,
ranking, winner, calibration, new threshold, or opened acceptance holdout.

Every county/method artifact uses
`openplan.model-validation-structural-diagnosis.v1` and binds the exact release
source, preregistration, network, observation package, match audit, model
output, comparison basis, assignment profile, and existing assessment. The
evidence ledger keeps model year, day/period, direction, vehicle/PCE basis,
population vintage, and coefficients `unknown` when the frozen artifacts do
not prove them.

The existing Models assessment panel now explains “Why this is inconclusive,”
shows the full diagnosis hash, and downloads the exact artifact. The same hash,
findings, unknown facts, and unchanged scientific outcome travel into cited
reports, assistant evidence, and project evidence bundles. First-week job 11
now requires that visible diagnosis journey. The Models landing page also shows
the completed frozen study and provides authenticated, hash-bearing downloads
of the exact study result, report, and fourteen county/method diagnosis files.
California and nationwide model validation remain `partial`.

## 0.39.0 — 2026-08-28

OpenPlan now has a frozen seven-county development validation instrument. Each
county preserves one exact polygon, subdivision set, national and state source
attempt, observation package, network, and assignment-blind match audit. The
pre-volume audit cannot read model volumes and binds the exact network,
observations, preregistration, and matcher version before either baseline is
evaluated.

The sealed runner refused to reveal any model output until all seven county
packages passed custody. It then reused each county's exact network,
observation package, and match audit for unchanged AequilibraE and ActivitySim
runs. Both methods remain separate. Unproved model year, day basis,
coefficients, population vintage, and acceptance rule remain `unknown`.

All fourteen county/method assessments are scientifically `inconclusive`.
There was no frozen use-specific acceptance rule and no decisive fully
comparable observation. Two counties had no matched links; several matched
links were unloaded; and raw diagnostic error varied sharply where a
comparison was possible. These findings did not change defaults, calibrate a
candidate, open an acceptance holdout, or support a California or nationwide
accuracy claim.

The existing Models assessment now shows the frozen network, observation
package, and pre-volume audit hashes beside the comparison-basis and model
output hashes. California and nationwide capability remain `partial`.

## 0.38.1 — 2026-08-28

The California instrument-readiness test now resolves its script import from
the test file's location. This fixes the modeling-script CI job when it runs
each suite from `scripts/modeling/tests`; v0.38.0's product behavior and data
contracts are unchanged.

## 0.38.0 — 2026-08-28

**Migrations required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migrations
`20260828000001_model_validation_assessment_custody.sql`
(`model_validation_assessment_custody`) and
`20260828000002_validation_custody_fail_closed.sql`
(`validation_custody_fail_closed`) add append-only rules-v4 validation custody,
exact artifact and hash binding, member-scoped reads, service-only transactional
recording, immutable bound artifacts, and exact-polygon subdivision resolution.
The second migration makes every metadata comparison fail closed when a field is
missing and applies that correction to databases that received the first
migration during release verification.

Observed traffic and model output now have separate versioned contracts for the
observation, comparison basis, and assessment. The shared rules-v4 core refuses
scientific claims until year/day/period, direction/carriageway, and vehicle/PCE
bases are proven comparable. It preserves raw residuals and APE, uses intervals
only when a source or preregistered authority supplies them, limits decisive
metrics to Grade A/B evidence, retains Grade C diagnostics and Grade D/unloaded
coverage, resolves duplicate lineage once, and keeps build forecasts
inconclusive against base-year counts. Rules 1–3 rows remain unchanged and are
identified as legacy point-count diagnostics.

The source registry now asks for every state and national adapter intersecting
the exact project polygon. It distinguishes unsupported, unresolved, source
unavailable, and supported-but-empty states. A complete 2024 FHWA TMAS adapter
preserves exact archive bytes and hashes; HPMS keeps unsupported method, QA, and
uncertainty fields unknown. Caltrans adjacent-section values remain separate
unless route/LRS evidence selects a side.

Planners can inspect scientific outcome, basis mismatches, coverage, grade,
partition, planning use, and hashes on the model Validation surface and in
cited reports, assistant context, and project evidence bundles. The exact input
bundle, comparison basis, and assessment are downloadable artifacts. A custody
failure remains visible as `validation evidence write failed` and the
calculation is scientifically unchecked.

First-week job 11 covers the visible signed-in baseline assessment and evidence
download journey. The seven-county California development instrument readiness
study honestly stopped at zero ready counties: existing method pairs share the
network, but not the observation package, and their match audits were not frozen
before modeled volumes. No model outputs were opened, no method was selected or
averaged, and California and nationwide validation remain partial.

## 0.37.0 — 2026-08-27

**Migrations required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migrations
`20260826000004_governed_decision_packages.sql`
(`governed_decision_packages`),
`20260826000005_decision_package_creator_submission.sql`
(`decision_package_creator_submission`),
`20260826000006_decision_package_approver_membership_visibility.sql`
(`decision_package_approver_membership_visibility`), and
`20260826000007_scenario_model_link_cascade_delete.sql`
(`scenario_model_link_cascade_delete`), followed by the release-corrective
`20260827000001_model_truth_completion.sql`
(`model_truth_completion`),
`20260827000002_governed_decision_enforcement.sql`
(`governed_decision_enforcement`), and
`20260827000003_evidence_dependency_freshness.sql`
(`evidence_dependency_freshness`), add append-only package
submissions and decisions, exact ready-bundle hash checks, assigned-approver
authority, My Work review queues, and the live-RLS role lookup needed to assign
a different owner or admin. The corrective work completes exact guided-model
custody, adds database gates for complete current manifests and one disposition
per exact hash, verifies stored private bundle bytes in the submission and
approval routes, preserves the canonical receipt bytes covered by its SHA-256,
and marks packages stale when dependent evidence changes. A stale package can
still be returned, but it cannot be approved.

Migration `20260826000007_scenario_model_link_cascade_delete.sql` also preserves
direct immutability for exact guided-model run links while allowing their
containing scenario, project, or workspace to perform its declared parent
cascade. The earlier trigger refused both paths and could block normal tenant
cleanup.

Guided project comparison now binds exactly four completed assignment outputs:
baseline and build from AequilibraE, and baseline and build from ActivitySim.
Each track selects its deterministic latest artifact, records the exact artifact
hash plus shared network and assignment digests, retains current build
assumptions, and requires a track-matched claim decision. Bound snapshots,
deltas, artifacts, and decisions are immutable. Missing or unavailable
ActivitySim assignment evidence remains explicitly behavioral-demand or
prototype evidence; OpenPlan does not promote it to an assigned-volume result.

Project evidence bundles now use the backward-compatible
`project_evidence_manifest.v2` contract. A governed package binds one project,
one selected linked-plan revision, and exactly one current board/report PDF to
the frozen ZIP. Every manifest entry carries the shared evidence descriptor:
source, dates, observed/modeled status, claim tier, uncertainty, limits,
revision, checksum, and stable evidence ID. Known report and model numeric
artifacts without adequate point-of-use provenance make the package
unapprovable.

The GeoPackage includes project-scoped observed crash/KSI points and geometry
only from approved public comments in campaigns with a live public page. It
excludes comment text, submitter identity, moderation notes, and private
records. Its
`openplan_layer_status` table carries the same evidence descriptor and labels
each expected layer `included`, `unavailable`, `reference_only`, or
`not_selected`; absent data never reads as zero. The renderer accepts exact
supplied AequilibraE links, ActivitySim links, and land-use designations as
separate layers. Current bundle generation does not yet supply those upstream
geometries, so it marks those layers unavailable instead of inferring or
combining them; exact model artifacts remain separate bundle files.

Evidence descriptors are validated when runtime records are read and again at
freeze. Generated entries bind their checksum, retrieval time, and revision to
the exact source or rendered bytes, and the terminal bundle records the
authenticated generator. The review dialog auto-selects a sole linked plan,
lists every remaining freeze blocker, and prior-bundle history exposes the full
copyable manifest SHA-256 beside the already-full bundle and receipt hashes.

Members may prepare and submit a ready package. Its assigned approver must be a
different owner/admin from both creator and submitter. That person approves or
returns it from My Work; a return requires a reason and a new-hash replacement.
The immutable receipt preserves the original bundle SHA-256. Approval does not
publish the package, assert statutory adoption, or validate a model. A later
project revision preserves historical custody while marking the package stale
for current use.

My Work remains scoped to one active workspace. When a caller-specific pending
review or returned package waits in another workspace, a caller-RLS probe names
that fact and offers a direct membership-checked switch instead of presenting
an apparently empty queue.

## 0.36.1 — 2026-08-26

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migration
`20260826000003_model_truth_correction.sql` (`model_truth_correction`) adds immutable links from a guided
comparison snapshot to its exact four model runs and output hashes, plus a
project study-area readiness check against usable Census tracts.

Guided modeling no longer treats a successful status or ActivitySim preflight
as assigned-volume evidence. Completion requires verified baseline and build
link-volume artifacts from AequilibraE and ActivitySim, current build
assumptions, and claim decisions attached to those exact project runs.
Unrelated county validation and generic, stale, archived, wrong-project, or
unbound comparison snapshots cannot complete the sequence.

Project model launches now stop with an explicit repair state when the stored
project geometry is missing, invalid, outside every usable Census tract, or
cannot be read. OpenPlan does not infer replacement geography. ActivitySim
assignment checks are recorded as behavioral-demand evidence, separately from
the AequilibraE assignment decision. The direction check now also refuses a
roadmap whose recorded current release differs from the application version.

## 0.36.0 — 2026-08-26

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migration
`20260826000002_project_evidence_bundles.sql`
(`project_evidence_bundles`) adds immutable project evidence-bundle records,
tenant and project scope guards, and the private
`project-evidence-bundles` Storage bucket.

Projects can now download their stored study area, site marker, and cartographic
corridors as a standard GeoPackage for QGIS and other GIS tools. The file carries
an EPSG:4326 manifest that explicitly identifies missing or invalid geometry;
OpenPlan does not repair or invent geometry during export.

The Projects page can also download the active workspace's portfolio as an XLSX
workbook that mirrors the reviewed create-only importer. Project type, status,
delivery phase, cost currency, and price year travel per row; literal text is
never emitted as a spreadsheet formula. A planner still selects the Projects
worksheet and reviews every row, while the exact OpenPlan headers prefill the
column mapping. Place identity, cost provenance, and timestamps remain visible
reference columns; location text does not silently create geography. Exports
fail rather than truncate more than 2,000 rows or invent a missing cost price
year. No migration is required for this slice.

The project's Evidence and documents surface now lets a planner review and
freeze an immutable ZIP handoff. Every bundle carries a canonical manifest,
SHA-256 inventory, project record, current GeoPackage, linked-data provenance,
and linked model source, validation, and claim records. Selected documents use
the same tenant-scoped byte readers as their individual downloads. A stale
project or file revision, missing bytes, path-scope violation, checksum mismatch,
or size violation refuses the entire artifact; viewers may review and download
ready bundles but cannot create one. The synchronous limit is 200 selected
files, 50 MiB per file, and 100 MiB total. Larger known records remain visible
as reference-only evidence.

This is a retained evidence snapshot, not approval, publication, or backup.
Per-plan bundles and GeoPackage layers for crash points, model links,
engagement pins, and land-use designations remain open interoperability work.

## 0.35.0 — 2026-08-26

**Migration required.** Migrations
`20260825000003_safety_road_context_cache.sql` (`safety_road_context_cache`),
`20260825000004_safety_road_context_scope_guard.sql`
(`safety_road_context_scope_guard`) add the service-authored,
workspace-readable road geometry cache used for named Safety concentrations and
tile-free printable street context, plus its cross-workspace scope guard.
`20260826000001_safety_exact_acquisition_screens.sql`
(`safety_exact_acquisition_screens`) adds exact-acquisition concentration and
tract screens so overlapping crash pulls are never summed silently.

OpenPlan now keeps one authenticated navigation rail and one page-specific
primary action. Workspace geography, stage gates, integration keys, team
administration, and deployment health live together on Workspace setup &
health; Overview is the daily attention and next-action page.

Project context now travels through Corridor Analysis, Travel modeling,
Scenarios, Model Validation, Safety, Engagement, Reports, Documents, Grants,
and Aerial Imagery. Creators preselect only a project confirmed inside the
active workspace, invalid or foreign IDs are rejected visibly, and project
readiness links open the exact project-scoped workflow.

Travel modeling is presented as one baseline-versus-build job. A project-scoped
starter creates an empty baseline, build scenario, AequilibraE record, and
separate ActivitySim record without inventing assumptions or results. Both
methods require separate baseline and build jobs. Before a build job, the
planner must enter a non-zero assigned-auto-trip change and name its basis;
changing it makes the previous build result stale. Missing
networks, workers, runs, observed-count checks, unloaded links, comparison
packets, traffic, VMT, and value conclusions remain explicit. Specialist URLs
remain available through the command palette and Help.

Safety can now match KSI concentrations to cached, versioned Census TIGER/Line
road geometry, disclose match quality or unavailable identity, and render a
printable local street-context figure without a paid tile service. National
FARS retrieval uses NHTSA's bounded annual CSV archives and filters the requested
area locally; configured state sources continue to retain their own coverage
limits. Generated project packets carry the named-road context and retain the
imported document that supplied a planning-level cost estimate. A packet whose
supported evidence counts are all zero is labeled an empty draft shell, not
evidence-backed or release-ready. Safety totals now describe one exact crash
acquisition, and planners explicitly select that acquisition before a report
freezes it into a generated packet.

The v1 capability matrix now has a machine-readable, review-expiring registry,
and the product-direction check fails if a required proof dimension disappears
or becomes stale. The nationwide validation program is preregistered in a
frozen, hashed record before candidate calibration. Configured public
application origins now generate absolute canonical and social URLs; an
unconfigured self-host omits unsupported URLs instead of advertising localhost.

## 0.34.0 — 2026-08-25

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migration
`20260825000002_direct_workbook_portfolio_import.sql`
(`direct_workbook_portfolio_import`) backfills v0.33 CSV provenance as worksheet
0/header row 1, adds per-sheet row identity, and adds the versioned atomic
workbook-import transaction. The v0.33 CSV transaction remains available during
rolling deploys.

Projects now reads CSV, XLS, XLSX, and ODS sources directly. A planner can
inspect all worksheets, select several, configure each header and mapping, copy
setup only across exact normalized-header matches, and review one combined
create-only batch in physical sheet and source-row order. No worksheet is
selected automatically.

Formula cells are never recalculated. OpenPlan uses a cached value only after
individual row confirmation; missing or error results remain blocked. The
10 MiB source and 2,000-row limits remain, selected sheets are limited to 256
columns, and compressed XLSX/ODS sources are drained through archive expansion
limits before parsing. Location text remains immutable import provenance and
never sets project geography.

## 0.33.0 — 2026-08-25

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migration
`20260825000001_reviewed_portfolio_import.sql`
(`reviewed_portfolio_import`) adds immutable import batches and row outcomes,
plus a service-role-only transaction that rechecks the planner's current role
and source scope before creating projects.

Projects now accepts a stored CSV of up to 2,000 rows and 10 MiB. The planner
maps columns, reviews every row, and explicitly selects only the projects to
create. Repeated source IDs and invalid rows stay blocked, name matches require
individual confirmation, and a rerun cannot create the same source row twice.
Location text remains source provenance and never becomes verified geography.

CSV is the only parsed spreadsheet format in this release. An original XLS,
XLSX, or ODS workbook can be retained beside the CSV, but OpenPlan does not
parse it yet.

## 0.32.0 — 2026-08-24

**Migration and worker restart required.** Run
`npm exec -- supabase migration up --linked`, restart both modeling workers,
then deploy. Migration
`20260824000006_worker_health_reminder_preferences_and_crash_cutoff.sql`
(`worker_health_reminder_preferences_and_crash_cutoff`)
adds service-role-only modeling-worker heartbeats, workspace reminder
preferences, and optional exact crash-source publication cutoffs.

Deployment and model-run pages now distinguish fresh, stale, absent,
conflicting, and unknown worker capabilities. A stale observation requires a
planner to acknowledge that exact observation before enqueue; it never stops
or cancels work already underway.

My Work now lets owners and admins choose a 1–30 day reminder window and turn
off email digests. In-app reminders always stay on, and missing preference rows
retain the existing seven-day behavior. Scheduler failures remain visible even
when older unread reminders are present.

Safety evidence records an exact source publication cutoff only when the source
publishes one. Corridor scores with missing Census, transit, demographic, or
crash evidence are withheld consistently from the interface, reports,
comparisons, exports, and assistant facts. The underlying arithmetic remains
stored for reproducibility; no unvalidated low/medium/high bands are shown.

## 0.31.0 — 2026-08-24

**Migration and worker restart required.** Run
`npm exec -- supabase migration up --linked`, rebuild the county modeling worker
with `npm run modeling:up`, then deploy the app. Migration
`20260824000005_county_run_worker_lifecycle.sql`
(`county_run_worker_lifecycle`) records queued, running,
cancelling, cancelled, completed, and failed attempts, plus worker heartbeat and
cancellation timestamps.

County-run retries now have separate artifact directories keyed by both the run
and job. Worker callbacks must carry the currently stored job id; delayed
callbacks from an older attempt are refused before run state or artifact
custody changes. Setup failures now produce terminal callbacks, and a planner
can cancel a queued or running attempt without imposing a runtime limit on
legitimate work that takes hours or days. The assistant is explicitly refused
from cancelling model runs.

Operators who enable the county worker must set two different bearer tokens:
`OPENPLAN_COUNTY_ONRAMP_WORKER_TOKEN` authenticates job, status, and cancel
requests, while `OPENPLAN_COUNTY_ONRAMP_CALLBACK_BEARER_TOKEN` authenticates
job-bound callbacks. The local compose service reads the same `.env.local` as
the app.

Recovery no longer assumes a hosted or paid backup product. The new disposable
restore drill backs up representative tenant and evidence records plus a real
private Storage object, restores them into an isolated local stack, verifies
hashes and relationships, and runs live RLS against the restored target. The
upgrade rehearsal now carries evidence custody and Storage metadata across the
previous-release-to-current migration path.

## 0.30.0 — 2026-08-24

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migration
`20260824000004_workspace_stage_gate_template_selection.sql`
(`workspace_stage_gate_template_selection`) records whether a workspace's
stage-gate template was matched from geography, explicitly chosen by a planner,
or applied as the disclosed interim default. Existing rows are left unchanged
and retain legacy reconciliation behavior.

Fresh-workspace legal setup now follows the place the planner selected. A
California workspace automatically binds the registered California stage-gate
pack and recommends the California land-use bundle. A workspace in a state
without a configured bundle keeps the shared federal stage-gate floor and the
neutral land-use workflow, with plain language that neither represents unique
state or local requirements.

Changing or clearing a workspace geography updates only automatically selected
stage gates. A planner's explicit template choice survives later geography
changes, and concurrent edits refuse with a review prompt instead of silently
overwriting that choice. The first-week and dual-model browser harnesses now
wait for hydrated sign-in and tab controls, so a client-side transition is not
misreported as a product failure.

## 0.29.0 — 2026-08-24

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migrations
`20260824000001_safety_ksi_concentrations.sql`,
`20260824000002_safety_ksi_tract_burden.sql`, and
`20260824000003_project_estimated_cost_and_csv_provenance.sql`
(`project_estimated_cost_and_csv_provenance`) add tenant-isolated spatial
screening for observed KSI concentrations (`safety_ksi_concentrations`) and
Census-tract community context (`safety_ksi_tract_burden`), plus a planning-level
project cost with currency, price year, and a linked source document.

Fresh-account testing closed three first-week dead ends: a corridor wizard now
uses the geography submitted on the first click, report packets notice safety
data added after generation, and safety work produces ranked KSI locations with
plainly limited community context. A failed optional screening calculation can
no longer erase crash counts from an otherwise readable packet.

Project candidates can now be reviewed from a CSV attached to the project. A
planner maps the file's columns, chooses one row, and applies its name,
description, cost, currency, and source together. Project setup points corridor
files to the existing Map-tab upload, and a generated PDF is downloadable from
the report's main preview instead of only from the audit history.

Report HTML now uploads with the storage bucket's registered MIME type, so the
engagement-to-report handoff works on a fresh local deployment. The project
cost editor also stays within a phone-width project page instead of forcing its
card and file control off screen.

## 0.28.0 — 2026-08-23

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migration
`20260823000007_land_use_plan_review_reporting.sql`
(`land_use_plan_review_reporting`) adds immutable review
releases and process records, freezes adoption manifests, finalizes GIS feature
hashes, and gives land-use-plan reports their own target types.

### Public review and reporting now complete the land-use-plan workflow

A planner can release an exact frozen draft at a public link, use either an
Engagement campaign or documented external process, freeze the comment outcome,
revise and run another review round, adopt only the latest closed review hash,
and publish a readable plan packet. Closed rounds remain public records. A
mistaken release can be withdrawn without deleting its audit row.

Review and adopted pages display the exact finalized designation-map version.
Only fields the planner selected are public; dense views draw nothing and state
the true intersecting-feature count instead of showing a misleading subset.
The “future land use is not zoning” disclosure remains attached.

Reports now name the land-use plan, render printable frozen plan content or an
implementation-status snapshot, offer JSON provenance, and link back from the
plan workbench. My Work lists dated incomplete process steps and review closing
dates. Required descriptor steps must be completed for that exact version;
optional steps do not lower completion.

The [dated v0.27.0 correction](docs/ops/2026-08-23-v027-land-use-plan-correction.md)
records why that release's end-to-end claim was premature.

## 0.27.0 — 2026-08-23

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. This release adds and then hardens the land-use-plan
schema in five additive migrations:

- `land_use_plans` (`20260823000002`)
- `land_use_plan_policy_compaction` (`20260823000003`)
- `land_use_plan_workspace_cascade` (`20260823000004`)
- `land_use_plan_append_only_cascade` (`20260823000005`)
- `land_use_plan_report_target` (`20260823000006`)

### Land-use plans can now be authored from setup through annual reporting

A planner can start a California general plan, write and organize every
applicable element, connect exact versions of mapped designations and delivery
work, save review and consultation history, freeze the public draft, adopt the
exact reviewed hash, publish the frozen plan, and produce annual implementation
reports. Amendments fork a new working version; adopted content is never edited
in place.

California is the first configured legal source bundle. Other places can use
the neutral workflow with an explicit notice that local legal requirements are
not configured. OpenPlan tracks requirements and evidence but does not certify
legal sufficiency. Confidential tribal-consultation notes and sensitive
locations remain private and are excluded from publication.

## 0.26.0 — 2026-08-23

**Migration required.** Run `npm exec -- supabase migration up --linked`
before deploying the app. Migration
`20260823000001_report_artifact_aerial_preview_mime.sql` adds PNG to the
existing private report-artifact bucket's MIME allowlist without replacing any
locally configured types (`report_artifact_aerial_preview_mime`).

### Held orthophotos can now travel through reports into grant drafts

A planner can explicitly choose one held orthophoto preview on report detail.
Nothing is selected automatically, and report generation does not publish the
image. The generated packet freezes the unchanged PNG together with both
SHA-256 hashes, mission and project identity, capture/custody/freeze dates,
resolution, map bounds, coordinate system, and the mandatory non-survey caveat.

The in-app report preview serves those private bytes only after workspace access
and a fresh size-and-hash custody check. PDF generation embeds the same bytes so
the downloadable packet is self-contained.

Grant narrative evidence reads only the frozen report artifact, never the live
mission or custody record. An altered or unreadable snapshot blocks drafting
instead of silently disappearing, and choosing imagery remains a recorded
planner judgment that the assistant is explicitly refused from making.

## 0.25.0 — 2026-08-23

**No migrations.** Rebuild and restart the self-hosted ODM worker, then deploy
the app. Re-run any mission that the previous self-hosted worker marked
successful without map placement; NodeODM may have returned a 25-byte JSON
error where that worker expected an image.

### Real orthophotos now survive processing and appear on the map

The ODM worker now collects NodeODM's supported `all.zip` export, extracts only
the known deliverables, and renders the browser preview from the real GeoTIFF
with GDAL. It refuses NodeODM's unusual HTTP-200 JSON error response instead of
hashing and storing those bytes as if they were TIFF, PNG, elevation, and point
cloud artifacts.

Selected aerial imagery now includes a **Zoom to preview** control on shared
planning maps. This makes a small mission raster visible instead of leaving it
effectively hidden at the default city or regional scale.

A repeatable local browser smoke processed 16 genuine overlapping photos,
verified the held preview's signed bytes and SHA-256, rendered the raster on the
mission and shared Aerial maps, and proved the shared map canvas changed when
the layer was switched off. Source photos, exact coordinates, and screenshots
remain local.

## 0.24.0 — 2026-08-23

**No migrations.** Pull and deploy. Existing aerial processing jobs and held
previews remain usable; no imagery is switched on automatically.

### Processed aerial imagery can follow the planner's work

A held, georeferenced orthophoto preview can now be shown on authenticated
workspace, safety, project, exploration, and engagement-planning maps. The
same explicit selection follows the planner between those maps in that browser.
The Aerial mission map also offers the switch beside the preview. New previews
start off, and a selection is cleared if its verified custody record disappears.

OpenPlan rechecks workspace and mission ownership, artifact kind and held state,
storage path, SHA-256 custody record, file type, and map placement before it
offers a preview. It creates a short-lived display link only after the planner
selects that exact layer. A failed catalog or image read is disclosed rather
than presented as no imagery, and the layer panel shows the project, capture and
custody dates, hash, source coordinate system, resolution, and orientation-only
caveat.

Resident-facing maps do not receive these private layers. Publishing aerial
imagery to the public remains a separate, explicit workflow that has not been
added in this release.

Aerial mission pages now own their map outright, so the shell map dock no
longer covers the mission's Evidence chain. The browser smoke checks this at
desktop width and checks for horizontal overflow at 390 pixels.

## 0.23.0 — 2026-08-23

**No migrations.** Pull and deploy. Reports generated before this release keep
working, but they do not contain the frozen dual-model evidence described below;
regenerate a report after selecting any corridors that belong in the packet.

### Dual-model agreement now travels into reports and grants

A planner can cite a successful dual-demand run on a report, review its verified
aggregate agreement evidence, and explicitly choose named corridors for the
packet. No corridor is selected automatically. Generated packets freeze both
model volumes, GEH, classification, source run, custody hashes, attribution
scale, and caveats so later grant work does not silently read a changed model
artifact.

Linked grant opportunities now show that frozen report evidence and give the
grant drafting flow one deterministic aggregate fact plus one fact for each
planner-selected corridor. A missing, altered, cross-project, failed, averaged,
or otherwise unverifiable agreement artifact blocks the handoff instead of
quietly disappearing. Every surface states that agreement measures sensitivity
to the demand method, not accuracy; the two model values are never averaged.

## 0.22.0 — 2026-08-23

**No migrations.** Pull and deploy. Existing runs remain readable, but only a
new run can record the expanded observed-count and independent-validation
provenance described below.

### Nationwide count evidence, without a nationwide accuracy claim

OpenPlan can now retrieve eligible road-section AADT from FHWA's public 2024
HPMS spatial dataset anywhere in the United States. A registered state DOT feed
still takes precedence where one is available. The run record preserves the
source, vintage, supported road classes, exclusions, and why a search produced
no usable count; an unsupported class is never displayed as zero traffic.

Alaska, Hawaii, multi-state areas, and study areas crossing the antimeridian use
the same bounds-based source path. HPMS is a nationwide validation floor, not
complete road coverage: lower rural collectors and local roads may have only
summary coverage, and a roadway count may be three to six years old.

### The gateway correction was tested and rejected

A hash-locked study tested one specific change on 32 previously unexamined
counties, split before results into 16 development and 16 untouched holdout
counties. The candidate replaced flat gateway traffic with defensibly matched
observed AADT and lifted the eight-gateway cap only for measured crossings.

It failed the pre-registered adoption rules on both demand methods. On the
holdout half, AequilibraE improved in 5 of 16 counties and ActivitySim in 6 of
16; median county improvement was zero percentage points for both. The pooled
station median error remained 100% for AequilibraE and moved from 100% to 99.84%
for ActivitySim. The matched stations did not change and the accounting guards
passed, so this is a usable negative result rather than a broken run.

**The default model is unchanged.** OpenPlan did not fit regional scalars, lift
the cap for inferred crossings, or select another candidate after seeing the
holdout. The dated protocol, hashes, county-level results, and rejection are in
`docs/modeling/GATEWAY_VOLUME_STUDY_2026-08-23.md`.

### Selection evidence is not accuracy evidence

Both calibration drivers now use one fail-closed acceptance rule: the objective
must improve by the required amount and held-out median APE must not worsen.
The worker and county script can no longer disagree about whether a calibration
step is accepted.

The run page and downloadable provenance document now show observed-count
source, gateway volumes measured versus inferred, baseline versus selected
calibration, and any separate independent validation. The calibration holdout
is labelled as parameter-selection evidence, not accuracy. Only an untouched,
passing validation for that run and a link-capable zone system can earn the
count-backed claim tier; a national average cannot promote an individual run.

## 0.21.0 — 2026-08-22

**Seven migrations. Run them before the new code is serving traffic.**

```
npm exec -- supabase migration up --linked
```

- `…000019` **measure_period_reserve** — the last gap in a public fund's
  arithmetic: what an ordinance holds back before anything is apportioned.
  Without it the measure-fund reserve feature errors against a missing table.
- `…000001` **workspace_gis_workspace_binding** (2026-08-16) — **security.**
  Postgres checks foreign keys with table-owner rights, so a member of one
  workspace could attach version, feature and reference rows to another
  workspace's GIS layer. Composite keys close it. Apply this one promptly.
- `…000001` **kb_search_chunks_extraction_source** (2026-08-17) — carries each
  retrieved passage's extraction source, so text that was read by OCR is
  labelled as such wherever it is quoted into a draft.
- `…000002` **cron_job_heartbeats** — each scheduled job stamps a heartbeat when
  it succeeds, so My Work can say whether reminders are actually running instead
  of inferring it from a secret being set.
- `…000001` **run_artifacts_markdown** (2026-08-20) — adds `text/markdown` to the
  private run-artifacts bucket's allowlist; without it agreement reports register
  as local-only and the run page cannot retrieve them.
- `…000001` **engagement_crash_corroboration** (2026-08-21) — the function behind
  the engagement↔safety panel: what the crash record says about the places
  residents mapped.
- `…000001` **work_notification_recipient_can_mark_read** (2026-08-22) — a
  viewer who is assigned work and reminded of it can now clear the reminder.
  Until this, the restrictive writer gate refused their update and the unread
  badge could only be cleared by a role change. The same migration narrows the
  column grant so a recipient can set only `is_read` and `read_at`, not rewrite
  what the reminder says.

### Traffic models: re-run anything you rely on

**Existing model runs report roughly 27% more traffic than they should.** Two
unit errors were fixed in the trip-based travel model, and a run made before
this change is the wrong one:

- **Person-trips were assigned to the road network as though each were a car.**
  Three people sharing a car are three trips and one car. The model divided by
  nothing, so every road carried about 1.6 times too many vehicles.
- **Walking and cycling trips were put on the road network too.** They now go
  through the same mode-choice model the worker already used.

Measured across five counties against published federal traffic data and against
state traffic counts, holding the road network and the count stations fixed:
modelled traffic fell from **2.29× to 1.67×** the published figure, and the
median error against real traffic counts fell from **97.4% to 78.2%**. Nothing
was tuned to produce that — both changes are corrections to units.

**What you have to do:** re-run any model whose numbers you have quoted or
exported. **You do not have to work out which runs are affected** — open a run's
provenance document and it says whether it counted cars or people, and an
affected one states that its traffic figures are about 1.6 times too high.

The accuracy check against published traffic counts was corrected too, in three
ways that all made the model look better than it was: counts on a divided
highway were compared against one carriageway of two, freeway ramp counts were
graded against the freeways they leave, and a road segment was graded once per
count station on it. A run graded under the old rules now says so rather than
being compared against one graded under the new ones.

**The model is still about 1.67 times high and should not be used for a number
you have to defend.** It says so itself: a run that cannot support a claim
refuses to make it rather than printing a figure anyway.

### Two demand models, one network, no blended answer

OpenPlan can now assign both its trip-based demand and an ActivitySim demand
package to the same retained road network with the same assignment settings.
The run page draws an agreement map: corridors where the methods concur and
where they diverge. It never averages the two outputs. Assignment noise and
loose convergence are shown separately, so a difference caused by the solver
is not described as a behavioral finding.

ActivitySim bundles can use Census PUMS households fitted to the selected study
area instead of households invented from the model's own inputs. The behavioral
coefficients still carry the place where they were estimated; a coefficient set
that has not been independently validated for the run's geography cannot support
a local accuracy claim.

The model now routes measured FHWA through-travel across the national highway
network instead of drawing county-centroid chords. Unrouted flow stays disclosed
and is never replaced with a straight line. Alaska's split geometry and study
areas anywhere in the United States use the same geography front door.

### Calibration is opt-in, held out, and visible

A planner can upload observed traffic counts, see exactly which roads matched,
and ask OpenPlan to fit a run. Counts used for fitting and counts used for the
accuracy check are separated deterministically. Baseline and calibrated results,
road-class errors, convergence, count provenance, and the rules that graded the
run now appear on the run page and in the downloadable funder document.

Calibration still does not make the current model defensible by itself. The
best candidate is selected on held-out counts, and a corridor inherits only the
evidence for its own road class. A national average never promotes an individual
run. Several pre-registered model changes were tested and rejected; the defaults
were left alone when the evidence did not improve.

### Public engagement and safety meet on the map

The resident portal is now map-first, keeps its Spanish path from beginning to
end, and uses the same review-before-submit comment form at all three public
doors. A campaign can page past 1,000 responses. On the planner side, the safety
map places crash history beside the locations residents mapped, and grants can
cite both the corroboration and the places where no comparison was possible.

### Less hunting, fewer dead-end forms

- The dashboard has five planner-chosen figures instead of a fixed summary.
- Project boundaries can come from the files an agency already has, and those
  files can travel with the project into a board packet.
- Starting projects, programs, plan cycles, grants, awards, work plans, and
  flight records now uses short, bounded flows that a planner enters and leaves.
- My Work includes items waiting on a person. An assigned viewer can clear their
  own reminder without being given permission to rewrite it.
- A run in progress shows assignment progress and its live log. A finished run
  says what question it was run to answer.

### Measure funds close their own arithmetic

Measure-fund periods now record reserves explicitly, and retention is withheld
from payment rather than from the amount a subrecipient legitimately claimed.
The oversight statement's remaining exceptions are backed by probes, so adding a
new excuse in prose without making it measurable fails the test suite.

### Safer local operation

- A double-click launcher starts the local product and the control panel reports
  whether the web app, database, workers, and scheduled jobs are actually alive.
- The county worker's non-Docker server no longer listens without authentication
  on every network interface. NodeODM is local-only by default, rejects an image
  whose streamed bytes exceed the limit, and removes partial files after failure.
- Cross-workspace GIS references are rejected in Postgres, cited documents are
  not deleted before the database can refuse the deletion, and the public RTP
  page scopes every related read to its own workspace.
- CI now runs the live row-isolation proof and dynamically discovers every Python
  worker suite. Randomized test order exposed and fixed shared-state failures that
  a fixed order had hidden.

## 0.20.0 — 2026-08-12

**No migrations.** Pull and deploy.

### You can see your map layers now

The page panel used to cover the map almost completely — it is 94% opaque with
a blur behind it, so an uploaded layer was never really visible underneath.
On Safety, Aerial and Corridor Analysis there is now a **Read the map**
button: the page slides away, the map fills the window, and the layer
switches, legend and zoom stay where they are. Press it again or hit Escape to
bring the page back. A layer you upload now turns itself on, draws thicker,
and gets a colour nothing else in your workspace is using — and each layer in
Data Hub has a **Show on the map** link that takes you straight there.

### Small text is readable

Every colour theme now meets the accessibility standard for small text. This
is the colour OpenPlan uses for field hints, empty pages, and — the reason it
matters most — every caveat explaining what a number can and cannot tell you.
Those sentences were the hardest text in the product to read.

### The same number reads the same everywhere

Money was being formatted 44 different ways. Most visibly: the RTP financial
element rounded reimbursement figures that the invoicing register showed to
the cent — **the same records** — so reconciling one against the other gave
two answers. Summary screens may still round, but they now say so and point at
where the exact figure lives. Four screens were formatting money in the
browser's language rather than the fund's currency.

### Errors you can act on

Eleven screens were showing you the database's own error text. You now get a
sentence naming what to do, with the technical detail folded underneath for
whoever runs your deployment. The same for messages that used to name
environment variables and migration numbers at planners who cannot change
them.

### Deleting something asks properly

Every destructive action now uses one in-app confirmation instead of the
browser's grey box — and where OpenPlan knows what depends on the thing you
are deleting, it names those things and offers to archive instead.

### Finding things

Search your documents **by filename** — the old search only read inside
documents, so a file you remembered by name but not by contents was
unfindable. Sort by newest, oldest or name. And every "screening-grade" label
is now a link explaining what that means, what it is safe to conclude, and
what the current error range actually is for the run you are looking at.

### Fixed

- A search term containing a quotation mark could break out of the search and
  change the query. Terms with brackets silently matched nothing.
- Three messages said the wrong thing after a wording pass: a county run's
  quality tier read as though it simply had not been checked yet, a failed
  evidence read claimed no evidence existed, and packets needing regeneration
  were described as overdue, which in OpenPlan means past a real deadline.

## 0.19.0 — 2026-08-12

**Three migrations are required before the app deploys: `20260812000015`,
`20260812000016`, and `20260812000018`.** They add the layer catalogue, the
feature store (PostGIS), and the reference record that refuses to delete a
layer something depends on. All additive.

**Security:** this release upgrades `puppeteer-core` (23 → 25) for
[GHSA-jmr9-qjv8-65gv](https://github.com/advisories/GHSA-jmr9-qjv8-65gv). If
you generate PDFs with Chrome, redeploy rather than waiting.

### Your agency's own map layers

Upload the GIS files your agency already has — bike network, city limits,
zoning, whatever you keep in ArcGIS or QGIS — and turn them on over the map.
GeoJSON, KML, KMZ and zipped shapefiles.

**Old files are the point.** A shapefile in State Plane feet, with a `.prj`
or without one, is what most planning departments actually have. OpenPlan
reads 6,688 coordinate systems and reprojects your file to where it belongs.
When there is no `.prj`, it asks you which system the file is in and records
that **you** said so — permanently distinguishable from a system it read out
of the file, on every screen that shows the layer. If the result lands
somewhere the coordinate system is not used, OpenPlan refuses and tells you
what it expected and what it got, rather than drawing your city in the ocean.

A layer with more features than can be drawn cleanly draws **nothing** and
tells you how many there are, instead of showing you part of your data as if
it were all of it.

Layers appear on the Safety and Aerial maps today. Corridor Analysis draws
its own map and does not show them yet.

### Not in this release, so you know before you try

**Geodatabases (`.gdb`) are not read.** Export to shapefile or GeoJSON from
ArcGIS Pro or QGIS and upload that — OpenPlan says exactly this when you try
one, rather than calling the format unsupported. **Original files are not
kept**: OpenPlan stores the reprojected shapes, so if you pick the wrong
coordinate system, the fix is to upload again and delete the old layer.

## 0.18.0 — 2026-08-12

**Four migrations are required before the app deploys: `20260812000011`
through `20260812000014`.** They add the measure fund, its claims, the
reminder, and the off-the-top records with an atomic allocation function.
All additive and safe against a live database.

### If your agency administers a voter-approved measure

A county or city passes a transportation sales tax or an infrastructure levy;
money arrives every quarter, an ordinance says how it divides, cities and
districts claim against it, and a citizens' oversight committee wants to see
all of it. OpenPlan now runs that fund.

- **Receipts against forecast**, with a balance and the periods that have not
  been reported yet named as unreported — never counted as zero.
- **Your ordinance's own rules**, described rather than coded: percentage
  splits by purpose, return-to-source shares by a basis your agency records
  (population, road miles — whatever the ordinance names), off-the-top
  administration clauses with annual caps, and reserves. OpenPlan never
  supplies a population figure or an expected receipt; every input names
  where your agency got it.
- **Claims from cities and districts** — submitted, reviewed, approved, paid
  — checked against the categories your measure actually funds, with backup
  documents in the document library.
- **An oversight page and an annual statement** a committee can audit: what
  came in, what the ordinance took out first, what was left, and where it
  went. Both reconcile, and where the figures cannot fully close, the reason
  is printed rather than the gap being left to the reader.

Adding a second measure — a different county, a different ordinance, another
state — is a matter of describing it. Nothing about any particular measure is
built into OpenPlan.

### One limitation, stated

If your ordinance holds back a reserve, OpenPlan computes it but does not yet
record the amount held per period, so the subtraction on the oversight page
cannot fully close. The page says so and names a held-back reserve as a
possible cause rather than implying money went missing. Recording reserves
per period is the fix and it needs a future migration.

## 0.17.0 — 2026-08-11

**One migration is required, and the order matters more than usual:
`20260812000010` must be applied BEFORE this code deploys.** It adds a
nullable expenditure-deadline column to funding awards, and this release's
award close-out and project funding panel both ask for that column by name —
so code-first would break those two screens until the migration lands.

**Two money figures were wrong before this release. Read this if you invoice
a funder.**

- **A rejected invoice was counted as money you had claimed.** The register
  said "all non-rejected invoice records" above a total that included the
  rejected ones, and that same total was subtracted from your committed award
  dollars. On our worked example, a rejected $55,000 claim told the agency it
  had **$16,999.50 left to bill when the real figure was $80,999.50**. The
  same over-count reached RTP roll-ups, report snapshots, and what the AI
  assistant believed. Every one of those now excludes rejected claims and
  reports them separately.
- **"Claimed" meant two different things on one screen.** The project funding
  panel counted draft invoices as claimed; the printable form did not. Both
  now come from a single ledger, and drafts are shown separately as drafts.

Nothing in your database was wrong — the arithmetic reading it was. No data
migration is needed for either fix.

### The drawdown ledger

Every award now shows the whole picture in one place: authorized, claimed,
paid, outstanding, retention held, retention still to come, drafts not yet
claimed, rejected, and what authorization remains. An award with no recorded
authorization says so rather than showing $0. An over-claimed award shows a
negative remainder rather than hiding the overrun at zero.

### A reimbursement worksheet you can work from

Download an award's reimbursement packet: your recorded costs, in the shape
the exhibit expects, with the invoice register and the period you chose.
**It is deliberately not a funder's form** — it says on every page that
OpenPlan prepared it from your records and that you must check it against the
exhibit your funder currently publishes. That sentence now survives on
deployments without Chrome, where it previously appeared only on the first
and last pages.

### Lapse dates, before they lapse

Awards can carry an expenditure deadline — the date unspent money goes away —
and the daily reminder names the award, the date, and the amount at risk from
the ledger. Awards created before this release can be given one; previously
the field could only be set at creation.

### Beyond US funders

The reimbursement profile now declares its own currency, and packets name it.
Where no profile declares one, the document says US dollars are OpenPlan's
assumption rather than printing a dollar sign and hoping.

## 0.16.0 — 2026-08-11

**Three migrations are required before the app deploys: `20260812000001`,
`20260812000002`, and `20260812000003`.** They add the collision detail
columns, the people table, and a counting function. All additive and safe
against a live database.

**Read this if you already have crash data.** Two columns change meaning:
killed and injured counts used to be stored as `0` when the source did not
report them, which is indistinguishable from "nobody was hurt." They can now
be empty, and empty is shown as "not reported." Rows imported before this
release keep their zeros — OpenPlan will not rewrite history it cannot
verify. If you need those older rows corrected, re-import the years in
question.

### Collisions you can actually analyze

The safety map used to filter by severity and mode. It now filters by year,
severity, mode, collision type, violation category, lighting, weather, time
of day, and day of week — and clicking a collision shows every field the
source provided, saying plainly which fields it did not. Summary tables sit
beside the map with the coverage and completeness notes attached to the
numbers that depend on them, and **Export** downloads exactly what you are
looking at, filters stated in the file.

The California source (CCRS) publishes seventy-five fields about each
collision. OpenPlan was reading seven of them. It now reads the ones a safety
analysis needs, including the people involved — as role, age band, and
outcome. Names, exact ages, gender, race, licence and vehicle numbers are
never stored, and the AI assistant cannot read the people table at all.

### Crash evidence reaches your plan and your grants

The RTP safety criterion, benefit-cost screening, and grant narratives can
now cite observed collisions instead of asking you to retype counts from
memory. The evidence informs a rating **you** set; OpenPlan never turns
collisions into a priority score on your behalf.

### Ready for states beyond California

Crash severity, collision type, lighting, weather and the rest are now
described in words that mean the same thing anywhere. California's data is
one adapter behind that vocabulary, so adding another state's feed is a
matter of describing it, not rewriting the safety module.

## 0.15.0 — 2026-08-11

**Four migrations are required before the app deploys: `20260811000008`,
`20260811000009`, `20260811000010`, and `20260811000011`.** The first two create
the staging tables that hold what OpenPlan copied out of a plan document and add
one nullable column to four RTP tables recording which transcription a figure
came from. The third widens the document library to accept text recognised from
scans and adds the OCR job tables. The fourth is a fix — see below. All additive
and safe against a live database.

### Fixed: the My Work notification inbox was unreadable on 0.14.0

If you are running 0.14.0, opening **My Work** shows an error where the deadline
reminders should be, and marking one read does nothing. The reminders were
being created correctly by the nightly deadline sweep; the table they live in
was created without the database permission a signed-in person needs to read
it, so the app was refused before its own access rules were ever consulted.

`20260811000011` grants exactly that permission — read, and mark-read, and
nothing else. Reminders stay something only the daily sweep can create and only
you can mark read; nobody, including you, can delete one. No data was lost and
nothing needs re-running: the reminders were there the whole time and appear as
soon as the migration is applied.

**Optional new settings.** `OPENPLAN_RTP_EXTRACTION_MODEL` chooses the model
that reads plan documents (unset uses the strong default — see `.env.example`
for why the cheap one is the wrong economy here). The five
`OPENPLAN_KB_OCR_*` settings enable reading SCANNED plans; without them a
scanned PDF is stored and honestly marked unreadable, and everything else works
unchanged.

### OpenPlan can read last cycle's adopted plan

Upload an adopted RTP and OpenPlan reads it, copying out revenue and cost
lines, performance measures, planning periods, programmed project costs, the
plan's dollar year, and the plan's own policy and goal text — each one with the
page it came from and the sentence it was copied from.

**Nothing enters your plan until you save it**, and saving runs exactly the
same checks as a figure typed by hand. Every proposal is shown beside the
document's own words, and a figure that is not in the words it quotes is thrown
away rather than shown to you: a reading says "41 proposed; 6 dropped because
their figures were not in the text they cited" instead of quietly showing 35.

There is no confidence score anywhere, and no way to accept in bulk. Both are
deliberate.

**The most useful moment is the conflict.** Each proposal is compared — in
OpenPlan, not by the model — against what your plan already records. Same
revenue source, different figure, shown side by side with the page and the
quote. That is how you catch a ledger typed out of a draft the adopted plan
later superseded.

**Provenance follows the figure.** A saved figure names its source document and
page in the app, on your public plan page, and in the body of the board packet
— not in an appendix. Edit the figure afterwards and the chip says the agency
changed it, rather than continuing to cite a page that no longer says that.

Walkthrough: `openplan/docs/READING_AN_ADOPTED_PLAN.md`.

### The plan's own words, copied word for word

Policy, goal and action statements are transcribed verbatim or not at all —
never summarised, never paraphrased, never two statements joined together. They
wait in a staging queue where **you** choose which chapter of your plan each
block belongs in; OpenPlan never guesses that pairing. A chapter's published
text is still only what you write in the chapter editor.

### Scanned plans

Most adopted plans older than a few years are scans with no text in them.
OpenPlan now ships an OCR worker (`workers/ocr_worker/`) that turns them into
citable, page-anchored text. Without it configured, a scanned document says
this deployment has no OCR service — rather than saying scans are unsupported,
which would be untrue.

### Previous plans stay out of the way

Reading prior plans means loading them into the registry, where they live as
archived cycles. The registry now hides archived plans by default and offers
them behind a **Show archived plans** button carrying their count, so a decade
of history does not bury the plan you are writing. A cycle that has had a
document read into it is labelled with how many figures were saved and how many
are still waiting.

Deleting a document that backs saved figures is refused, and the refusal names
the plan and the count.

### No AI assistant can do any of this

Not reading a document, not accepting a figure, not setting one aside, and not
placing a paragraph into a chapter. Every one of those is an HTTP route a
signed-in person calls. The 2026-08-05 refusals covering RTP financial writes
are untouched and stay refused.

## 0.14.0 — 2026-08-11

**Two migrations are required before the app deploys: `20260811000006` and
`20260811000007`.** The first adds one nullable column to four project record
tables; the second creates the reminder table. Both additive and safe against
a live database. **Also new: a scheduled job.** `/api/cron/sweep-deadlines`
runs daily at 13:00 UTC and needs `CRON_SECRET` set, exactly like the two
existing reapers. Without it, nothing breaks — reminders simply never
generate.

### Work has an owner

Deliverables, milestones, submittals, and issues can now be assigned to a
teammate — and reassigned or cleared later from the project board. The old
free-text owner field stays for people outside your workspace (a
subconsultant, an agency contact with no login), and both show side by side.
When someone leaves the workspace, their work says "Unassigned — previously a
member" rather than showing a blank or a name that no longer means anything,
and it surfaces as work that needs picking up.

### My Work

A new daily page: everything assigned to you across every project, projects
blocked at a stage gate, and the workspace's own deadlines — grant decisions,
award obligation dates, invoice windows. Switch between what's assigned to
you, what nobody has picked up, and everything on your projects.

### Deadline reminders

One digest a day per person: what's due within a week and everything already
overdue, in your notification inbox and by email where email is configured.
Running the sweep twice in a day cannot send it twice.

### A portfolio view, and work plans that start full

The projects page opens with a table across every project — phase, budget
burn, next deadline, open assignments. A budget with incomplete spend records
shows "—" instead of a misleading number. And **23 starter work plans** now
ship with OpenPlan, covering transportation practice (corridor study, safety
action plan, active transportation, transit development, long-range plan,
programming cycle, complete streets, travel demand management, freight,
feasibility, grant-funded delivery, environmental review) and land-use
practice (comprehensive plan, specific/area plan, zoning update, housing
needs, annexation, design guidelines, downtown revitalization, parks and open
space, climate and hazard, historic preservation). Pick one, give it a start
date, and the deliverables and milestones land on the project ready to edit.
They are starting points drawn from standard practice, not requirements —
each says so, and none of them names who does the work.

### Fixed

- Linking an invoicing staff record to a teammate has never worked; the
  membership check could only ever see the person making the request. Fixed.

## 0.13.0 — 2026-08-11

**One migration is required before the app deploys: `20260811000005`.** It
widens the knowledge-base document types and adds one column; no existing
data changes. Safe against a live database.

### One place for every file: the Document Library

The Knowledge Base page is now **Documents** — one filterable view of every
file your workspace has uploaded *or produced*: knowledge-base documents,
generated report packets, grant application exports, invoice PDFs, drone
mission photos, and processed aerial products. Filter by where it came from,
which project it belongs to, what kind of file it is, or "citable only."
Every project page gains a **Documents panel** showing that project's
complete file record.

- **Upload more than text**: images, spreadsheets, CAD files, drawings, and
  exhibits now belong in the library. Files without indexed text are marked
  "stored — cannot be cited yet," honestly and by design; they never leak
  into the AI assistant's citation sources. (Text extraction for scans and
  spreadsheets is a planned worker capability; nothing pretends it exists
  yet.)
- **Downloads work everywhere**: uploaded knowledge-base documents are now
  downloadable at all (previously they could be uploaded but never
  retrieved), and every library row links through its module's own
  access-checked download.
- Files stay where their module keeps them — the library is an index with
  each module's own permissions doing the guarding, so a file can never
  appear to someone the module itself wouldn't show it to. Resident-submitted
  engagement photos are deliberately not listed; they stay with the
  moderation tools that understand their approval state.
- The upload size limit is now operator-configurable
  (`OPENPLAN_KB_DOCUMENT_MAX_BYTES`, default 100 MiB).

## 0.12.0 — 2026-08-11

**Three migrations are required before the app deploys: `20260811000002`,
`20260811000003`, and `20260811000004`.** They add the aerial imagery table
and its private storage bucket, georeferencing columns on artifact custody,
and manifest-job support on processing jobs. All additive; safe against a
live database. Nothing about existing missions changes until you use the new
capabilities.

### The drone pipeline is now complete inside OpenPlan

- **Upload your mission photos directly** — no more hosting a ZIP somewhere
  yourself. Photos are stored privately per mission, with camera GPS and
  capture times read from the files and shown honestly (a photo without
  location data says so; nothing is invented). Capture locations appear as
  dots on the mission map.
- **Process without the external service**: a new self-hostable worker
  (`workers/odm_worker`) wraps OpenDroneMap and speaks the same processing
  contract as before. Deployments using the existing external worker change
  nothing; deployments with neither keep the same honest "no worker
  configured" message. Setup is a step-by-step guide with what-success-looks-
  like at every step — including what a worker restart forgets and how
  OpenPlan surfaces it.
- **See the orthomosaic on the mission map.** Processing results now carry
  their map position; the ortho preview renders as a layer over the mission
  area. Results from the older contract (no position data) say plainly that
  no georeference was recorded rather than drawing something wrong.
- Mission photos can be deleted only before processing has been requested —
  after that they are potential evidence under a survey product, and the
  refusal says so.

## 0.11.0 — 2026-08-11

**One migration is required before the app deploys: `20260811000001`.** It
creates one new table, `aerial_flight_plans` (one row per drone mission), and
touches nothing existing. Safe against a live database; without it the flight
planner simply reports that it cannot save yet.

### The Planner Agent can read the evidence

The assistant now has real context in every module — including safety and
aerial, which it previously could not see at all — and five new abilities:
reading a model run's results with every stored caveat quoted verbatim,
explaining why a run carries the claim tier it does and what evidence would
support a higher one, searching Grants.gov live, listing your workspace's
records so you never have to paste an id into chat, and summarizing public
engagement responses (counts and approved excerpts only — never raw
per-resident rows). The agent still cannot create model runs, promote claim
tiers, or write flight plans — those refusals are recorded and enforced by
tests.

### Drone missions you can actually fly

- **Flight planning**: draw or seed a mission area, pick a camera (or use the
  generic default), set your target resolution and overlaps, and OpenPlan
  generates a real survey grid — flight lines, photo points, distance,
  duration, and battery estimates, with every assumption stated on screen.
- **Exports a controller accepts**: DJI WPML (.kmz), Litchi CSV, and generic
  KML. Exports come from the saved, fingerprinted plan — a stale plan refuses
  to export rather than flying old settings. (First DJI Pilot 2 import worth
  checking in the field: the file deliberately omits DJI's drone-model matrix
  rather than hardcode it.)
- **Your processed imagery is downloadable**: orthomosaics, point clouds, and
  elevation models that OpenPlan verified and stored can now be downloaded
  from the processing panel. Artifacts that failed custody say why, in the
  words recorded at the time.
- Missions can start from the Aerial page itself, and project aerial status
  updates the moment a mission is created or changes status.

## 0.10.0 — 2026-08-11

**Two migrations are required before the app deploys: `20260810000002` and
`20260810000003`.** The first adds one nullable, uniquely-indexed text column
to `engagement_campaigns` (printable link names). The second creates a new
table, `engagement_campaign_projects`, with a trigger and a backfill that
copies each campaign's existing lead project into it — safe against a live
database, and existing campaigns behave identically until you use the new
capability. If the app deploys first, campaign pages fall back to lead-project
behavior and say so rather than failing.

### The app finally introduces itself

The left navigation shows its labels and group titles all the time on desktop —
six planner-first groups instead of eighteen unlabeled icons. Modules say the
same name in the nav and on the page ("Corridor Analysis" everywhere, one name
for Model Validation). Command Center folded into Overview; old links redirect.
A new **Help** page describes every module and says plainly which fixes belong
to whoever operates the deployment. Empty pages now say what the module is for
and offer the first step as a button.

### First run starts with the AI key, and can't self-destruct

Setting up a workspace now leads with "Turn on your AI assistant" — with an
honest list of what stays off without a key (the Planner Agent, comment
synthesis, drafting, translation) and a plain statement that OpenPlan itself is
free; the key is your own account with the AI provider. The getting-started
checklist no longer disappears forever the moment you create your first record,
and a permanent "Getting started" button brings it back.

### Public engagement: publish in one flow, preview first, print the link

- One guided publish flow sits at the top of the campaign console — link,
  description, intake decision, go live — ending in the real public URL. No
  more three save buttons at the bottom of a twenty-section page.
- **Preview the resident view before going live**, in any campaign state.
  Residents still cannot see anything until the campaign is Active.
- **Printable link names**: give a campaign an address like
  `/engage/jefferson-street-study` for flyers and posters. It only works while
  the campaign is live; the long secure link keeps working too.
- **Campaign templates**: corridor safety, safe routes to school, long-range
  plan input, and project open house starters — categories and draft survey
  questions a planner reviews and publishes deliberately.
- **One campaign can cover several projects**; each project's page shows the
  campaigns that cover it.
- **Survey answers export** (CSV and JSON), preserving the question wording
  each resident actually saw. Spreadsheet formula injection is neutralized in
  every CSV export.
- A live campaign with submissions waiting and nothing yet approved tells the
  operator that residents currently see an empty feed.

### Work carries across modules

The project follows you into Corridor Analysis and Model Validation instead of
being re-selected; stage-gate evidence is picked from a list instead of pasted
as an id; grant narratives can cite a project's RTP programming status; drone
mission areas can start from the project's own boundary or corridors (with the
buffer width in your control and every transformation disclosed); campaigns
show and edit their RTP attachment; and report and RTP-chapter drafting can
cite documents from the knowledge base with title and page provenance.
Corridor Analysis boundary upload now accepts KML, KMZ, and zipped shapefiles
in addition to GeoJSON.

## 0.9.0 — 2026-08-10

**One migration is required before the app deploys: `20260810000001`.** It adds
two columns to `model_runs` (an integer defaulting to 0 and a nullable text
column); nothing existing changes shape, and it is safe to run against a live
database. If the app deploys first anyway, nothing breaks — relaunching a
failed run simply doesn't record its history until the migration lands, and the
gap is written to the audit log rather than passing silently.

### A run that fails again now says so

Relaunching a failed model run resets the run in place, so a run failing for
the third time used to look exactly like one failing for the first — and the
failure message suggested "re-launch to retry" forever. The relaunch now
preserves the failure count and the last recorded reason before the reset, and
the run card says "failed 3 times with the same recorded reason — relaunching
again without changing something is unlikely to end differently." A cancelled
run is not a failure and is never counted.

### An empty map now says why it is empty

Two surfaces rendered nothing at all when a deployment had no usable Mapbox
key: the community-input map on the public engagement portal (residents
silently lost the map) and the Analysis Studio's map stage (a permanently blank
pane). Both now say the map exists and cannot be drawn, what still works
without it, and which setting (`NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN`, a `pk.`
token) whoever runs the deployment can set. A token that is set but is a
secret `sk.` key is called out as wrong rather than missing.

### The public plan page gets the project map

The read-only plan page a share link opens now carries the same per-cycle
project map the agency sees — every located project, coloured by whether it is
a commitment, illustrative, or a candidate, with the same honest counts for
projects that have no location recorded. Nothing new is exposed: every
property on the map is already published by the project lists on that page.

### Creating an RTP cycle uses the place search

The cycle form now offers the same place search as the rest of OpenPlan
(any US county, city, CDP, or metro): picking a place fills the geography
label and the map pin in one step. Both stay editable, and typing a custom
label still works exactly as before.

### The sketch model's arithmetic is now measured and pinned

Two audit passes sampled the sketch travel model's choice engines and its
population synthesis with deliberate mutations; the survivors are now pinned by
tests. One real fix came out of it: the pipeline had two disagreeing parking
cost models (destination choice and mode choice priced the same zone
differently), now unified — screening results may shift very slightly. Every
expanded sketch KPI also now carries a computed disclosure of how far the
synthetic sample's zone mix drifts from the ACS distribution (0.01% VMT effect
on the benchmark package; the number is computed per run because it grows with
zone count).

## 0.8.0 — 2026-08-07

**Two migrations are required before the app deploys: `20260805000010` and
`20260805000011`.**

The first adds two columns to `census_tracts` and rebuilds the two views over
it. The second adds one column to `engagement_survey_questions`. Both add
nullable or defaulted columns; nothing existing changes shape, and both are safe
to run against a live database.

### A Title VI finding may have under-identified your low-income tracts

**The service-equity comparison divided people below poverty by the wrong
population, and the error only ever pointed one way.**

The count of people below poverty comes from ACS table B17001, whose universe is
*the population for whom poverty status was determined* — which leaves out
anyone living in a prison, a nursing home, military barracks or a college
dormitory. OpenPlan divided that count by the tract's TOTAL population instead.
The total is always the larger number, so the poverty rate was always too low,
and every tract pushed below your adopted threshold moved out of the low-income
group and into the comparison group. That is the direction that makes a
disparity look smaller.

**How big it is, measured against live Census data** (ACS 2023 5-year, 20,033
tracts across California, Texas, Ohio and Oregon):

- about **1 tract in 100** changes side of a typical low-income threshold — 206
  at 20%, 205 at 15%, 153 at 25% — and every one of them in the same direction;
- 255 tracts (1.3%) were understated by more than 5 percentage points;
- the worst cases are university and prison tracts. Tract 41003010602 in
  Corvallis, Oregon is **70.7% below poverty and was reported as 29.5%**.

The equity choropleth had the same fault, which is also why its tract figures
disagreed with the corridor rollup for the same ground.

**What to do:** if you have published a Title VI service-equity finding or a map
showing tract poverty, **reload census tracts for your counties** — the
Workspace geography panel on the dashboard now counts how many of your tracts
predate this fix and offers the reload — then re-run the comparison and compare.
Until you reload, those tracts report **no** poverty rate rather than a wrong
one: they are left out of the low-income comparison, counted, and disclosed
alongside every figure. That is deliberate. A rate divided by the wrong
population is not a smaller error than no rate at all.

The minority share is computed against its own ACS universe now too. That change
corrects the arithmetic and moves no number we could measure: across all 20,033
tracts, the race universe and the total population were identical.

### The Planning Agent can draft a survey question, and cannot ask it

Survey questions now have a **draft** state. The Planning Agent may propose the
wording of a question; it lands in your survey builder marked "Draft — not
public", where nobody outside your workspace can see it, no answer can be
recorded against it, and it is not sent for translation. A person publishes it,
or deletes it.

Nothing about your own questions changes. What you write through the survey
builder is published exactly as it always has been.

### Also in this release

- The Title VI service-equity route had **no tests at all**, while its own code
  claimed its tenant checks were tested. It has them now.
- The `[fact:id]` grounding machinery — which decides whether an AI-drafted
  grant narrative or report is defensible — was measured for the first time. Two
  real gaps were found and closed: small dollar figures and small percentages
  were not being cross-checked against the facts a sentence cited, and a
  malformed stored record could decide which sentences you were told to review.
- Interface copy that showed you the database's name for something now uses
  yours — including the run-calibration checkbox, which named a claim tier one
  way while the run's own badge named it another.
- A dependency advisory (nanoid, GHSA-2v37-7h3g-55p8) is closed.

## 0.7.0 — 2026-08-07

**One migration is required before the app deploys: `20260805000009`.**

It adds the Title VI service-equity tables and two columns to
`gtfs_feed_versions`. It creates only new objects and adds nullable columns, so
it is safe to run against a live database and nothing existing changes shape.

### A number you may have already published has changed

**Corridor poverty rates were overstated, by as much as 10×.** The corridor
analysis divided people below poverty by a denominator that EXCLUDED every
census tract reporting zero poverty, while the numerator kept counting all of
them. One poor tract among nine affluent ones reported **30% below poverty where
the truth is 3%**.

That number is not decorative: at 20% it trips a flag rendered under a
"Title VI / Environmental Justice Considerations" heading in the corridor
report. So a report generated before this release may show both a poverty rate
and an environmental-justice finding that the corrected arithmetic does not
support.

**What to do:** if you have issued a corridor report or a grant narrative that
cites a poverty rate or a Title VI flag, re-run the analysis and compare. The
minority share is unaffected. Study areas where every tract reported some
poverty were already correct — the error only appears where at least one tract
reported none.

Poverty and minority shares are now computed against their own ACS universes
(B17001 and B03002), and each is withheld entirely when its universe is missing
rather than published as 0%.

### Title VI service equity

OpenPlan can now compare transit service in a workspace's minority and
low-income census tracts against the rest of its service area, from the GTFS
feed already ingested. It is on the Data Hub, under the transit feed panel.

- **You must record your agency's ADOPTED thresholds before it will run.**
  OpenPlan supplies no defaults and offers no template to accept. FTA C 4702.1B
  thresholds are policy your board adopts and publishes; a number nobody adopted
  is indistinguishable from one that was, on a published finding. The analysis
  refuses until the policy is recorded, and names that as the reason.
- **Recording a new adoption supersedes the old one rather than editing it**, so
  a finding stays reproducible against the policy it was measured under.
- **It needs census tracts loaded for your area.** Load them from the Workspace
  geography panel. Without them the analysis says so and names the step — it
  never reports "no service" when it means "no data".
- **Service days are never combined.** A system with no weekend service is the
  most common finding there is, and a weekly total erases it.
- OpenPlan measures a difference and compares it to your adopted threshold. It
  does not determine that a disparate impact exists — that is your governing
  body's determination.

### An unreadable financial table now refuses instead of reporting

**Operator-visible behaviour change.** When the RTP financial table cannot be
read, the export now answers **503 naming the migration that is missing**,
instead of rendering the failed read as a FINDING about the plan. Previously a
database that was behind the code produced a document stating the plan had no
revenue recorded — a false statement about an agency's own plan, indistinguishable
from a true one.

### RFP responses get their solicitation back

**If you have used OpenPlan to draft a response to an RFP or RFQ, re-draft it.**
The standalone narrative drafter was silently treating every pursuit as a grant:
drafts came back with no solicitation number, no submission-format note, no
questions-due date and no past-performance grounding, and nothing said anything
had been dropped. Grant applications were unaffected.

### Model runs use your own transit feed, byte for byte

A model run now names the exact stored feed version it used, and the worker is
handed those bytes rather than a URL. A URL handoff meant the worker could be
using a cached copy from months earlier while the service-levels page showed
something newer — with both surfaces citing the same address.

### Standing up a modeling worker is now a button

- `workers/aequilibrae_worker/render.yaml` is a one-click Render Blueprint. It
  generates the trigger token so it cannot be left blank, and health-checks the
  worker so one that cannot start fails the deploy rather than going live broken.
- **`npm run doctor` now probes the worker.** A wrong URL, a missing token and a
  sleeping free-tier instance are indistinguishable from inside OpenPlan — all
  three look like a run that sits queued. The doctor says which.
- OpenPlan still works completely with no worker. That is a supported
  configuration, not a reduced tier.
- **Decided:** there will be no OpenPlan-hosted shared worker. `SELF_HOSTING.md`
  previously described this as an open question; it is not.

### Texas and Ohio grant programs

The program catalog now covers Texas and Ohio alongside federal, California,
Washington, Oregon and Colorado.

Two things worth knowing. **Texas runs no standalone Safe Routes to School
program** — that work competes inside Transportation Alternatives — and TxDOT's
statewide TA call covers only areas of 200,000 or fewer; above that your MPO runs
its own. **The Ohio bundle is deliberately two programs**, because ODOT's website
answers 404 to any non-browser request and no program URL could be confirmed to
resolve. The programs left out are named in the source with the reason, rather
than shipped with links that go nowhere.

### Under the hood

Two mutation audits measured what the test suite actually protects. The first
found 34 of 64 mutations testing nothing; the second, aimed at everything a
Title VI finding stands on, found 23 of 44 — including that the corridor
minority share could be replaced by its own complement with all 7,471 tests
green. Both are recorded in `foundation-audit-ratchet.test.ts` as a ledger that
may only shrink. The open ledger is now empty.

## 0.6.0 — 2026-08-06

**Migrations are required before the app deploys, in this order:**
`20260805000004`, `20260805000005`, `20260805000006`, `20260805000007`,
`20260805000008`.

`20260805000004` stops two periods of one plan claiming the same year. If your
plan already has overlapping periods the migration will REFUSE to apply and tell
you how many — it will not edit or delete your periods to make itself apply.
Resolve the overlaps, then run it again.

`20260805000006` also **raises the `gtfs-uploads` storage bucket ceiling from
50 MiB to 200 MiB.** If your Supabase project has a global upload cap lower than
that, raising the bucket does not lift it — the largest US transit feeds are
around 94 MiB, so a project cap below that will refuse them with a storage error
at the end of an upload rather than anything a planner can act on.

### Transit feeds can be brought in

A planner can now bring their transit operator's published feed into OpenPlan
three ways: search the national feed catalog by their own geography, paste the
operator's feed address, or upload a `.zip`. It is on the Data Hub.

- **What OpenPlan stores is SERVICE LEVELS, never the timetable.** It answers
  "how often does the bus come here, and for how many hours a day". It does not
  and will not answer "what time is the 4:15" — it reads no real-time feed, so
  any such answer would be a promise to a rider made from a schedule that may be
  months out of date. Departure times are counted during the read and discarded.
- **Most published feeds in the catalog are out of date, and OpenPlan now says
  so.** Of four real Sacramento-area feeds checked on 2026-08-05, three had
  expired — one sixteen months earlier. The catalog does not publish an expiry,
  so it is only knowable after the feed is downloaded and read. Every surface
  that shows a feed shows the dates its schedule actually covers.
- **A refetch that comes back materially smaller is stored but NOT adopted.** If
  refreshing a feed derives more than 20% fewer routes or stops than the version
  in use, OpenPlan keeps the new version, leaves the old one in service, and
  says why — a truncated download and a real service cut look identical, and
  only a person should decide which one happened. Adopting it anyway is one
  click, on purpose.
- **Feed addresses are checked before they are fetched.** A feed URL pointing
  inside the deployment's own network — including through a redirect — is
  refused. Operators who need to fetch from a specific internal host can set
  `OPENPLAN_OUTBOUND_ALLOWED_HOSTS`.
- New optional operator settings, all with working defaults:
  `OPENPLAN_GTFS_MAX_ARCHIVE_BYTES`, `OPENPLAN_GTFS_MAX_CATALOG_BYTES`,
  `OPENPLAN_GTFS_PARSE_BUDGET_MS`.
- **A scheduled sweep runs every 15 minutes** (`/api/cron/reap-gtfs-ingests`,
  registered in `vercel.json`) closing feed ingests that stopped responding, so
  a killed process cannot leave a feed reading "parsing" forever. It needs
  `CRON_SECRET` set; without it the route is closed rather than open.

### Transit feeds reach the map and the corridor score

- **A transit layer on the map**, off by default, drawing the stops your own
  ingested feeds serve on a typical weekday, coloured by how often service comes.
  It draws stops and not route lines: a route's real shape comes from a file
  OpenPlan does not read, and a straight line drawn between consecutive stops
  would be a picture of a road nobody built. When the map cannot draw every stop
  it says which ones it left out — the least-served — rather than only that it
  left some out.
- **Corridor accessibility now uses your ingested feeds instead of an
  OpenStreetMap stop count**, and this can MOVE A NUMBER YOU HAVE ALREADY PUT IN
  A GRANT APPLICATION. Read this part.
  - Half the transit contribution is now how often service actually comes, not
    just how many stops there are. A corridor with many stops and infrequent
    service will score LOWER than it did. A corridor with few stops that are
    frequently served will score HIGHER. Both directions are correct — a bus
    every 15 minutes is worth more than three stops nobody can catch — but if a
    number of yours moved, this is why.
  - **A workspace that has ingested no feed sees no change at all.** The old
    measurement is untouched for everyone still using it.
  - **Runs already saved are never rewritten.** An old run keeps the number it
    was given and records how it was measured; it does not silently acquire a
    new one.
  - **Two runs measured different ways will not be subtracted.** Comparing a run
    from before this release against one from after shows "not comparable" for
    the affected figures, with the reason, rather than a difference that reads
    as service having changed when only the measuring did.
  - Every screen and report that prints a transit figure now names how it was
    measured.
- **A feed whose schedule has expired still counts.** Refusing to measure it
  would quietly RAISE the surrounding score by spreading the remaining points
  wider, which would leave an agency with an out-of-date feed looking better than
  one with a current feed. It counts, and it says the schedule has expired.

### Fiscal constraint

- **A plan whose periods cover only part of its horizon no longer reports
  itself fiscally constrained.** If your plan runs to 2050 and your periods stop
  at 2035, the years in between were accounted for by nothing and the totals
  described only part of the plan. The finding is now withheld and names the
  uncovered years. **If a plan of yours previously read "fiscally constrained"
  it may now read "not determined" — that is the correction, not a regression.**
- **Periods may not overlap.** Two periods claiming the same year made the
  plan's own escalation ambiguous, because each period escalates its money to
  its own expenditure year. Adjacent periods are fine: one ending 2035 and one
  starting 2036.
- A period falling outside the plan's stated horizon is still allowed — there
  are real situations for it — but the screen now says so rather than staying
  silent.

---

## 0.5.0 — 2026-08-05

**Regional Transportation Plans can now answer whether they can be paid for.**
This release adds the financial element an RTP is adopted against — revenue,
the cost of operating and maintaining the system, per-project programmed costs,
and a fiscal-constraint finding — plus the project lists, a per-cycle map, a
public draft-review page, and a comment-response record.

**A migration is required before the app deploys:** `20260805000003`. It adds
three tables — `rtp_horizon_bands`, `rtp_financial_assumptions`,
`rtp_performance_measures` — and adds columns to `rtp_cycles`
(`financial_basis_year`, `annual_inflation_rate`) and to
`project_rtp_cycle_links` (`horizon_band_id`, `estimated_cost`,
`cost_basis_year`, `updated_at`). Nothing is dropped or rewritten, and every
new column is nullable, so applying it changes nothing you can see until the
financial-element screens land.

Also in this release, and visible immediately:

- **Regional Transportation Plans no longer cite California statutes to
  agencies outside California.** Project priority scores were annotated with
  "CEQA §15064.3 · SB 743" and three other California authorities for every
  workspace in the country, including on the public plan page an agency shares
  with residents. Priorities now carry the policy basis of the jurisdiction
  the workspace records as its home, and a workspace that has not recorded one
  cites nothing rather than borrowing another state's law. If your plan pages
  previously showed California citations and your agency is not in California,
  they will change.
- **The federal policy basis no longer names Justice40**, which was terminated
  in January 2025. It cites the federal planning regulation instead.
- **The "publish this plan" control now appears on every RTP cycle.** It was
  previously hidden on cycles with no projects attached yet, and on cycles
  whose project list failed to load.
- **Plan details can be corrected after creation** — title, geography label,
  horizon years, adoption date, public review window, summary, and map pin.
  Previously these could only be set when the cycle was created.
- **Public plan pages are no longer indexable by search engines.** The share
  link is the credential, so it should reach only the people you send it to.

New in the RTP module:

- **A financial element.** Declare the periods your plan programmes money
  across, record revenue and the cost of operating and maintaining the system
  against each, and give each project its cost in this plan. OpenPlan then
  reports whether the constrained programme can be paid for, period by period.
- **It says "not determined" rather than guessing.** If a constrained project
  has no cost recorded, or no revenue has been entered, or amounts sit in
  different base years with no inflation rate to reconcile them, the finding is
  withheld and names what is missing. A plan with gaps in it will never report
  itself fiscally constrained.
- **Year-of-expenditure dollars.** Record costs in constant dollars with a base
  year and set an annual inflation rate, and OpenPlan escalates them to the
  year each period expects to spend. With no rate recorded it reports constant
  dollars and says so, rather than presenting them as year-of-expenditure
  figures.
- **Project lists grouped by period**, with each project's cost and a subtotal
  that never counts an unpriced project as zero.
- **Performance measures** — baselines and targets with the source each
  baseline came from.
- **A map of the plan's projects**, coloured by whether they are in the
  constrained programme or on the illustrative list. It states how many
  projects have no location recorded rather than quietly drawing fewer.
- **A public draft-review page** at the same share link, showing the plan's
  chapters, its financial element and its project lists, and saying plainly
  whether public review is open, has not opened, or has closed.
- **A comment-response record** pairing approved public comments with the
  agency's published responses. Comments still awaiting moderation never
  appear. An unanswered comment is flagged as outstanding; it does not block
  adoption.

Two notes for whoever generates board packets:

- Board packets have been rendering every project as **unscored** because the
  packet's query omitted the priority scores. Fixed — existing packets will
  show priority tiers when regenerated.
- The financial element and the comment-response record are now in every
  packet stage, and in the Export HTML/PDF buttons as well as in generated
  packets. Those two paths previously produced different documents.

---

## 0.4.0 — 2026-08-05

**OpenPlan stops assuming California.** Six registries shipped with a single
entry each, so California got real capability and the other forty-nine states
got an honest disclaimer. This release gives every US agency a delivery
template, a reimbursement vocabulary, and — in three more states — a funding
catalog of their own.

**Requires three migrations** if you are coming from 0.3.0 (`20260804000001`,
`20260804000002`, `20260805000001`). Run
`npm exec -- supabase migration up --linked` (locally: without `--linked`)
before deploying, as always. None of them modifies an existing row: the two
dated `20260804…` migrations set table permissions (a no-op on any database you
already have — see "Fresh installs" below), and `20260805000001` changes only
what NEW workspaces are born holding.

### A federal-aid delivery template for the whole country

The new **US Federal-Aid Delivery Floor** carries eight gates built from the
rules that hold anywhere in the United States — the Uniform Guidance (2 CFR
200), the federal-aid highway rules (23 CFR), NEPA, and the Uniform Relocation
Act (49 CFR 24) — with the evidence each gate actually requires. Where a
regulatory figure matters, the template cites the section (for example
2 CFR 200.501 for the single-audit threshold) instead of restating a number
that would quietly go stale.

It states its own limits where you choose it: your state DOT's local-agency
manual implements these same steps and may add its own; FTA-funded transit
follows different mechanics and is not covered; state environmental law (CEQA,
SEPA) is an overlay it does not carry.

What you will notice:

- A workspace anywhere in the US now gets this template as a real jurisdiction
  match rather than a labelled assumption. California workspaces keep the
  California pack.
- An existing workspace that has stated a non-California US geography will see
  its stage-gate panel report that a template for its jurisdiction now exists,
  with a rebind offer. **Rebinding never edits or deletes a recorded gate
  decision** — decisions recorded against gates the new template does not
  define stay exactly as signed and stop appearing on project boards while that
  template is bound. The panel names those gates before you confirm.
- New workspaces are born bound to the federal template (that is the migration).

### Reimbursement vocabulary that is not one state's

A grant-reimbursement draw in a non-California workspace was logged under
Caltrans LAPM posture names, disclosed as assumed. There is now a **generic US
federal-aid reimbursement profile** — progress invoicing, final-only, retention
in effect, or agreement-terms-deferred — carrying a documentation checklist for
what a complete reimbursement package contains anywhere, with the indirect-cost
basis citing 2 CFR 200.414(f) rather than restating a rate. Its framing line is
the honest one and shows wherever the profile does: your executed funding
agreement controls; where it differs from the profile, the agreement wins.
California keeps LAPM.

### Washington, Oregon and Colorado funding catalogs

Fifteen state programs, each verified against its own official page on
2026-08-05: Washington (TIB Urban Arterial, Small City Arterial, Small City
Active Transportation, Complete Streets; WSDOT Pedestrian & Bicycle and Safe
Routes to School; FMSIB freight), Oregon (ODOT Safe Routes to School, Oregon
Community Paths, Connect Oregon, Small City Allotment, Great Streets, and the
joint ODOT/DLCD TGM planning grants), and Colorado (the Multimodal
Transportation and Mitigation Options Fund, and Safe Routes to School).

Two candidates were **dropped rather than shipped on memory**: Colorado's
Revitalizing Main Streets, whose own page states it no longer has funding to
award, and "CDOT planning grant cycles", which is not a program CDOT offers —
planning studies are an eligible cost under MMOF, which that entry now says.
Two others were corrected to their current names: TIB's Small City Sidewalk
Program now runs as the Small City Active Transportation Program, and MMOF's
name now includes "and Mitigation".

### A wrong-template bug fixed before it could reach anyone

Registering a second template exposed a latent fault: the report detail page,
the packet generator, and the assistant's project context all built their gate
boards on whichever template was the registry default rather than the one the
workspace is bound to. With one template registered the two were always the
same id, so nothing was ever wrong on screen — but with two, a California
workspace's recorded gate decisions would have matched none of the federal
template's gates and rendered as "no decision recorded" on every one, inside a
packet an agency sends to a funder. The board builders now require the caller
to state the bound template, and a workspace whose binding cannot be
established gets an explicit "could not be checked" instead of a board. Packet
generation refuses (409) rather than freezing gate names nobody bound.

Related: a workspace created before this release still holds the old default
template id, and that id cannot tell us whether an agency chose California's
gates or merely inherited them. OpenPlan now treats every id the column default
has ever stamped as an assumption to be disclosed, not a choice to be reported.

### Fresh installs work again under newer Supabase CLI versions

**Requires one migration** (`20260804000002`). Run
`npm exec -- supabase migration up --linked` (locally: without `--linked`)
before deploying, as always. On every EXISTING database this migration is a
no-op — it changes nothing you already have.

Newer versions of the Supabase CLI (the jump from 2.76 to 2.111 in this repo's
lockfile) changed what a brand-new local database grants by default: tables
created by migrations no longer give the application's own server role — or any
signed-in user — permission to read or write rows. Existing databases are
unaffected because their tables keep the permissions they were created with,
which is why nothing looked wrong on machines that had been running OpenPlan
all along. But a FRESH install — a new agency following the README, a CI
`db reset` — produced a database the app could not use at all: every screen
failed, and the setup instructions led to a dead end.

The migration restores exactly the intended posture on fresh databases: the
server role gets its full access back, signed-in users get the table access
that row-level security then narrows per workspace (the same posture every
existing deployment has always had, and the one the live isolation tests
verify), and the deliberately locked-down tables from 0.3.0's security fix
stay locked down. It was verified against a from-scratch database, and the
live isolation suite now runs on every pull request rather than once nightly —
which is how this was caught.

---

## 0.3.0 — 2026-08-03

**This release contains a security fix. Upgrade promptly.** If you run a
deployment that has ever loaded a transit feed, treat this as urgent; if you have
not, it is still worth doing now, because the hole opens the moment you do.

**Requires migrations — and for the security fix, the migrations *are* the fix.**
This release adds six. Four of them (`…000008` through `…000011`) are the
security repair, and they are pure SQL: ten `ALTER TABLE` and fourteen `REVOKE`,
with no application code involved. That means **running the migrations closes the
hole on its own**, even if you cannot deploy new code today. Run
`npm exec -- supabase migration up --linked` **before** deploying the app, as
always.

### Security: eight tables had a tenant boundary that had never been switched on

Eight tables holding transit-network data — agencies, routes, stops, trips, stop
times, shapes and both calendar tables — each carried a correct access rule
restricting them to the workspace that owns the feed. On none of them had that
rule ever been *switched on*. In Postgres a policy and the setting that enforces
it are two separate things, and only the first had ever been written. The
database stored the rule, listed it, and applied it to nothing.

What that meant in practice, confirmed against a running database using only the
public key and no account at all: an anonymous visitor could read a workspace's
private transit network, add to it, rename a route, and delete a stop. In the
same test the **parent** table correctly refused the same visitor — which is what
made the diagnosis certain. The boundary had been designed and reviewed, and then
never armed.

**Honest scope.** No feature in OpenPlan writes those eight tables yet, so on most
deployments there was little or nothing in them to expose. This is fixed now
because it stops being harmless the first time an agency imports a GTFS feed.

**What the fix changes, and what it does not.** It switches the existing rules on
and removes anonymous write access as a second, independent lock. It does not
alter a single access rule — all 552 were already correct. Members' access to
their own data was measured before and after and is unchanged, and genuinely
public feeds stay public. Two reference tables (census tracts and LODES) also had
anonymous write access removed while staying publicly readable.

**Why it went unnoticed for four months.** The test guarding those rules read the
*text of the migration files* rather than asking the database, so it could not see
that what it was reading had never taken effect. Two checks replaced it, and it
matters which does what *(corrected 2026-08-04 — this entry originally claimed the
live check "fails the build", which overstated its mechanism)*: a build-time check
derived from the migrations fails **every build** if a declared table lacks
`ENABLE ROW LEVEL SECURITY`, and a **live** check with no exception list asks a
running database the same question — but the live check runs only in the nightly
scheduled job and on demand (`npm run test:rls-live`), not on every build, so
drift introduced directly against a live database surfaces within a day, not
instantly.

### The assistant records who did the work

When the planning assistant performs an action, the record now distinguishes the
agent that authored it from the person who approved it and the session it ran
under — three different things that had been collapsed into one. An agent acting
on its own behalf is recorded as itself rather than as the person, because
authorising an action is not the same as having written it.

### Regional transportation plans

A model run cited as evidence now travels with its engine, its status and its
claim tier, and a run that failed or is screening-grade carries a plain warning
next to the citation. Nothing is hidden or refused — a planner may still cite any
run, including a preliminary one, which is often the right thing to do in a draft.
The defect was that a reader could not tell a calibrated run from a failed sketch,
not that the citation existed.

### Setting up and operating a deployment

- **`npm run doctor`** checks an installation and says what is wrong in plain
  language. Most failures in the setup path are silent — Docker answers while it
  is off, and a working `supabase start` looks frozen for ten minutes — so the
  install now reports its own state instead of leaving you to infer it.
- **The dead billing schema is labelled in the database itself,** so nobody
  mistakes the leftover Stripe tables for something the product uses. OpenPlan is
  free and has no paid tier; those tables are inert and are being left in place
  deliberately rather than dropped against a hosted database.
- **Two dependencies the build had been using by accident are now declared,** so a
  clean install builds the same way yours does.

### Documentation

The install guide no longer implies it is written for someone other than the
planner reading it, every dated record now says on its face that it describes a
moment rather than the current state, and product copy that read like the tooling
that generated it has been rewritten.

---

## 0.2.0 — 2026-07-30

The first tagged release. Everything before this was untagged development; the
version had sat at `0.1.0` since the initial commit because nothing read it.

**Requires migrations.** This release adds five: campaign accessibility
contacts, submission geofencing, survey response drafts, aerial artifact
custody, and a grant revoke on the custody ledger. Run
`npm exec -- supabase migration up --linked` **before** deploying the app.
OpenPlan degrades honestly when a column is missing — it says a thing could not
be read rather than reporting nothing found — but on the public engagement
portal the person reading that is a member of the public, so deploying ahead of
your migrations turns an upgrade into a window where residents are told the map
could not be loaded.

### Community engagement

- **The participant portal speaks eleven languages.** It resolves a resident's
  language from `?lang=`, then their browser, then English; carries `dir` and
  `lang` down to each run of text so Arabic and Farsi read correctly; and says
  plainly what it has *not* translated rather than presenting English as the
  agency's choice. Spanish is complete; the other nine offer the language picker
  and the coverage notice. An operator can author translations per campaign, and
  machine translations are labelled as such until a person accepts them — at
  which point the agency becomes answerable for the wording, which the interface
  states before you click.
- **A resident who cannot use the portal can still take part.** Campaigns record
  a contact — in the agency's own words, never defaulted by OpenPlan — for
  arranging another way to participate. It renders in the resident's language.
  OpenPlan makes no accessibility-conformance claim, and a test fails the build
  if one appears.
- **Comment that never came through the portal can be imported.** Open-house
  comment cards, the project inbox, meeting transcripts: CSV import with a
  preview that refuses the whole file if any row is bad. Everything imports as
  `pending` and goes through the same moderation queue. Imported comment cannot
  be recorded as a public portal submission — that means somebody submitted it
  themselves under a rate limit and a share token, which a spreadsheet row
  cannot be given afterwards.
- **Submissions can be held to the campaign's own area.** Opt-in per campaign,
  and only where the campaign has recorded a place. Every vertex of a drawn
  shape is checked, not its centre. A comment with no location is not outside
  the area and is still accepted.
- **A survey can be left and come back to.** Partial answers are saved against a
  resume credential that never appears in a URL and is stored only as a hash.
  Drafts live in their own table, so no response count, aggregate or
  representativeness reading can mistake an abandoned draft for turnout.
- **Survey questions can depend on earlier answers,** evaluated on the server as
  well as in the browser. A hidden question is neither required of a respondent
  nor recorded from one.
- **The spatial hotspot test no longer assumes a downtown.** The clustering
  radius is adjustable, because one fixed radius is a claim about geographic
  scale that is wrong for a rural county.

### Aerial

- **Processing artifacts are taken into custody.** Orthomosaics, point clouds
  and DSMs were recorded as time-limited vendor links, so the deliverables of a
  flight — and the evidence under any analysis built on them — became
  unreachable when those links expired, while the job still read `succeeded`.
  The bytes are now fetched into private storage with a checksum, per artifact,
  and the interface distinguishes held, still-recoverable, and gone.
- **Processing jobs are visible.** Job status, progress, outputs and failure
  reasons had been recorded since the first aerial migration and no page read
  them. An operator who dispatched a flight saw a page that looked as though
  nothing had happened.

### Scenarios, models, workspaces

- **A scenario comparison can say what it assumed.** Assumption sets, data
  packages and indicator snapshots can be recorded and read; previously only
  comparison snapshots had any surface, so three quarters of the provenance
  chain was invisible.
- **A county run says whether it can be validated,** listing every blocker and
  the exact command, instead of going quiet at the step where operators get
  stuck.
- **An invitation can be read, and refused.** Following an invite link and
  signing in used to join you to a workspace you had never been shown. The link
  now lands on the invitation — workspace, role, who sent it, when it expires —
  with accept and decline as two buttons. Reading one writes nothing.

### For operators

- **A deployment now names itself.** The dashboard shows the version and the
  commit it was built from. On Vercel the commit is automatic; on other hosts
  set `OPENPLAN_COMMIT_SHA` at build time. Where it is unset, the interface says
  the commit is unrecorded rather than inventing one.
- **New setup documentation.** [`FIRST_DEPLOYMENT.md`](openplan/docs/FIRST_DEPLOYMENT.md)
  is a 20-minute checklist from nothing to a working address;
  [`SELF_HOSTING.md`](openplan/docs/SELF_HOSTING.md) explains each service; and
  the README now installs Node and Docker step by step for Windows, macOS and
  Linux.
- **New optional settings:** `OPENPLAN_AERIAL_ARTIFACT_MAX_BYTES` caps artifact
  custody downloads, and `OPENPLAN_COMMIT_SHA` records the build commit. Both
  have working defaults.

### Removed

- `POST /api/models/[modelId]/runs/[modelRunId]/skims` — a redundant duplicate
  of a path the modeling worker already uses directly, and a lossier one: it
  accepted a period and mode, echoed them, and stored neither. Skim matrices
  were already downloadable from the run's artifact list and still are.

---

## 0.1.0

Initial development. Untagged.
