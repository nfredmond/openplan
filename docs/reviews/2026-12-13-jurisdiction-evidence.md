# What the jurisdiction inventory supports

December 13, 2026 UTC. This review compares the application at
[`8c0b00a8b200`](https://github.com/nfredmond/openplan/tree/8c0b00a8b200c71de14deb072ae266e6d9c7a0a4)
with the registered sources and the three retained hosted demonstrations.
It supplements the [December 12 direction decision](product-direction/2026-12-12-from-applications-to-delivery.md).

## Finding

All 280 ratings stand. The [updated inventory](../../openplan/src/lib/jurisdiction-readiness/registry.v1.json)
changes the descriptions or evidence links for 56 grants and reimbursement
claims, five safety claims and three project handoffs. It records one
supported handoff, 62 partial jobs, 164 unavailable jobs and 53 jobs the
review could not assess. These are findings about five jobs. No state,
territory or tribal government has met the full v1 contract.

| Job | Finding | Limits on use |
| --- | --- | --- |
| Project evidence handoff | California has a bounded historical handoff. Oregon and Puerto Rico remain partial under the [v0.42 record](../ops/V042_JURISDICTION_READINESS_PROOF_2026-08-28.md). The other 53 remain unassessed. | An engagement export does not establish an immutable package. A package cannot approve a project, establish legal sufficiency or recover an installation. |
| Land use | California has a partial statutory workflow. The [plan registry](../../openplan/src/lib/land-use-plans/registry.ts) has no applicable statutory bundle for the other 55 jurisdictions. | Check the applicable law and the saved checklist for the plan kind and date. A neutral planning record cannot determine legal duties. |
| Safety | All states, DC and Puerto Rico have partial coverage. California, Oregon, Iowa, Ohio and DC have regional sources in addition to the fatal crash source. The other 46 states have fatal crash coverage only. | Puerto Rico has a separate 2020–2024 fatal crash file. American Samoa, Guam, Northern Mariana Islands and the U.S. Virgin Islands remain unavailable here. A missing observation or an unlocated crash cannot be counted as zero. |
| Grants and reimbursement | California, Colorado, Ohio, Oregon, Texas and Washington have partial program coverage. The remaining 50 lack a specific bundle for this combined job. | The [generic federal profile](../../openplan/src/lib/invoicing/profiles/us-federal-generic.ts) supplies guidance where the U.S. country match applies. It supplies no agency forms or eligibility decision. [California guidance](../../openplan/src/lib/invoicing/profiles/us-ca-lapm.ts) defers the exact exhibits. The executed agreement controls. |
| Model validation | The California development instrument has partial coverage. The other 55 have no jurisdiction-specific validation assessment. | The [development study](../modeling/STATUS_AND_VALIDATION.md) leaves accuracy inconclusive. Its synthetic daily traffic measure cannot establish nationwide accuracy for either engine. |

## What changed

An independent source assessment found that the DC, Iowa and Ohio entries
still described local crashes as available for live reads only. The
[source registry](../../openplan/src/lib/safety/sources/registry.ts) and
[persistence migration](../../openplan/supabase/migrations/20261102100000_persist_state_injury_crashes.sql)
support stored acquisitions for those sources and Oregon on installations
with that migration. The review keeps the November source dates and the
limits on report years, missing locations, severity, licensing and coverage.
It establishes no new acquisition or live data availability.

The same review found missing citations to two later demonstrations.
The [November 15 engagement work](../product/capability-evidence/second-proven-job/README.md)
included project creation and engagement exports in Lander and Coos County.
It left Wyoming's project handoff unassessed. The
[November 16 ATP work](../product/capability-evidence/third-proven-job/README.md)
produced draft packets for a closed call. Each of the three drafts still
lacked 17 required attachments. The California catalog also retains the
[November 14 SS4A example](../product/capability-evidence/first-proven-job/README.md).
No demonstration in this review submitted an application or established
award administration. Automated contrast measurements in those historical
records covered only the first screen. They cannot establish keyboard,
screen reader or document accessibility.

The Pyramid Lake, Hopi and Hoopa Valley cases describe work within mapped
study areas. A Census boundary, state crash source or workspace home does
not identify the adopting government, establish consent or select the
controlling award terms. A multistate study still requires separate review
of each participating authority. Keep sovereign and overlapping declarations
distinct from administrative guidance.

The [published example](../../openplan/src/lib/examples/nevada-county-2026-03-24.ts)
compares modeled volumes with five Caltrans stations. The largest observed
error describes that sample. It cannot bound errors elsewhere. The review
removes that implication from the legal notice and Help. AequilibraE and
ActivitySim each need independent validation for the intended use, place
and observations. Agreement alone does not measure accuracy. This review
uses no protected acceptance observations.

## Evidence still needed

Check law, program terms, source licensing and access against current agency
materials before relying on any specific result. Reproduce a saved regional
injury acquisition through a project report and inspect the export. Exercise
a territory case and a case with overlapping authorities without assuming
that a state rule governs them. The [roadmap](../ROADMAP.md) retains this work.
