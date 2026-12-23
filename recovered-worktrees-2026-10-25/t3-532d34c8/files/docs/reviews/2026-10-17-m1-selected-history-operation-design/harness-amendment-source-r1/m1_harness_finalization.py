"""Held harness ownership primitives. No operating entry or global hooks."""
import os
import stat
import sys

_REAL_CLOSE = os.close
_REAL_FSTAT = os.fstat


class HarnessOwnershipError(RuntimeError):
    pass


class HarnessFinalizationError(RuntimeError):
    def __init__(self, issues, raw_errors):
        super().__init__('harness:finalization-failed')
        self.issues = issues
        self.raw_errors = raw_errors


def frame_list(error):
    frames, cursor = [], error.__traceback__
    while cursor is not None:
        code = cursor.tb_frame.f_code
        frames.append(dict(file=code.co_filename, line=cursor.tb_lineno, function=code.co_name))
        cursor = cursor.tb_next
    return frames


def issue_view(operation, error):
    issue = dict(operation=operation, fullClass=type(error).__module__ + '.' + type(error).__qualname__,
                 message=str(error), frames=frame_list(error))
    if type(error) is HarnessFinalizationError:
        issue['nestedIssues'] = error.issues
    return issue


def finish_owned(primary, saved_tb, actions):
    """Every named action runs independently; cleanup failure cannot become success."""
    failures = []
    for operation, action in actions:
        try:
            action()  # FRAME:owned-action
        except BaseException as error:
            failures.append((operation, error))
    if not failures:
        return
    issues, diagnostic_failures = [], []
    for operation, error in failures:
        try:
            issues.append(issue_view(operation, error))
        except BaseException as diagnostic_error:
            # Raw objects remain available even when custom exception rendering fails.
            issues.append(dict(operation=operation, fullClass=type(error).__module__ + '.' + type(error).__qualname__,
                message=None, frames=frame_list(error), diagnosticRenderingFailed=True,
                diagnosticFullClass=type(diagnostic_error).__module__ + '.' + type(diagnostic_error).__qualname__))
            diagnostic_failures.append((operation + '.diagnostic', diagnostic_error))
    secondary = HarnessFinalizationError(issues, tuple(failures + diagnostic_failures))
    if primary is not None:
        secondary.original_primary_cause = primary.__cause__
        secondary.original_primary_context = primary.__context__
        secondary.original_primary_suppress_context = primary.__suppress_context__
        raise BaseException.with_traceback(primary, saved_tb) from secondary  # ORIGIN:preserve-primary
    raise secondary  # ORIGIN:cleanup-only


def remove_owned_module(name, module, refusal):
    """The caller retains its exact name/object pair before any definition runs."""
    if sys.modules.get(name) is not module:
        raise refusal  # ORIGIN:foreign-registry-refusal
    del sys.modules[name]


class FDToken:
    def __init__(self, fd, label):
        self.fd, self.label = fd, label
        self.state = 'OWNED_UNATTEMPTED'
        self.identity = None
        self.close_error = None
        self.wrapper_error = None
        self.close_attempts = 0

    def capture_identity(self):
        try:
            found = _REAL_FSTAT(self.fd)
            self.identity = (found.st_dev, found.st_ino, stat.S_IFMT(found.st_mode))
        except BaseException as error:
            self.state, self.close_error = 'FOREIGN_OR_UNCERTAIN', error
            raise

    def close_once(self):
        if self.state != 'OWNED_UNATTEMPTED' or self.identity is None:
            raise HarnessOwnershipError('harness:fd-close-not-unattempted')
        try:
            found = _REAL_FSTAT(self.fd)
            if (found.st_dev, found.st_ino, stat.S_IFMT(found.st_mode)) != self.identity:
                raise HarnessOwnershipError('harness:fd-identity-changed')
        except BaseException as error:
            self.state, self.close_error = 'FOREIGN_OR_UNCERTAIN', error
            raise
        self.state = 'CLOSE_ATTEMPTED'
        self.close_attempts += 1
        try:
            _REAL_CLOSE(self.fd)  # FRAME:saved-real-close
        except BaseException as error:
            self.state, self.close_error = 'UNKNOWN_AFTER_ERROR', error
            raise
        self.state = 'CLOSED_RETURNED'  # FENCE:known-real-close-return

    def ensure_closed(self):
        if self.state == 'OWNED_UNATTEMPTED':
            self.close_once()
        elif self.state != 'CLOSED_RETURNED':
            raise HarnessOwnershipError('harness:fd-close-state-unproved')
