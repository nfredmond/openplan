# FD, registry and exception ownership

## Per-open state is explicit

| State | Meaning | Final action |
|---|---|---|
| OWNED_UNATTEMPTED with identity | Exact own open, no close attempt | Check actual fstat identity, mark attempt, call saved real close once |
| CLOSE_ATTEMPTED | Marker set before saved call | Not independently retried |
| CLOSED_RETURNED | Saved real close returned | No repeat; deliberate wrapper error stays separate |
| UNKNOWN_AFTER_ERROR | Saved real close raised | Refuse, record exact error, no retry |
| FOREIGN_OR_UNCERTAIN | Identity capture/check failed | Refuse, do not close an uncertain FD |

Tokens retain `(device,inode,filetype)` from actual owned FDs. FD number reuse creates another token; old closed tokens remain in history. No token claims to prove arbitrary kernel-error closure. Deliberate wrapper errors after a returned close are exact owned injection objects, not `close_error`.

H8 uses two actual owned files in each future private case directory. The canonical helper's FDToken performs actual `os.fstat` and saved `os.close`. No fake close or global stdlib patch runs. Close-first may raise its supplied wrapper error only after the canonical token has closed. H04 omits the target's second close; control finally still closes the unattempted owned token once. Unknown and foreign resources never become a kill.

## Each cleanup has a retained owner

The candidate reader owns each exact literal name/module pair it installed. The adapter stores its name before definition and retains the original object. Foreign registry replacements remain untouched by subject cleanup. Fixture release still checks inputs, delegates and every token, then clears its exact local reference. A wrong reference refuses.

H8 deliberately installs its own separate foreign replacement object. The tested module guard must retain it. The control finally may remove it because this control created and owns that exact object. It may not delete any other replacement. All temporary source clones are memory-only; future owned module restoration uses exact identities in reverse construction order.

`finish_owned` executes each action independently and retains ordered raw secondary errors. Primary-plus-cleanup keeps the exact primary object and saved traceback node. The secondary stores its prior cause/context/suppress flag. A cleanup-only aggregate fails. A source readback, registry collision, wrong type/reason, import error or finalizer failure cannot satisfy a missing-refusal oracle.

Control setup records each actual token before identity capture. The initial constructor/create blind categories remain. Standard import-cache changes and unrelated global state are outside this finite ownership protocol. No claim covers arbitrary module setup/teardown or OS/storage recovery.

## Future restoration and evidence

Every group independently attempts owned registry release and nine source readbacks. H8 independently attempts every token, both control slots, every tiny fixture byte/mode check and final closure-state check. It records before/after states, attempt counts, action order, error views and issues. Fixture bytes are `M1FD0001`; mode0600 and UID/GID1000 are required. No file deletion occurs, preserving future custody.

External future ROOT checks must compare the full pinned source identities before/after the complete cohort. Group source checks bind bytes/hash/mode/owner and reject a change during each read. They do not replace ROOT's whole-window metadata comparison. No native/tool/archive/TOC/app path or process signal is needed. The new group calls no original subject entry or old control campaign.
