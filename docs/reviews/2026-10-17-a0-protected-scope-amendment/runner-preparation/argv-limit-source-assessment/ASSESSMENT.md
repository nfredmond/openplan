# The argument file cannot bypass this limit

This assessment reads source and saved DATA. It does not implement a correction or prepare TEST02. The original TEST01 remains `PERMANENT_HARNESS_SETUP_FAILURE1_ZERO22_OBSERVATIONS`. No control, baseline, named mutant, subject import or native operation ran.

ROOT's retained stderr states `bwrap: Exceeded maximum number of arguments 9000`. The saved `bwrap-intent.json` contains 9,400 strings including the executable. The manager reports 565ms, CPU267ms, rounded peak43.5M and swap0B. Its actual invocation is `dfbd3065fce744f2aa7a4892c0f2ae12`. ROOT's failure audit records the normal lock close, no cleanup issues and no matching holder in its separate saved lock observation. This author makes no live lock, unit, process or namespace observation.

The upstream v0.11.1 and retained Ubuntu-applied parser sections match byte for byte. `main` removes argv[0] before `parse_args`. The latter initializes the cumulative counter from all remaining strings, including the separator and inner command arguments. Therefore the failed invocation reaches an initial parser count of9,399, exceeding the inclusive9,000 ceiling by399. This is the bwrap implementation limit. The saved invocation reached bwrap, so this failure does not establish a kernel exec argument-byte limit.

The `--args` branch adds every NUL-separated record to that same counter. Multiple top-level files share it, and nested `--args` is forbidden. Moving the9,391 option strings into one argument file and retaining the fixed command outside would give an outer parser count of10 plus9,391 records, or9,401 cumulatively. It would refuse at9,001. An argument file alone is not a correction.

# Directory creation has a permission boundary

The saved plan has437 `--dir` operations. These comprise432 initial skeleton declarations, one separate `/usr` declaration and four declarations after the private tmpfs replacement. It also has2,781 `--ro-bind` operations:2,775 mounted regular inputs, four dynamic read-only records, the cgroup directory and the initial `/dev/null` destination bind. All32 symlinks, five tmpfs boundaries and later device/environment operations are separate fixed operations.

The initial432 directories include425 paths that are strict parents of later setup destinations. A complete private ledger records each initial ordinal, saved argv position, later creation witness and earliest covering read-only remount. All witnesses precede their relevant remount. The `/proc` remount is not a global barrier. The other seven initial directories can be retained without relying on a strict-parent witness. Nothing here proposes removing a file mount, link, empty directory, resource file, source oracle or authority record.

However, automatic creation is not an equal-mode substitute for every explicit directory. `SetupOp` is zero-filled. Bind, symlink, proc and remount parser branches leave `perms` at zero. In `setup_newroot`, that value removes group and other access from the initial0755 parent mode, yielding0700. Explicit `--dir` assigns0755. The retained source sets umask0 during setup, so umask does not erase this difference. `ensure_dir` accepts an existing directory without restoring its mode.

The first author metadata projection incorrectly assumed these parent modes were equal. `ARGUMENT_ANALYSIS.json` remains unchanged as historical evidence. `SOURCE_INFERENCE_CORRECTION02.json` and `MODE_BOUNDARY_ANALYSIS.json` supersede its equal-mode assertion. The argument counts and destination witnesses remain valid. No executable source or original evidence changed.

Two source/DATA projections show the tradeoff. Removing the first200 witnessed initial declarations, in frozen skeleton order, gives9,000 argv strings and an8,999 parser count. A permission projection identifies149 surviving skeleton directories whose requested mode changes from0755 to0700. Removing all425 witnessed initial declarations gives8,550 argv strings and an8,549 parser count, with405 such directory-mode differences. These are projections of fixed setup operations, not kernel results or proof of effective access. Both retain all input and link operations in their original order.

A conservative projection of ancestor and selected masked-directory removals preserves the modeled directory modes but removes only178 declarations. It leaves9,044 argv strings and a9,043 parser count, which still fails. This assessment does not claim that this projection is a maximal optimizer or that a mode-preserving solution is impossible.

# ROOT must dispose the mode contract before a correction

The smallest count reduction using two-string `--dir` removals is200 operations. A concrete first200 option is fully indexed in the private witness ledger. It has one counted-string of headroom. The complete425 option avoids an arbitrary threshold and leaves451 strings of headroom, but changes more directory modes. Neither can be described as preserving every original directory mode.

Mode0700 narrows group/other access. It does not by itself establish unchanged effective access. The proposed namespace still requires actual UID/GID1000, direct unchanged file lstat/fstat checks, exact raw ID maps, exact private environment/PWD and all original read-only probes. ROOT must explicitly accept or reject the listed ephemeral directory-mode differences before any wrapper preparation. If0755 equality is mandatory, hold this source boundary rather than silently adding staging, mounts, permission modifiers or another cohort.

ROOT_STATIC_ARGV_FINDINGS_07 independently agrees on the limit, recursion and option counts. This assessment adds the permission qualification. The installed binary still hashes to the reviewed80424-byte object. Package metadata associates it with Ubuntu0.11.1-1ubuntu0.3 and applied commit4442b57f802c6a6199b1c3224295e44c6bb8afa5. This is not a reproducible-build proof or future execution acceptance.

The exact2,775 inputs include1,247 runtime files and1,513 named source DATA files totaling45,121,599 DATA bytes. The32 links, frozen18 subject observations, four wrapper observations,36 supplied fake processes, UID checks, stream/resource/deadline limits and device ordering remain unchanged. Initial RO `/dev/null` destination creation remains before root/usr read-only remounts. The final device1:3 bind remains immediately before `--clearenv`.

All original files stay in place. The new assessment contains prose and metadata only. No wrapper, configuration, request, grant, attempt, trial02, code fix, source commit or success seal is created. ROOT must choose an option before any separately authorized preparation. Runtime remains HOLD.

The three old native catalogue failures remain FENCED/UNKNOWN. The first two lack006/007/complete; the newest lacks005/006/007/complete. AFTER and backend death remain unassessed. Protected A0 sourcef8/appd577/connector228/421, targetOID6227945/SYS7683856985084612646, full383 map/current382 inventory/history421/exact18/full027/scope-amendment provenance remain unchanged. Named/default ACL, physical/sequence, identical-recreation, non-global-atomic, privacy, ABI/resource, blocking-I/O and hostwide-confinement limits remain. Source closure and fixture flags remain false.
