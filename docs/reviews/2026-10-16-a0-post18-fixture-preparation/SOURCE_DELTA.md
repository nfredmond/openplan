# Proposed delta separates catalogue, fixture and RLS authority

No consumer source is authored in this first-return checkpoint. Existing d8b3,
map17/R6 runtime, package, admission and stage bytes remain unchanged.

| Existing source | Gap for this next lane | Proposed new-only change |
| --- | --- | --- |
| controller STAGES=['apply18'] | Correctly provides no fixture authority | Leave it frozen; separate catalogue-only entrypoint with its own root/unit/package/admission |
| continuation actual-map17 gate | References pre18, not accepted post18 | New gate consumes exact actual18 audit/admission/complete/manager/outer and post18 raw025 provenance |
| snapshot creates temp table | Not the proposed SELECT-only catalogue capture | New pinned SELECT-only full383 map, exact inventory/types and no exceptions |
| seed records fresh before then inserts | Does not enforce retained pre18/post18 equality or named effects | Future fixture first requires full accepted post18 equality and complete actual catalogue; verify exact11 effects and unchanged remainder of all six tables |
| f.seed | Includes unrelated providers/API credential row and implicit Auth trigger effects | Later minimal builder uses only two actors and primary tuple; explicitly captures generated actor workspaces |
| installed/configuration | Old named case uses proconfig subset | Require full actual027 descriptors, full proconfig/raw ACL and independently captured named privilege/membership/defaultACL facts |
| cases rls-owner/other | Synthesized claim sub is not actual login custody | Later CONTROLLED_SQL_REQUEST_CONTEXT with same-backend actual roleOID/non-bypass/non-owner/auth.uid/claim-reset guards |
| membership removal/races | Existing actor is sole owner; source owner-floor raises OP409 before intended scope assertion | Do not port or run these cases; no owner-floor workaround or policy/grant repair |
| mutation reader | Native case code accepts substring stderr labels | Future exact SQLSTATE+complete named assertion+case/phase/exit contract, including wrong-refusal/generic failure controls |
| race/case finally | Closure alone does not prove rollback/backend absence; unknown cleanup may mask original failure | No races now; explicit partial/unknown fence and preserve original failure, no automatic queries or successor after uncertainty |
| journal raw file capture | Inherited capture lacks hard byte bounds | New minimal capped separate-pipe capture, finite waits and exact private intent/PID/stream evidence; no shared journal edit |

Catalogue output is evidence to review, not authority to seed. Only a separately
root-reviewed exact installed closure/permission/absence artefact and new fixture
admission can unlock a later fixture. Its accepted actual postfixture map becomes
the reference for separately admitted owner/other/anon reads. Never treat a fresh
before map or an allowlist exclusion as the predecessor. No automatic stage chain.

A future focused pure campaign should test catalogue omission/extra edge, roleOID/
BYPASS/table-owner drift, defaultACL difference, missing/extra policy/trigger,
unknown unique-key predicate, source/custody/map/history/function mismatch,
ambiguous section, output bound, missing admission, exact reader, harmless and
finally restoration. It cannot prove native catalogue projection or RLS semantics.
Root must dispose this design before implementation or exact window preparation.
