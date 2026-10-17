# Exact future faults have no observed outcome yet

| Fault | Case | Exact intended failure |
| --- | --- | --- |
| entry-fields | outer-fields | `AssertionError:dependency-wire-fields` |
| refusal-status | refused | `AssertionError:dependency-refusal-status` |
| raw-limit | raw-limit | `AssertionError:dependency-wire-limit` |
| raw-count-bound | raw-over | `AssertionError:dependency-raw-overflow` |
| cardinality | unique-count | `AssertionError:dependency-unique-cardinality` |
| key-oid-type | key-oid-bool | `AssertionError:dependency-manifest-oid-type` |
| key-subid-type | subid-bool | `AssertionError:dependency-manifest-subid-type` |
| multiplicity-type | multiplicity-bool | `AssertionError:dependency-multiplicity-type` |
| dependency-code | code | `AssertionError:dependency-code-alphabet` |
| key-order | order | `AssertionError:dependency-code-tie-order` |
| counted-manifest | manifest | `AssertionError:dependency-counted-manifest-agreement` |
| manifest-fields | manifest-fields | `AssertionError:dependency-manifest-fields` |
| row-fields | row-fields | `AssertionError:dependency-payload-fields` |
| sql-raw-count | sql | `AssertionError:dependency-sql-raw` |
| sql-group-key | sql | `AssertionError:dependency-sql-unique` |
| sql-key-predicate | sql | `AssertionError:dependency-sql-keys` |
| sql-row-predicate | sql | `AssertionError:dependency-sql-rows` |
| sql-complete-sums | sql | `AssertionError:dependency-sql-decision` |
| sql-key-code-order | sql | `AssertionError:dependency-sql-key-order` |
| sql-row-code-order | sql | `AssertionError:dependency-sql-row-order` |
| sql-key-sentinel | sql | `AssertionError:dependency-sql-keys` |
| sql-row-sentinel | sql | `AssertionError:dependency-sql-rows` |

All22 production-source anchors occur exactly once. These are planned assertions,
not accepted kills. Wrong-refusal suffixes, transformation errors and generic
exception types never satisfy the exact reader. Intact negative inputs check the
specific dependency ValueError before the corresponding source fault. SQL cases
inspect scoped emitted text through supplied Process/real FD writes, not PG parsing.
No parent correlation controls are implemented or counted here.
