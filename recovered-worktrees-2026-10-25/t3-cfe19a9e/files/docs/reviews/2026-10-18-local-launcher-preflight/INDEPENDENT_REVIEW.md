# Independent local launcher source review

Reviewed October 18, 2026 with GPT-6.1 Sol, high reasoning. No nested agents.

**Verdict: no concrete source defects found in the requested scope.** This is
source and inert-launcher evidence, not worker operation or scientific acceptance.

The initially clean review checkout
`/home/nathaniel/.t3/worktrees/openplan/t3-cfe19a9e`, branch
`t3/review-worker-launcher-version-preflight`, fast-forwards with `git merge
--ff-only` to candidate `7eff35a500e3be4c1d5639d67c482bd0a60b19b6`, whose
parent is `dfe86e70af12015613626aaf036d40408f506d12`. Review covers the
nine-file parent-to-candidate diff, requirement parsing, PEP 440 comparisons,
version-before-import ordering, interpreter selection, quoting, working directory,
arguments, errors and controlled tests. No scientific artifacts change.
ActivitySim selection and the complete launch/shutdown tail match the parent
byte for byte; existing numerical requirement bytes remain unchanged.

Independent checks pass: 16 focused tests, four dependency-pin checks, both Bash
syntax checks and parent-to-candidate whitespace checks. Successful shell cases
execute copied launchers with inert interpreters and record entry without
executing a worker. In private copies, a comment-only change survives all 16
tests. Bypassing numerical admission fails the three wrong-version assertions;
ignoring explicit selection separately in each launcher fails the refusal test.
Candidate source hashes remain unchanged. The author's private evidence also
matches the candidate hashes and records one harmless survivor, 25 faults with
assertion failures and no unittest errors, and a passing restored baseline.

Blind categories: metadata and imports cannot prove compiled ABI safety,
numerical behavior, model validity or other worker dependencies. Inert launcher
fixtures cannot prove real environment operation, ActivitySim execution,
credentials, polling or shutdown. Pin and shell syntax checks cannot prove
installed images or runtime behavior. No model defect is reproduced here.
The product-direction command is outside this bounded review; no product lane
or milestone changes. No model, worker, database, browser, install, build,
full suite or existing environment operation runs. The protected root checkout
is untouched. Raw review evidence stays in the ignored private directory
`.tmp/launcher-independent-review-20261018/`. No commit, push or PR is created.
