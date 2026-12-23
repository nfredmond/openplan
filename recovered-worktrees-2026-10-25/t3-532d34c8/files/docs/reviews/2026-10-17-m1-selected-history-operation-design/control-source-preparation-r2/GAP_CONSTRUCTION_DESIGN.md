# Four required gaps need separate construction review

This design does not implement a gap model. The current separable controls do not call `run_operation` or `_run_bound_entry`, issue private state, execute the four frozen support modules, or call `Boundary.snapshot`. Every gap below remains required. No proposed substitution supplies actual operating authority or native evidence.

The function references are to entry `138ce201777be6ea253dfb588b6b3047a298d053c94a8ce9b9c9632c203952ec`. The original five sources and their published closure remain unchanged.

## 1. A separately constructed factory mechanism

Function under test: the exact `private_entry_pair` definition, lines765–799. The published closure has already captured the actual `_run_bound_entry`; this proposal neither inspects nor edits it.

A future mechanism-only unit could construct that exact factory definition in a new module. Its explicitly supplied `_run_bound_entry` dependency would be a finite driver receiving `bindings`, `issue` and `consume`. The driver would create one actual `Boundary` instance and invoke the callbacks in a declared order. This substitutes the runner at a new factory construction. It is not the actual exported admission path, and it is not implemented here.

The necessary dependencies are:

| Dependency | Proposed observation or substitution | Claim excluded |
| --- | --- | --- |
| `_run_bound_entry` | Supplied finite mechanism driver at new construction | All authority, candidate, TOC, archive and entry-orchestration validation |
| `Boundary` | Exact actual class and instance type | A real admitted boundary |
| `Boundary.verify_modules` | Prefer the actual module model below; otherwise a separately named supplied callback would need express review | Actual module/global validation if a callback substitutes it |
| `Boundary.deadline` | Actual definition with supplied clocks and synthetic validity values | Actual grant freshness |
| Caller function | A declared supplied function with its real globals dictionary in a new module, or the actual caller definition if the module model is accepted | Actual archive/capture behavior |
| `os.getpid`, `os.environ` | Existing module-local supplied observations | Actual PID, namespace or invocation custody |

The driver could select issue then consume, second consume, wrong object/function/global, issue then driver failure, and attempted use after revocation. It must not edit the closure registry. Issuance and revocation would be observations of this new mechanism construction only. The actual published positive path remains unproved even if those controls later pass. ROOT must dispose the replacement runner and any supplied caller/global boundary before implementation.

## 2. Actual module and function-global validation

Function under test: `Boundary.verify_modules`, lines557–573. This can have a construction independent of private issuance. It requires entry module name `operation_entry`; a unique alternate module name cannot satisfy its literal identity guard.

A future isolated unit could reserve that exact name only when absent, then load the exact five source byte sequences into a private test namespace at fixed `/m1/source` aliases. Each support module would execute definitions only. The helper's `capture_once`, core's assessment, archive's readback and caller's capture function would not run. This introduces four actual frozen support-module definition loads, not a replay of their old control cohorts. It requires a new explicit dependency and source-mapping review before implementation.

Dependencies and ownership must be explicit:

- `sys.modules` would temporarily contain only the five new unit module objects at the required names. Collision refuses. Every prior mapping must be restored in `finally`.
- Each source `__file__` would equal its literal namespace filename. Fresh test-only source aliases would contain the original bytes. No operating authority, selected TOC, tool, archive or library body would be mounted.
- Actual functions must retain the exact module globals dictionary from definition. The actual caller imports the new entry's real consume function. `OPERATION_SOURCE_APPROVAL` and `PRODUCTION_ORACLE_APPROVAL` remain None.
- A new boundary would receive these actual modules and the actual consume identity. No `verify_modules` predicate, protected value or function would be replaced.
- Installed standard-library imports needed to define the frozen helper would need a finite source/runtime footprint. That closure is not allocated by the current controls.

Selected wrong globals, module aliases or consume identities could then reach their exact actual refusals. This would test source module identity under a supplied construction, not actual authority delivery or published full-entry execution.

## 3. Reduced snapshot mechanism, with its production counts quarantined

Function under test: exact `Boundary.snapshot`, lines575–624. The current entry candidate gate is not called in this model. A reduced candidate must never be reported as the actual1,261-file snapshot.

The proposed dependencies are actual `load_chain` with the approved seven-file synthetic transport, actual `read_file` with new owned fixture FDs, actual metadata/hash/identity/alias checks, supplied clocks, and the separately reviewed actual module model above. `self.candidate` would be an explicit small method argument. `self.data_pins` would contain only declared test bytes. Source pins would refer to byte-identical new test copies of the five sources. There would be no real TOC or native runtime member read.

The sole proposed record dependency would be a named supplied callback. It would retain the exact value passed by the actual method and optionally raise a named error before acknowledging it. It would not write or label a production source receipt. The method emits literal1,261/96,262,681 count fields even for this reduced construction. The unit must retain those emitted fields as raw supplied-model output, assert the separate actual fixture iteration counts, and explicitly reject their use as actual runtime evidence. No source count or candidate pin is changed.

Selected method observations could include a hash error after a completed input, an identity change on the next snapshot, callback refusal after `readbacksComplete=True`, `recordAcknowledged=False` on that refusal, and acknowledged progress only after a returning callback. Each callback, alias map, source-copy path and dependency load must be listed before implementation. A pre-read failure cannot establish bytes read from an unfinished file. This model cannot prove the complete snapshot workload or its timing.

## 4. Actual failure path versus successful final conjunction

Function under test for a proposed failure unit: actual `_run_bound_entry`, lines661–762. A wrong binding type can fail through actual `load_chain` before protected source/TOC access. The unit would need named supplied `observe` and module-local `chdir` observations, the existing actual writer and output audit routed to test scratch, supplied clocks/PID/argv, and actual error/finalization functions. No validator would be replaced. It could observe the boundary-absent final-source diagnostic, independent final raw-record attempt, output audit and entry-terminal record attempt after a primary failure. This tests that failure path only.

The successful final conjunction cannot be reached through the actual full function within this pure scope. It requires the protected TOC read and valid private issuance. Replacing `read_file`, candidate/hash validators or the captured runner to force success remains excluded. Two possible next source choices remain distinct:

1. Keep the successful actual conjunction required and unproved until an admitted full path exists.
2. Separately review the exact terminal-conjunction and terminal-assembly statement slice, wrapped in a clearly named fragment unit with supplied inputs and record callback. This would be a source-fragment construction, not an actual full-function baseline or a proof of preceding custody. It is not authored here.

The future outer still owns actual dynamic receipt transport, auxiliary mounts/cgroup, physical supervisor lock through protected terminal and parent aggregate audit. No receipt-string or supplied finalizer unit proves those operations. Blocking I/O, arbitrary storage failure and the whole outer failure matrix remain unproved.

## Status and counts

There are zero implemented gap constructions. The current packet contains only the separately authorized separable-definition controls and their strict reader. Future gap counts and source footprints remain unassigned until ROOT disposes these cut points. This design creates no runner, request, operating approval, authority file, epoch, attempt, output path or grant. History remains UNASSESSED, and the complete authenticated423/exact424 mission remains unchanged.
