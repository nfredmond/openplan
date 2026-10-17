# All 22 selected outcomes are source traces, not observed kills

The exact reader accepts only AssertionError:<the full expected label>. A
wrong-refusal suffix, ValueError, IndexError, JSONDecodeError or absent failure
does not qualify. The table describes the intended path after each unique
anchor changes. None of these paths has been evaluated.

| Selected fault | Supplied effect after removal/change | Expected assertion label |
| --- | --- | --- |
| entry-fields | Extra outer field is ignored by normalization. | dependency-wire-fields |
| refusal-status | Empty refused descriptor reaches empty valid normalization. | dependency-refusal-status |
| raw-limit | Wrong raw limit passes; adjacent unique-limit assertion remains. | dependency-wire-limit |
| raw-count-bound | Both counts and sums fit the changed 8193 bound. Generic normalization has one row. | dependency-raw-overflow |
| cardinality | Declared uniqueCount two passes with three agreeing rows and keys. Generic count uses actual rows. | dependency-unique-cardinality |
| key-oid-range | Both classids exceed uint32 but meet generic positive-int guard. | dependency-manifest-oid-range |
| key-subid-type | Both objsubids are Boolean. Generic OID list excludes subids. | dependency-manifest-subid-type |
| multiplicity-type | Both multiplicities are True; changed isinstance admits them, both sums equal one. | dependency-multiplicity-type |
| dependency-code | Both codes are ?, with other tuple fields valid. | dependency-code-alphabet |
| key-order | Both agreeing vectors reverse P/a/n. Generic row uniqueness ignores order. | dependency-code-tie-order |
| counted-manifest | Key multiplicities change but retain their sum. Removing the whole logical guard admits vector disagreement. | dependency-counted-manifest-agreement |
| manifest-fields | Extra manifest field is ignored after removing its shape gate. | dependency-manifest-fields |
| row-fields | Extra payload field disappears during seven-field normalization. | dependency-payload-fields |
| sql-raw-count | Changed raw count text loses the full scoped raw CTE literal. | dependency-sql-raw |
| sql-group-key | Removing deptype from GROUP BY first loses the scoped unique CTE literal. | dependency-sql-unique |
| sql-key-predicate | TRUE loses the independent key CTE's full predicate. | dependency-sql-keys |
| sql-row-predicate | TRUE loses the payload CTE's full predicate. | dependency-sql-rows |
| sql-complete-sums | Omitting both sums loses the complete-decision CTE literal. | dependency-sql-decision |
| sql-key-code-order | Bare ascii loses the qualified key-aggregate context literal. | dependency-sql-key-order |
| sql-row-code-order | Bare ascii loses the qualified row-aggregate context literal. | dependency-sql-row-order |
| sql-key-sentinel | LIMIT 8192 loses the full key CTE's 8193 literal. | dependency-sql-keys |
| sql-row-sentinel | LIMIT 8192 loses the full row CTE's 8193 literal. | dependency-sql-rows |

All seven emitted-SQL literals carry a specific CTE or aggregate context.
Raw/grouped counts, both candidate predicates, both aggregate orders and the
complete gate have separate expectations. The key-predicate and key-sentinel
mutants deliberately share one unique source anchor and assertion. Each trial
starts from restored bytes. No claim of 22 distinct anchors is made; each of
the 22 selected anchor occurrences must be exactly one in its source. The
future emitted SQL assertion also requires exactly one scoped literal.

The first catalogue observation is the harmless annotation survivor. Three
acceptances include empty, multiplicities three/four/five and 8192 entries.
Twenty-four intact cases retain exact refusal reasons. The final restored
capture must complete all seven supplied requests. Six reader cases retain
wrong-type and wrong-refusal-suffix rejection. Two additional wrapper fault
observations and one harmless wrapper annotation construct no controller.

Each mutant encloses execution in finally and restores all three private
runtime files with fsync and mode0600. Each restoration gets a receipt. The
outer control finally also restores module bindings and sys.path. Surface
restores Popen, selector, os.read/write and manager identity hooks, and closes
owned pipe ends. Process.phase is set before prelude composition assertions,
so close does not mask the intended assertion. Setup failures stop the sequence
and retain partial-failure and final-restoration evidence. Failures before the
control main try have no fabricated restoration or progress claim.

Blind categories include consistent corruption of both SQL projections,
unselected predicates or guards, actual parser/planner and JSONB behavior,
installed dependency semantics, blocking I/O and database resources outside the
unit cap. Source inspection cannot establish future control outcomes. The
parent correlation design has no executable change or counted control here.
