"""Finite fake Popen over owned real pipes and delegated kernel readiness."""
import errno
import json
import os
import selectors
import time

import inert_fixture as f


class Process:
    def __init__(self, surface, number):
        self.surface = surface
        self.number = number
        self.pid = 710100 + number
        self.initial = bytearray()
        self.body = bytearray()
        self.phase = False
        self.pending = bytearray()
        self.terminal_ready = number not in (4, 5, 6)
        self.done = False
        owner = surface.owner
        ends = []
        for label in ('stdin', 'stdout', 'stderr'):
            r, w = os.pipe()
            owner.opened(r, 'pipe-' + label + '-read')
            owner.opened(w, 'pipe-' + label + '-write')
            ends.append((r, w))
        self.stdin_peer = ends[0][0]
        self.stdin = owner.fdopen(ends[0][1], 'wb', buffering=0)
        self.stdout = owner.fdopen(ends[1][0], 'rb', buffering=0)
        self.stdout_peer = ends[1][1]
        self.stderr = owner.fdopen(ends[2][0], 'rb', buffering=0)
        self.stderr_peer = ends[2][1]
        for fd in (self.stdin_peer, self.stdout_peer, self.stderr_peer):
            os.set_blocking(fd, False)
        if number == 1:
            self.pending.extend(f.manager_wire())
        elif number in (2, 7):
            self.pending.extend(f.wire(f.container()))

    def receive(self):
        while True:
            try:
                raw = os.read(self.stdin_peer, 65536)
            except BlockingIOError:
                break
            if not raw:
                break
            if not self.phase:
                self.initial.extend(raw)
                expected = self.surface.inputs[self.number]
                f.check(len(self.initial) <= len(expected), 'pipe-prelude-overrun')
                if len(self.initial) == len(expected):
                    self.phase = True
                    f.check(bytes(self.initial) == expected, 'pipe-prelude-construction')
                    self.pending.extend(f.wire(f.identity(self.number)))
            else:
                if not self.body:
                    self.surface.dependent_custody(self.number)
                self.body.extend(raw)
                expected = self.surface.dependents[self.number]
                f.check(len(self.body) <= len(expected), 'pipe-body-overrun')
                if len(self.body) == len(expected):
                    f.check(bytes(self.body) == expected and expected.endswith(b'ROLLBACK;\n'),
                            'pipe-dependent-construction')
                    supplied = f.body(self.surface.expected,self.surface.inventory,
                                      self.number,self.surface.wrong_scope)
                    f.check(type(supplied['scope']) is str and supplied['scope']==
                            (f.OLD if self.surface.wrong_scope else f.NEW), 'pipe-literal-scope-model')
                    self.pending.extend(f.wire(supplied))
                    self.terminal_ready = True

    def pump(self):
        if self.done:
            return
        while self.pending:
            try:
                written = os.write(self.stdout_peer, self.pending[:65536])
            except BlockingIOError:
                break
            f.check(written > 0, 'pipe-zero-output-write')
            del self.pending[:written]
        if not self.pending and self.terminal_ready:
            for fd in (self.stdin_peer, self.stdout_peer, self.stderr_peer):
                self.surface.owner.close(fd)
            self.done = True

    def poll(self):
        return 0 if self.done else None

    def wait(self, timeout):
        f.check(self.done and timeout > 0, 'pipe-wait-before-eof')
        return 0


class Selector:
    def __init__(self, surface):
        self.surface = surface
        self.actual = selectors.DefaultSelector()
        self.closed = False
        surface.selectors.append(self)

    def __enter__(self): return self
    def __exit__(self, *args): self.close()
    def register(self, *args): return self.actual.register(*args)
    def unregister(self, *args): return self.actual.unregister(*args)
    def get_map(self): return self.actual.get_map()
    def select(self, timeout):
        self.surface.tick()
        for process in self.surface.processes:
            process.pump()
        return self.actual.select(min(timeout, 0.05))
    def close(self):
        if not self.closed:
            self.actual.close()
            self.closed = True


class Surface:
    def __init__(self, config, source_root, expected, owner, wrong_scope, deadline):
        self.config = config
        self.root = source_root
        self.owner = owner
        self.expected = expected
        self.inventory = f.inventory(expected['map'])
        self.wrong_scope = wrong_scope
        self.deadline = deadline
        self.processes = []
        self.selectors = []
        self.calls = []
        self.inputs = {x['number']: open_data(x['inputSource']) for x in config['sourceConstructionOracles']}
        self.dependents = {x['number']: open_data(x['dependentSource']) for x in config['sourceConstructionOracles']
                           if 'dependentSource' in x}

    def tick(self):
        f.check(time.monotonic() < self.deadline, 'control-deadline-stop')

    def popen(self, argv, **kwargs):
        self.tick()
        number = len(self.processes) + 1
        f.check(number <= 7 and argv == f.argv(number), 'fake-popen-fixed-argv')
        f.check(kwargs == {'stdin': -1, 'stdout': -1, 'stderr': -1,
                          'env': f.environment(number), 'close_fds': True}, 'fake-popen-fixed-keywords')
        request = self.root / 'catalogue-attempt' / ('request-%03d' % number)
        intent = json.loads((request / 'intent.json').read_bytes())
        f.check(intent['argv'] == f.argv(number) and intent['controllerPID'] == f.PID
                and intent['uid'] == os.getuid(), 'fake-popen-durable-intent')
        f.check((request / 'input.bin').read_bytes() == self.inputs[number], 'fake-popen-durable-input')
        process = Process(self, number)
        self.processes.append(process)
        self.calls.append({'request': number, 'pid': process.pid, 'argv': argv,
                           'intentSHA256': f.sha((request / 'intent.json').read_bytes())})
        return process

    def write(self, fd, data):
        written = os.write(fd, data)
        for process in self.processes:
            if not process.stdin.closed and process.stdin.fileno() == fd:
                process.receive()
                break
        return written

    def dependent_custody(self, number):
        request = self.root / 'catalogue-attempt' / ('request-%03d' % number)
        value = json.loads((request / 'dependent-intent.json').read_bytes())
        f.check((request / 'dependent.sql').read_bytes() == self.dependents[number]
                and value == {'sha256': f.sha(self.dependents[number]),
                              'backendPID': 730000 + number, 'retry': 'FORBIDDEN',
                              'effect': 'READ ONLY catalogue; no fixture'}, 'pipe-durable-dependent-intent')
        f.check((request / 'ready.stdout').read_bytes() == f.wire(f.identity(number)), 'pipe-durable-ready')

    def cleanup(self):
        errors = []
        for selector in reversed(self.selectors):
            try:
                selector.close()
            except BaseException as error:
                errors.append({'phase': 'selector-close', 'type': type(error).__name__, 'message': str(error)})
        return errors


def open_data(path):
    from pathlib import Path
    return Path(path).read_bytes()
