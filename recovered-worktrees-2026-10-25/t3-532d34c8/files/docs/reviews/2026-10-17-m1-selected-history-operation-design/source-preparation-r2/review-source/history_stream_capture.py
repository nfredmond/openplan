"""Held cleanup response only, without a launcher or ROOT admission mechanism."""
import hashlib
import os
from pathlib import Path
import selectors
import signal
import subprocess
import time
import traceback

OUT = Path(__file__).resolve().parent / 'extraction-output-01'


class CaptureFinalizationError(RuntimeError):
    """Secondary diagnostics, or explicit failure after otherwise successful capture."""

    def __init__(self, message, terminal):
        super().__init__(message)
        self.terminal = terminal


def _error_detail(error):
    return {'class': type(error).__name__,
            'fullClass': type(error).__module__ + '.' + type(error).__qualname__,
            'message': str(error),
            'traceback': ''.join(traceback.format_exception(type(error), error, error.__traceback__))}


def capture_once(argv, environment, deadline, record, chunk_size):
    """Future trusted outer must grant, pin, guard and validate argv first."""
    deadline()
    record('history.intent.json', {'argv': argv, 'seconds': 10, 'stdoutLimit': 67108864,
                                 'stderrLimit': 131072, 'retry': False})
    start = time.monotonic()
    process = None
    selected = None
    files = {}
    sizes = {'stdout': 0, 'stderr': 0}
    observed = {'stdout': 0, 'stderr': 0}
    digests = {kind: hashlib.sha256() for kind in sizes}
    limits = {'stdout': 67108864, 'stderr': 131072}
    primary = None
    primary_traceback = None
    failure = None
    cleanup_issues = []
    cleanup_attempts = []
    record_failure = None
    terminal = None

    def attempt(operation, action, absent_group_ok=False):
        cleanup_attempts.append(operation)
        try:
            action()
        except ProcessLookupError as error:
            if not absent_group_ok:
                cleanup_issues.append(dict(operation=operation, **_error_detail(error)))
        except BaseException as error:
            cleanup_issues.append(dict(operation=operation, **_error_detail(error)))

    try:
        # Setup after the durable-intent callback belongs to this terminal attempt.
        selected = selectors.DefaultSelector()
        process = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   cwd=OUT, env=environment, start_new_session=True, close_fds=True)
        record('history.returned.json', {'pid': process.pid, 'ack': 'process-returned-only'})
        for kind, pipe in [('stdout', process.stdout), ('stderr', process.stderr)]:
            files[kind] = (OUT / ('history.' + kind + '.bin')).open('xb')
            os.set_blocking(pipe.fileno(), False)
            selected.register(pipe, selectors.EVENT_READ, kind)
        end = start + 10
        while selected.get_map():
            deadline()
            if time.monotonic() >= end:
                raise RuntimeError('history:deadline')
            for key, unused in selected.select(min(.05, max(0, end - time.monotonic()))):
                raw = os.read(key.fileobj.fileno(), 65536)
                if not raw:
                    selected.unregister(key.fileobj); continue
                kind = key.data
                observed[kind] += len(raw)
                used = sizes[kind]
                retained = raw[:max(0, limits[kind] - used)]
                files[kind].write(retained)
                digests[kind].update(retained)
                sizes[kind] += len(retained)
                # Exact accepted chunk-size guard, passed by the future pinned outer.
                chunk_size(used, raw, limits[kind])
        remaining = end - time.monotonic()
        if remaining <= 0:
            raise RuntimeError('history:deadline-before-wait')
        code = process.wait(timeout=remaining)
        if code != 0:
            raise RuntimeError('history:nonzero:' + str(code))
        if sizes['stderr'] != 0:
            raise RuntimeError('history:unexplained-stderr')
    except BaseException as error:
        primary = error
        primary_traceback = error.__traceback__
        failure = _error_detail(error)
    finally:
        if primary is not None and process is not None:
            attempt('process.killpg', lambda: os.killpg(process.pid, signal.SIGKILL), absent_group_ok=True)
            attempt('process.wait', lambda: process.wait(timeout=2))
        if selected is not None:
            attempt('selector.close', selected.close)
        for kind, stream in files.items():
            attempt(kind + '.flush', stream.flush)
            attempt(kind + '.fsync', lambda stream=stream: os.fsync(stream.fileno()))
            attempt(kind + '.close', stream.close)
        if process is not None:
            for kind, pipe in [('stdout', process.stdout), ('stderr', process.stderr)]:
                if pipe is not None:
                    attempt(kind + '.pipe.close', pipe.close)
        terminal = {'pid': process.pid if process else None,
                    'returncode': process.returncode if process else None,
                    'elapsedSeconds': time.monotonic() - start,
                    'retainedBytes': sizes, 'observedBytes': observed, 'partialFailure': failure,
                    'cleanupAttempts': cleanup_attempts, 'cleanupIssues': cleanup_issues,
                    'status': 'FAILED' if failure is not None or cleanup_issues else 'CAPTURED',
                    'terminalRecordAttempted': True, 'terminalRecordFailure': None,
                    'streams': {kind: {'path': 'history.' + kind + '.bin', 'sha256': digests[kind].hexdigest()}
                                for kind in files}, 'retry': False}
        # This is an attempt, not a self-acknowledgment of durable storage.
        try:
            record('history.terminal.json', terminal)
        except BaseException as error:
            record_failure = _error_detail(error)
            terminal['status'] = 'FAILED'
            terminal['terminalRecordFailure'] = record_failure
    if cleanup_issues or record_failure is not None:
        reason = 'history:terminal-record-failed' if record_failure is not None else 'history:cleanup-failed'
        secondary = CaptureFinalizationError(reason, terminal)
        if primary is not None:
            # Preserve prior chaining references while exposing this secondary cause.
            secondary.original_primary_cause = primary.__cause__
            secondary.original_primary_context = primary.__context__
            raise BaseException.with_traceback(primary, primary_traceback) from secondary
        raise secondary
    if primary is not None:
        raise BaseException.with_traceback(primary, primary_traceback)
    return terminal
