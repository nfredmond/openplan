# Literal 28-observation selection

All rows below are source-derived expectations. None has run. Full class, message, ordered frames, exact prefix/suffix and selected secondary issues are in `CONTROL_TRACE_MAP_FINAL.json`. The seven unique omissions are in `MUTATION_ANCHORS.json`.

| ID | Expected status | Exact negative class and message |
|---|---|---|
| C00-harmless-first | SURVIVED | None |
| C01-baseline | PASS | None |
| C02-bool-int | REFUSED | `m1_r2_reader_typed_intact.ReportRefusal:definition-report:chain:supplied-nested-type` |
| C03-type-omission | KILLED | `builtins.AssertionError:reader2:missing-nested-type-refusal` |
| C04-restored | RESTORED | None |
| H00-harmless-first | SURVIVED | None |
| H01-baseline | PASS | None |
| H02-primary-and-issues | REFUSED | `m1_harness_cleanup_controls.SuppliedHarnessError:harness:supplied-primary` |
| H03-cleanup-only | REFUSED | `m1_harness_finalization.HarnessFinalizationError:harness:finalization-failed` |
| H04-later-close-omission | KILLED | `builtins.AssertionError:harness:later-owned-close-not-attempted` |
| H05-primary-replacement | KILLED | `builtins.AssertionError:harness:original-primary-replaced` |
| H06-foreign-deletion | KILLED | `builtins.AssertionError:harness:foreign-registry-object-removed` |
| H07-restored | RESTORED | None |
| R00-harmless-first | SURVIVED | None |
| R01-baseline | PASS | None |
| R02-wrong-message | REFUSED | `m1_r3_reader_sensitivity_intact.ReportRefusal:gap-report:M02-module-file:error:message:value` |
| R03-wrong-suffix | REFUSED | `m1_r3_reader_sensitivity_intact.ReportRefusal:gap-report:M02-module-file:error:framing` |
| R04-generic-class | REFUSED | `m1_r3_reader_sensitivity_intact.ReportRefusal:gap-report:M02-module-file:error:fullClass:value` |
| R05-nested-bool-int | REFUSED | `m1_r3_reader_sensitivity_intact.ReportRefusal:gap-report:E01-early-binding:error:cause:diagnostics:terminal:accepted:type` |
| R06-wrong-frame | REFUSED | `m1_r3_reader_sensitivity_intact.ReportRefusal:gap-report:M02-module-file:error:frames.0.line:value` |
| R07-wrong-chain | REFUSED | `m1_r3_reader_sensitivity_intact.ReportRefusal:gap-report:E01-early-binding:error:cause:context:type` |
| R08-message-omission | KILLED | `builtins.AssertionError:reader3:missing-message-refusal` |
| R09-type-omission | KILLED | `builtins.AssertionError:reader3:missing-nested-type-refusal` |
| R10-restored | RESTORED | None |
| O00-harmless-first | SURVIVED | None |
| O01-bool-int | REFUSED | `builtins.AssertionError:reader-outcome:identity` |
| O02-comparison-omission | KILLED | `builtins.AssertionError:reader-outcome:missing-nested-type-refusal` |
| O03-restored | RESTORED | None |

C02 changes one nested cause frame line from int1 to boolTrue. C03 omits only the recursive type fence. Earlier class/message/frame guards stay valid.

H02/H03 use foreign-slot refusal and deliberate close-after-return error. Both FDs must close once, beta release and final check must still run. H04 omits only fd.second; its literal missing-attempt oracle fires before unrelated issue checks. H05 omits primary preservation; its literal primary-object oracle fires first. H06 removes the foreign-slot guard; its literal foreign-deletion oracle fires before issue-count checks. These labels are not generic exit kills.

R02/R03/R04 alter only structured message/raw suffix/full class. R05 changes terminal accepted boolFalse to int0. R06 changes one frame line. R07 replaces a None context with a string. The actual reader checks each exact typed path. R08 omits only structured message; raw suffix stays valid. R09 omits only recursive scalar type; False and 0 then compare equal. Original row provenance remains a future ROOT obligation.

O01 changes accepted boolTrue to int1 in a positive errorNone row. O02 reverts only the actual extracted helper value comparison to ordinary equality. No subsequent error/suffix check masks that missing refusal. Caller link checks use actual globals/co_names and one source callsite.

Harmless-first and restored rows use actual intact definitions. C/H/R/O counts are 5/8/11/4. Seven KILLED labels are expected builtins.AssertionError objects with independently literal labels and full frozen frames. Wrong classes, subclasses, suffixes, reasons, imports or cleanup errors propagate and stop. No outcome is learned from execution.
