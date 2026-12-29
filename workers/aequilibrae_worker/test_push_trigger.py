#!/usr/bin/env python3
"""A pushed run executes through the same claim as a polled one, or not at all.

The worker could only ever be started one way: an always-on process polling
Supabase. That made "give your deployment modeling compute" mean "keep a machine
running", and an operator on a platform that scales to zero could not follow the
instruction at all. The push trigger is the second way to START the worker — and
the danger in adding one is that it becomes a second way to RUN it, where a
pushed run and a polling worker execute the same stage twice.

These checks pin that it did not:
  * the trigger is a thin transport; execution goes through the same
    process_first_actionable_stage the poll loop calls,
  * a stage is still taken with the conditional queued -> running PATCH, so the
    loser of a race stops instead of proceeding,
  * an unauthenticated caller cannot start compute,
  * a pushed run drains its own stages rather than needing one push per stage,
    and cannot spin when it no longer owns the run.

Run: python3 workers/aequilibrae_worker/test_push_trigger.py
"""
import inspect
import json
import os
import sys
import time
import types
import http.client
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def _stub_missing_dependency(name: str, build) -> None:
    """Install a minimal stand-in ONLY when the real package is absent.

    Same device as test_zone_attributes.py: `main` imports the scientific stack
    at module scope but nothing exercised here touches it, so on a bare checkout
    these stubs keep the suite runnable, and in the worker venv they never
    install and the real modules are used.
    """
    try:
        __import__(name)
        return
    except ImportError:
        pass
    for module_name, module in build().items():
        sys.modules.setdefault(module_name, module)


def _pandas_stub():
    module = types.ModuleType("pandas")
    module.DataFrame = object
    module.concat = lambda *a, **k: None
    module.to_numeric = lambda *a, **k: None
    module.read_csv = lambda *a, **k: None
    return {"pandas": module}


def _shapely_stub():
    geometry = types.ModuleType("shapely.geometry")
    geometry.Point = object
    geometry.shape = lambda *a, **k: None
    geometry.box = lambda *a, **k: None
    wkt = types.ModuleType("shapely.wkt")
    wkt.loads = lambda *a, **k: None
    root = types.ModuleType("shapely")
    root.geometry = geometry
    root.wkt = wkt
    return {"shapely": root, "shapely.geometry": geometry, "shapely.wkt": wkt}


def _dotenv_stub():
    module = types.ModuleType("dotenv")
    module.load_dotenv = lambda *a, **k: False
    return {"dotenv": module}


def _aequilibrae_stub():
    class OSMBuilder:  # noqa: D401 - stand-in for the import-time monkeypatch
        pass

    osm_builder = types.ModuleType("aequilibrae.project.network.osm.osm_builder")
    osm_builder.OSMBuilder = OSMBuilder
    names = [
        "aequilibrae",
        "aequilibrae.project",
        "aequilibrae.project.network",
        "aequilibrae.project.network.osm",
    ]
    modules = {name: types.ModuleType(name) for name in names}
    modules["aequilibrae.project.network.osm.osm_builder"] = osm_builder
    return modules


_stub_missing_dependency("pandas", _pandas_stub)
_stub_missing_dependency("shapely", _shapely_stub)
_stub_missing_dependency("dotenv", _dotenv_stub)
_stub_missing_dependency("aequilibrae", _aequilibrae_stub)

os.environ.setdefault("SUPABASE_URL", "http://localhost:54321")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key")

import main  # noqa: E402

RUN_ID = "11111111-1111-4111-8111-111111111111"
TOKEN = "shared-secret-value"


# ── HTTP transport ──────────────────────────────────────────────────────────


class _Server:
    """A trigger server on a loopback port, with `submit` recorded not executed."""

    def __init__(self, token=TOKEN, submit_state="queued"):
        self.submitted = []
        self.submit_state = submit_state
        self.server = main.build_trigger_server(token, self._submit, host="127.0.0.1", port=0)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def _submit(self, run_id):
        self.submitted.append(run_id)
        return "job-reference-1", self.submit_state

    def request(self, method, path, body=None, token=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"Content-Type": "application/json"}
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        payload = json.dumps(body).encode() if body is not None else None
        if payload is not None:
            headers["Content-Length"] = str(len(payload))
        conn.request(method, path, body=payload, headers=headers)
        res = conn.getresponse()
        raw = res.read()
        conn.close()
        try:
            parsed = json.loads(raw or b"{}")
        except ValueError:
            parsed = {}
        return res.status, parsed

    def close(self):
        self.server.shutdown()
        self.server.server_close()


def _dispatch_body():
    return {
        "contract": main.MODEL_RUN_DISPATCH_CONTRACT,
        "requestId": "22222222-2222-4222-8222-222222222222",
        "runId": RUN_ID,
        "engineKey": "aequilibrae",
        "stageNames": list(main.AEQ_STAGE_NAMES),
        "occurredAt": "2026-07-29T00:00:00Z",
    }


def test_an_authenticated_push_is_accepted_and_queued():
    server = _Server()
    try:
        status, body = server.request("POST", main.MODEL_RUN_DISPATCH_PATH, _dispatch_body(), token=TOKEN)
        assert status == 202, status
        assert body["status"] == "accepted", body
        assert body["runId"] == RUN_ID, body
        assert body["jobReference"], body
        assert server.submitted == [RUN_ID], server.submitted
    finally:
        server.close()


def test_an_unauthenticated_caller_cannot_start_compute():
    """The endpoint spends the deployment's compute; a missing or wrong token
    must not reach the queue at all."""
    server = _Server()
    try:
        for token in (None, "", "wrong-token"):
            status, _ = server.request("POST", main.MODEL_RUN_DISPATCH_PATH, _dispatch_body(), token=token)
            assert status == 401, (token, status)
        assert server.submitted == [], server.submitted
    finally:
        server.close()


def test_a_payload_shape_the_worker_does_not_understand_is_refused_by_name():
    server = _Server()
    try:
        body = _dispatch_body()
        body["contract"] = "some-future-contract.v9"
        status, payload = server.request("POST", main.MODEL_RUN_DISPATCH_PATH, body, token=TOKEN)
        assert status == 400, status
        assert payload["error"] == "unsupported_contract", payload
        assert payload["expected"] == main.MODEL_RUN_DISPATCH_CONTRACT, payload

        missing = _dispatch_body()
        del missing["runId"]
        status, payload = server.request("POST", main.MODEL_RUN_DISPATCH_PATH, missing, token=TOKEN)
        assert status == 400, status
        assert payload["error"] == "missing_run_id", payload

        assert server.submitted == [], server.submitted
    finally:
        server.close()


def test_health_reports_the_process_and_claims_nothing_about_a_run():
    server = _Server()
    try:
        status, body = server.request("GET", main.TRIGGER_HEALTH_PATH)
        assert status == 200, status
        assert body["status"] == "ok", body
        # It advertises which stages this worker owns, so an operator running a
        # pool can see it is the right image — and nothing about run success.
        assert body["stages"] == list(main.AEQ_STAGE_NAMES), body
        assert "run" not in body, body

        status, _ = server.request("GET", "/", None)
        assert status == 404, status
        status, _ = server.request("POST", "/some/other/path", _dispatch_body(), token=TOKEN)
        assert status == 404, status
    finally:
        server.close()


def test_the_trigger_refuses_to_serve_without_a_shared_secret():
    original = main.TRIGGER_TOKEN
    main.TRIGGER_TOKEN = ""
    try:
        main.serve_push_trigger()
    except SystemExit as exit_error:
        message = str(exit_error)
        assert "OPENPLAN_MODELING_WORKER_TOKEN" in message, message
        # It names the alternative rather than leaving the operator stuck.
        assert "AEQ_WORKER_MODE=poll" in message, message
    else:
        raise AssertionError("serving with no token must refuse")
    finally:
        main.TRIGGER_TOKEN = original


# ── Execution: one path, two entrypoints ────────────────────────────────────


class _StageFixture:
    """Stands in for the two Supabase-touching functions, recording calls."""

    def __init__(self, results, stage_batches):
        self.results = list(results)
        self.stage_batches = list(stage_batches)
        self.fetched_run_ids = []
        self.processed_batches = []

    def fetch(self, run_id=None, limit=25):
        self.fetched_run_ids.append(run_id)
        return self.stage_batches.pop(0) if self.stage_batches else []

    def process(self, stages):
        self.processed_batches.append(stages)
        return self.results.pop(0) if self.results else "idle"


def _with_stage_fixture(fixture, fn):
    original_fetch, original_process = main.fetch_queued_stages, main.process_first_actionable_stage
    main.fetch_queued_stages = fixture.fetch
    main.process_first_actionable_stage = fixture.process
    try:
        return fn()
    finally:
        main.fetch_queued_stages = original_fetch
        main.process_first_actionable_stage = original_process


def test_one_push_drains_a_whole_run_rather_than_one_stage():
    """A push-only pool gets ONE trigger per run. If a trigger ran a single
    stage, stages two and three would sit queued forever, because nothing tells
    the app to ring again."""
    stage = [{"id": "s", "run_id": RUN_ID, "stage_name": "AequilibraE Setup", "sort_order": 1}]
    fixture = _StageFixture(
        results=["processed", "processed", "processed"],
        stage_batches=[stage, stage, stage, []],
    )
    outcome = _with_stage_fixture(fixture, lambda: main.execute_run_from_trigger(RUN_ID))

    assert outcome == "processed", outcome
    assert len(fixture.processed_batches) == 3, fixture.processed_batches
    # Every read is scoped to the pushed run: a trigger must not start draining
    # other tenants' queued work as a side effect.
    assert set(fixture.fetched_run_ids) == {RUN_ID}, fixture.fetched_run_ids


def test_a_trigger_that_loses_the_claim_stops_instead_of_spinning():
    """The whole safety story: a pushed worker owns nothing. When another
    process claimed the stage, this one must stop — retrying would put two
    processes on one run, which is what the atomic claim exists to prevent."""
    stage = [{"id": "s", "run_id": RUN_ID, "stage_name": "AequilibraE Setup", "sort_order": 1}]
    fixture = _StageFixture(results=["lost"], stage_batches=[stage, stage, stage])
    outcome = _with_stage_fixture(fixture, lambda: main.execute_run_from_trigger(RUN_ID))

    assert outcome == "lost", outcome
    assert len(fixture.processed_batches) == 1, fixture.processed_batches


def test_a_trigger_waiting_on_another_process_stops_instead_of_spinning():
    stage = [{"id": "s", "run_id": RUN_ID, "stage_name": "Network Assignment", "sort_order": 2}]
    fixture = _StageFixture(results=["idle"], stage_batches=[stage, stage, stage])
    outcome = _with_stage_fixture(fixture, lambda: main.execute_run_from_trigger(RUN_ID))

    assert outcome == "idle", outcome
    assert len(fixture.processed_batches) == 1, fixture.processed_batches


def test_a_pushed_stage_is_taken_with_the_same_conditional_claim_as_a_polled_one():
    """No double execution: the claim PATCH is conditional on the row still
    being queued, so exactly one process can move it, whichever arrived first
    and however it was started."""
    calls = []

    class _Response:
        status_code = 200

        @staticmethod
        def json():
            return []

    def fake_patch(url, headers=None, json=None, timeout=None):
        calls.append(url)
        return _Response()

    original = main.requests.patch
    main.requests.patch = fake_patch
    try:
        claimed = main.sb_claim_stage("stage-id", {"status": "running"})
    finally:
        main.requests.patch = original

    assert calls, "the claim must issue a PATCH"
    assert "id=eq.stage-id" in calls[0], calls[0]
    assert "status=eq.queued" in calls[0], calls[0]
    # PostgREST returned no rows: the row had already left `queued`, so this
    # worker did NOT win it.
    assert claimed is False


def test_process_stage_reports_a_lost_claim_so_a_drain_can_stop():
    """`process_first_actionable_stage` distinguishes 'we ran it' from 'someone
    else has it' purely by this return value — if process_stage swallowed a lost
    claim, a pushed worker would report success for work it never did."""
    original = main.sb_claim_stage
    main.sb_claim_stage = lambda stage_id, payload: False
    try:
        result = main.process_stage(
            {"id": "s", "run_id": RUN_ID, "stage_name": "AequilibraE Setup", "sort_order": 1}
        )
    finally:
        main.sb_claim_stage = original

    assert result is False


def test_a_stage_read_can_be_scoped_to_one_run_without_changing_the_poll_query():
    """Both entrypoints share one read. The only difference a push makes is a
    run filter — the owned-stage filter and ordering are identical, so a pushed
    worker cannot claim a stage a polling worker would have refused (e.g. the
    ActivitySim stage another worker owns)."""
    seen = []

    class _Response:
        status_code = 200

        @staticmethod
        def json():
            return []

    def fake_get(url, headers=None, timeout=None):
        seen.append(url)
        return _Response()

    original = main.requests.get
    main.requests.get = fake_get
    try:
        main.fetch_queued_stages()
        main.fetch_queued_stages(run_id=RUN_ID)
    finally:
        main.requests.get = original

    poll_url, push_url = seen
    assert "status=eq.queued" in poll_url and "status=eq.queued" in push_url
    assert main._AEQ_STAGE_FILTER in poll_url and main._AEQ_STAGE_FILTER in push_url
    assert "run_id=eq." not in poll_url, poll_url
    assert f"run_id=eq.{RUN_ID}" in push_url, push_url


def test_the_default_start_mode_is_still_polling():
    """An existing deployment upgrading this file must not suddenly open a port
    or stop serving its queue."""
    started = []
    started_heartbeats = []
    original_heartbeat_class = main.WorkerHeartbeat
    original_heartbeat = main._WORKER_HEARTBEAT

    class RecordedHeartbeat:
        def __init__(self, **kwargs):
            self.mode = kwargs['runtime_mode']

        def start(self):
            started_heartbeats.append(self.mode)

    main.WorkerHeartbeat = RecordedHeartbeat
    original_poll, original_serve = main.poll_for_jobs, main.serve_push_trigger
    main.poll_for_jobs = lambda: started.append("poll")
    main.serve_push_trigger = lambda *a, **k: started.append("push")
    original_mode = os.environ.pop("AEQ_WORKER_MODE", None)
    try:
        main.run_worker()
        assert started == ["poll"], started

        started.clear()
        main.run_worker("push")
        assert started == ["push"], started
        assert started_heartbeats == ["poll", "push"], "startup must start the configured heartbeat"

        try:
            main.run_worker("sometimes")
        except SystemExit as exit_error:
            assert "poll" in str(exit_error), str(exit_error)
        else:
            raise AssertionError("an unrecognized mode must refuse rather than guess")
    finally:
        main.WorkerHeartbeat = original_heartbeat_class
        main._WORKER_HEARTBEAT = original_heartbeat
        main.poll_for_jobs = original_poll
        main.serve_push_trigger = original_serve
        if original_mode is not None:
            os.environ["AEQ_WORKER_MODE"] = original_mode


def test_start_mode_fixture_controls():
    original = main.run_worker
    source = inspect.getsource(original)
    anchor = 'resolved = (mode or os.getenv("AEQ_WORKER_MODE") or "poll")'
    assert source.count(anchor) == 1
    cases = [
        (source + '\n# Harmless startup-fixture control.\n', None),
        (source.replace(anchor, 'resolved = (mode or os.getenv("AEQ_WORKER_MODE") or "push")'), "['push']"),
        (source.replace('_WORKER_HEARTBEAT.start()', 'pass'), 'startup must start the configured heartbeat'),
    ]
    try:
        for modified, expected in cases:
            namespace = dict(main.__dict__)
            exec(compile(modified, main.__file__, 'exec'), namespace)
            main.run_worker = types.FunctionType(namespace['run_worker'].__code__, main.__dict__, argdefs=original.__defaults__)
            try:
                test_the_default_start_mode_is_still_polling()
            except AssertionError as error:
                if expected is None or expected not in str(error):
                    raise
            else:
                if expected is not None:
                    raise AssertionError('Broken startup behavior escaped the fixture')
    finally:
        main.run_worker = original
    test_the_default_start_mode_is_still_polling()


def test_the_executor_survives_a_run_that_raises():
    """A drain thread that dies leaves a pool answering 202 and executing
    nothing — the exact 'looks fine, does nothing' failure this lane removes."""
    done = threading.Event()
    seen = []

    def execute(run_id):
        seen.append(run_id)
        if len(seen) == 1:
            raise RuntimeError("boom")
        done.set()
        return "processed"

    executor = main.RunTriggerExecutor(execute=execute, workers=1)
    executor.submit("run-one")
    executor._queue.join()
    executor.submit("run-two")
    assert done.wait(timeout=10), seen
    assert seen == ["run-one", "run-two"], seen


def test_a_duplicate_push_is_accepted_and_deduplicated():
    """De-duplication is an efficiency, not the safety property — so it must not
    reject, because the app's planner-facing answer ('something has it') is true
    either way."""
    executor = main.RunTriggerExecutor(execute=lambda run_id: "processed", workers=1)
    with executor._lock:
        executor._inflight.add("run-one")
    reference, state = executor.submit("run-one")
    assert state == "already_queued", state
    assert reference, "a duplicate still gets its own job reference"


# ── An acceptance has to mean something ─────────────────────────────────────


def test_a_full_pool_refuses_instead_of_accepting_what_it_may_never_start():
    """202 is a promise, made before any work happens, by a process that may be
    reclaimed in a minute. An unbounded queue turns that promise into a pile: the
    planner is told a worker took the run, and the run is never started or even
    failed. Refusing past the bound keeps 'accepted' meaning 'there is a slot'."""
    blocked = threading.Event()
    executor = main.RunTriggerExecutor(
        execute=lambda run_id: blocked.wait(timeout=10) and "processed",
        workers=1,
        max_queued=1,
    )
    try:
        # One is picked up by the (blocked) drain thread; one fills the queue.
        _, first = executor.submit("run-one")
        assert first == "queued", first
        for _ in range(200):
            if executor._queue.qsize() == 0 and len(executor.pending_run_ids()) == 1:
                break
            time.sleep(0.01)
        _, second = executor.submit("run-two")
        assert second == "queued", second

        _, third = executor.submit("run-three")
        assert third == "refused_full", third
        # A refused run was never taken on: nothing may go on believing this
        # process has it.
        assert "run-three" not in executor.pending_run_ids(), executor.pending_run_ids()
    finally:
        blocked.set()


def test_a_refused_push_answers_503_with_the_reason_not_202():
    """The app turns a non-2xx into a planner-visible 'nothing took it, here is
    why'. Answering 202 here would be the same lie as a queued run nothing will
    ever look at."""
    server = _Server(submit_state="refused_full")
    try:
        status, body = server.request("POST", main.MODEL_RUN_DISPATCH_PATH, _dispatch_body(), token=TOKEN)
        assert status == 503, status
        assert body["error"] == "pool_at_capacity", body
        assert "still queued" in body["detail"], body
    finally:
        server.close()


def test_shutdown_finishes_what_was_accepted_and_names_what_it_could_not():
    """The failure that must not be silent. The trigger answers and executes
    afterwards, so a platform that reclaims an idle-looking instance can stop one
    mid-run — and in push-only mode there is no poller to notice. Draining is the
    first defence; NAMING the runs it could not finish is the second, because a
    dropped run has to leave a trace with a run id in it."""
    release = threading.Event()
    started = threading.Event()

    def execute(run_id):
        started.set()
        release.wait(timeout=10)
        return "processed"

    executor = main.RunTriggerExecutor(execute=execute, workers=1)
    executor.submit("run-one")
    assert started.wait(timeout=10)

    # Grace expires with the run still going: it is reported, not swallowed.
    unfinished = executor.wait_for_drain(0.05)
    assert unfinished == ["run-one"], unfinished

    release.set()
    assert executor.wait_for_drain(10) == [], executor.pending_run_ids()


# ── The concurrency knob ────────────────────────────────────────────────────


def test_more_than_one_run_per_process_is_refused_with_the_real_reason():
    """The most dangerous setting this worker could offer. Two runs in one
    process would not merely be slow — AequilibraE keeps the open project in a
    process-wide global, so run A would validate and CALIBRATE against run B's
    counts, for a different study area, and the wrong number would look exactly
    like a right one on the surface that decides a claim tier."""
    assert main.resolve_max_concurrent_runs({}) == 1
    assert main.resolve_max_concurrent_runs({"AEQ_MAX_CONCURRENT_RUNS": "1"}) == 1
    assert main.resolve_max_concurrent_runs({"AEQ_MAX_CONCURRENT_RUNS": "  "}) == 1

    try:
        main.resolve_max_concurrent_runs({"AEQ_MAX_CONCURRENT_RUNS": "4"})
    except SystemExit as exit_error:
        message = str(exit_error)
        # The refusal names the real cause and the real alternative, rather than
        # clamping to 1 and leaving the operator believing they got concurrency.
        assert "process" in message, message
        assert "counts" in message or "calibrat" in message, message
        assert "instances" in message, message
    else:
        raise AssertionError("a concurrency above 1 must be refused, not clamped")

    try:
        main.resolve_max_concurrent_runs({"AEQ_MAX_CONCURRENT_RUNS": "lots"})
    except SystemExit as exit_error:
        assert "whole number" in str(exit_error), str(exit_error)
    else:
        raise AssertionError("an unparseable value must be refused, not ignored")


def test_the_counts_a_run_validates_against_are_not_process_state():
    """The other half of the same defect: a module global holding 'the current
    run's counts'. The artifact stage validates a run against a count set the
    ASSIGNMENT stage resolved, and it can run in a different process — so the
    path has to travel with the run, not with whatever the process did last."""
    assert not hasattr(main, "_active_counts_path"), (
        "a module-global counts path is what let one run be validated against another's stations"
    )
    # It is a required keyword on the calibration entrypoint: a caller cannot
    # forget it and silently fall back to a default count set.
    import inspect
    calibration_params = inspect.signature(main._run_calibration).parameters
    assert calibration_params["counts_path"].kind is inspect.Parameter.KEYWORD_ONLY
    assert calibration_params["counts_path"].default is inspect.Parameter.empty

    # And validation takes it per call, defaulting only to the configured file.
    validation_params = inspect.signature(main._run_count_validation).parameters
    assert "counts_path" in validation_params


def test_a_draining_worker_refuses_new_pushes_instead_of_leaving_them_hanging():
    """`shutdown()` stops the accept loop but leaves the socket BOUND, so a push
    arriving during the drain window would be accepted by the kernel into the
    backlog and never answered — the app would wait out its own timeout before
    telling the planner anything. Closing the listener first turns that into an
    immediate refusal, which the app reports as 'nothing took this run'."""
    drained = []

    class _Dispatcher:
        def submit(self, run_id):
            return "job-reference-1", "queued"

        def pending_run_ids(self):
            return []

        def wait_for_drain(self, timeout_seconds):
            drained.append(timeout_seconds)
            # Long enough that a still-bound socket is measurably a hang: a real
            # drain lasts minutes, so the window under test is the drain itself,
            # not the moment after it.
            time.sleep(1.5)
            return []

    dispatcher = _Dispatcher()
    server = main.build_trigger_server(TOKEN, dispatcher.submit, host="127.0.0.1", port=0)
    port = server.server_address[1]
    serving = threading.Thread(
        target=main._serve_until_drained, args=(server, dispatcher), daemon=True
    )
    serving.start()
    time.sleep(0.2)

    threading.Thread(target=server.shutdown, daemon=True).start()
    time.sleep(0.1)

    # The distinction that matters is REFUSED vs HUNG: a bound-but-unserved
    # socket also "fails", eventually, by timing out — which is the ten seconds
    # of silence this exists to remove. So the refusal has to be fast.
    started = time.monotonic()
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.request("GET", main.TRIGGER_HEALTH_PATH)
        status = conn.getresponse().status
        raise AssertionError(f"a draining worker was still accepting pushes ({status})")
    except TimeoutError:
        raise AssertionError(
            "a push during the drain window hung on a still-bound socket instead of being refused"
        )
    except (ConnectionError, OSError):
        pass
    elapsed = time.monotonic() - started
    assert elapsed < 0.75, f"the refusal took {elapsed:.2f}s, which is a hang, not a refusal"

    serving.join(timeout=10)
    assert not serving.is_alive(), "the serve loop never finished draining"
    assert drained, "shutdown must wait for accepted runs before exiting"


def test_two_threads_in_one_process_cannot_execute_two_stages_at_once():
    """`AEQ_WORKER_MODE=both` runs the poll loop and the push drain in ONE
    process. The atomic claim stops them taking the same stage; it does nothing
    about them taking two DIFFERENT stages, of two different runs, and executing
    them side by side — which is precisely the corruption AEQ_MAX_CONCURRENT_RUNS
    is refused above 1 to prevent, arriving through the other door. AequilibraE
    keeps the open project in a process-global, so the second run's
    `Project.open()` redirects the first run's assignment at the second run's
    database, and the wrong number looks exactly like a right one.

    So execution is serialized process-wide. This pins that a second thread
    WAITS rather than interleaving."""
    overlapped = []
    inside = threading.Event()
    release = threading.Event()
    entered_second = threading.Event()

    def fake_claim(stage_id, payload):
        # Runs inside the lock. The first caller parks here holding it.
        if stage_id == "stage-a":
            inside.set()
            release.wait(timeout=10)
        else:
            overlapped.append(inside.is_set() and not release.is_set())
            entered_second.set()
        return False

    original = main.sb_claim_stage
    main.sb_claim_stage = fake_claim
    try:
        first = threading.Thread(
            target=main.process_stage,
            args=({"id": "stage-a", "run_id": RUN_ID, "stage_name": "AequilibraE Setup", "sort_order": 1},),
            daemon=True,
        )
        first.start()
        assert inside.wait(timeout=10), "the first stage never started"

        second = threading.Thread(
            target=main.process_stage,
            args=({"id": "stage-b", "run_id": RUN_ID, "stage_name": "AequilibraE Setup", "sort_order": 1},),
            daemon=True,
        )
        second.start()
        # The second stage must NOT have run while the first held the lock.
        assert not entered_second.wait(timeout=1.0), (
            "a second stage executed while another was mid-flight in the same process"
        )

        release.set()
        assert entered_second.wait(timeout=10), "the second stage never got its turn"
        assert overlapped == [False], overlapped
        first.join(timeout=10)
        second.join(timeout=10)
    finally:
        release.set()
        main.sb_claim_stage = original


def test_the_push_config_puts_the_drain_window_where_fly_reads_it():
    """The mitigation for an accepted run that vanishes is the shutdown drain,
    and the drain only happens if the platform waits. In TOML a bare key belongs
    to the last table header above it, so `kill_timeout` written after
    `[http_service]` or `[[vm]]` — which is where the explanation naturally wants
    to sit — is filed under that table, silently unread, leaving Fly's 5-second
    default while this file and DEPLOY.md both claim five minutes."""
    import tomllib

    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "fly.push.toml"), "rb") as handle:
        config = tomllib.load(handle)

    assert config.get("kill_timeout") == "5m", config.get("kill_timeout")
    assert config.get("kill_signal") == "SIGTERM", config.get("kill_signal")
    # Not swallowed by the health check or the vm block.
    assert "kill_timeout" not in config["http_service"]["checks"][0]
    assert "kill_timeout" not in config["vm"][0]
    # The worker's own grace must fit inside what the platform allows.
    assert config["env"]["AEQ_SHUTDOWN_GRACE_SECONDS"] == "300"
    # And the mode that opens a port is the one this file deploys.
    assert config["env"]["AEQ_WORKER_MODE"] == "push"
    assert config["http_service"]["internal_port"] == 8080


def test_neither_fly_config_ships_one_operator_s_region():
    """A region baked into a shared config is one place's convenience presented
    as everyone's default. `fly launch` asks; this repo does not answer."""
    import tomllib

    here = os.path.dirname(os.path.abspath(__file__))
    for name in ("fly.toml", "fly.push.toml"):
        with open(os.path.join(here, name), "rb") as handle:
            config = tomllib.load(handle)
        assert "primary_region" not in config, name


def test_the_run_work_directory_is_not_named_for_one_place():
    """A default scratch path named for a single county put one jurisdiction's
    name on every run's working directory, anywhere in the world — and stated
    something untrue about a run in Ohio."""
    assert not hasattr(main, "PILOT_WORK_DIR")
    assert "nevada" not in main.RUN_WORK_ROOT.lower(), main.RUN_WORK_ROOT
    assert "pilot" not in main.RUN_WORK_ROOT.lower(), main.RUN_WORK_ROOT


def test_stage_and_run_writes_require_the_exact_returned_record():
    from unittest import mock

    for writer, table in ((main.sb_patch_stage, "model_run_stages"), (main.sb_patch_run, "model_runs")):
        payload = {"status": "succeeded", "completed_at": "2026-10-08T07:00:00+00:00"}
        response = mock.Mock(status_code=200)
        response.json.return_value = [{"id": RUN_ID, "status": "succeeded", "completed_at": "2026-10-08T07:00:00Z", "extra": "allowed"}]
        with mock.patch.object(main.requests, "patch", return_value=response) as patch:
            writer(RUN_ID, payload)
        assert patch.call_args.kwargs.get("timeout") == 30, "state writes need a bounded transport"
        assert patch.call_args.kwargs["headers"]["Prefer"] == "return=representation"
        assert patch.call_args.args[0].endswith(f"/{table}?id=eq.{RUN_ID}")


def test_stage_and_run_writes_refuse_failed_empty_or_different_receipts():
    from unittest import mock

    correct = {"id": RUN_ID, "status": "succeeded", "log_tail": "original"}
    receipts = [
        (503, [correct]), (403, [correct]), (204, None), (200, []),
        (200, correct), (200, [{**correct, "id": "other"}]),
        (200, [{**correct, "status": "running"}]),
        (200, [correct] * 2),
        (200, [{"id": RUN_ID, "status": "succeeded", "log_tail": "different"}]),
    ]
    for writer in (main.sb_patch_stage, main.sb_patch_run):
        for status, rows in receipts:
            response = mock.Mock(status_code=status, text="private response must not appear")
            response.json.return_value = rows
            with mock.patch.object(main.requests, "patch", return_value=response):
                try:
                    writer(RUN_ID, {"status": "succeeded", "log_tail": "original"})
                except RuntimeError as error:
                    assert "unconfirmed" in str(error)
                    assert "private response" not in str(error)
                else:
                    raise AssertionError(f"unconfirmed state write accepted: {status}, {rows}")


def test_stage_write_lost_ack_does_not_overwrite_possible_success_with_failure():
    import contextlib
    import io
    import tempfile
    from unittest import mock

    for lost_table in ("model_run_stages", "model_runs"):
        stage_patches = []
        def patch(url, *, headers, json, timeout=None):
            if "model_run_stages" in url:
                stage_patches.append(dict(json))
            if f"/{lost_table}?" in url and json.get("status") == "succeeded":
                raise main.requests.Timeout("synthetic write committed, acknowledgement lost")
            response = mock.Mock(status_code=200)
            response.json.return_value = [{"id": RUN_ID, **json}]
            return response

        output = io.StringIO()
        with tempfile.TemporaryDirectory() as work, contextlib.redirect_stdout(output), \
             mock.patch.object(main, "RUN_WORK_ROOT", work), \
             mock.patch.object(main, "sb_claim_stage", return_value=True), \
             mock.patch.object(main, "sb_get_run", return_value={}), \
             mock.patch.object(main, "ensure_dynamic_package", return_value={"package_dir": work, "bbox": [0, 0, 1, 1]}), \
             mock.patch.object(main, "stage_setup", return_value={"log": "synthetic completed computation"}), \
             mock.patch.object(main.requests, "patch", side_effect=patch), \
             mock.patch.object(main.requests, "get", return_value=mock.Mock(status_code=200, json=lambda: [])):
            try:
                main.process_stage({"id": RUN_ID, "run_id": RUN_ID, "stage_name": "AequilibraE Setup"})
            except RuntimeError as error:
                assert "unconfirmed" in str(error)
            else:
                raise AssertionError("worker continued after an uncertain state write")
        assert [item["status"] for item in stage_patches] == ["succeeded"], stage_patches
        if lost_table == "model_run_stages":
            assert "Setup succeeded" not in output.getvalue(), output.getvalue()
        assert "complete!" not in output.getvalue(), output.getvalue()


def test_run_completion_requires_a_confirmed_stage_list():
    import contextlib
    import io
    import tempfile
    from unittest import mock

    cases = [(200, [], True), (200, [{"status": "running"}], False),
             (200, None, None), (200, {}, None), (200, False, None),
             (200, "", None), (503, [], None), (403, [], None),
             (200, ValueError("private invalid JSON"), None),
             (200, main.requests.Timeout("private transport detail"), None)]
    for status, rows, complete in cases:
        response = mock.Mock(status_code=status)
        response.json.side_effect = rows if isinstance(rows, ValueError) else None
        response.json.return_value = rows
        get_args = {"side_effect": rows} if isinstance(rows, main.requests.RequestException) else {"return_value": response}
        output = io.StringIO()
        with tempfile.TemporaryDirectory() as work, contextlib.redirect_stdout(output), \
             mock.patch.object(main, "RUN_WORK_ROOT", work), \
             mock.patch.object(main, "sb_claim_stage", return_value=True), \
             mock.patch.object(main, "sb_get_run", return_value={}), \
             mock.patch.object(main, "ensure_dynamic_package", return_value={"package_dir": work, "bbox": [0, 0, 1, 1]}), \
             mock.patch.object(main, "stage_setup", return_value={"log": "synthetic completed computation"}), \
             mock.patch.object(main, "sb_patch_stage") as stage_write, \
             mock.patch.object(main, "sb_patch_run") as run_write, \
             mock.patch.object(main.requests, "get", **get_args) as get:
            try:
                main.process_stage({"id": RUN_ID, "run_id": RUN_ID, "stage_name": "AequilibraE Setup"})
            except RuntimeError as error:
                assert complete is None, (status, rows, str(error))
                assert "completion read unconfirmed" in str(error)
                assert "private" not in str(error)
            else:
                assert complete is not None, f"Unconfirmed completion accepted: {status}, {rows}"
            assert get.call_args.kwargs.get("timeout") == 30
            assert get.call_args.args[0].endswith(f"model_run_stages?run_id=eq.{RUN_ID}&status=neq.succeeded")
            assert [c.args[1]["status"] for c in run_write.call_args_list] == (["running", "succeeded"] if complete else ["running"])
            assert [c.args[1]["status"] for c in stage_write.call_args_list] == ["succeeded"]
            assert ("complete!" in output.getvalue()) == bool(complete)


def test_claim_requires_exact_receipt_and_distinguishes_uncertainty_from_loss():
    from unittest import mock

    payload = {"status": "running", "started_at": "2026-10-08T07:00:00+00:00"}
    valid = {"id": RUN_ID, **payload}
    cases = [(200, [], False), (200, [{**valid, "started_at": "2026-10-08T07:00:00Z", "extra": "allowed"}], True),
             (503, [], None), (204, None, None), (201, [valid], None),
             (200, valid, None), (200, [valid, valid], None),
             (200, [{**valid, "id": "other"}], None),
             (200, [{**valid, "status": "queued"}], None),
             (200, [{"id": RUN_ID, "status": "running"}], None)]
    for status, rows, expected in cases:
        response = mock.Mock(status_code=status, text="private response")
        response.json.return_value = rows
        with mock.patch.object(main.requests, "patch", return_value=response) as patch:
            try:
                actual = main.sb_claim_stage(RUN_ID, payload)
            except main.WorkerStateWriteUnconfirmed as error:
                assert expected is None
                assert "private" not in str(error)
            else:
                assert expected is not None, f"Unconfirmed claim accepted: {status}, {rows}"
                assert actual is expected
        assert patch.call_args.kwargs.get("timeout") == 30
        assert patch.call_args.args[0].endswith(f"model_run_stages?id=eq.{RUN_ID}&status=eq.queued")
    for error in (main.requests.Timeout("private transport"), ValueError("private JSON")):
        response = mock.Mock(status_code=200)
        response.json.side_effect = error
        with mock.patch.object(main.requests, "patch", return_value=response):
            try:
                main.sb_claim_stage(RUN_ID, payload)
            except main.WorkerStateWriteUnconfirmed as caught:
                assert "private" not in str(caught)
            else:
                raise AssertionError("Claim uncertainty was treated as a definite outcome")


def test_kpi_insert_requires_exact_receipt_and_preserves_null():
    from unittest import mock
    payload = {"run_id": RUN_ID, "value": None, "breakdown_json": {"status": "unassessed"}}
    row = {"id": "synthetic-kpi", **payload}
    for status, rows, accepted in ((201, [row], True), (503, [row], False), (204, None, False), (201, [], False), (201, [row, row], False), (201, [payload], False), (201, [{**row, "run_id": "other"}], False), (201, [{k: v for k, v in row.items() if k != "value"}], False), (201, [{**row, "value": 0}], False)):
        response = mock.Mock(status_code=status, text="private response")
        response.json.return_value = rows
        with mock.patch.object(main.requests, "post", return_value=response) as post:
            if accepted:
                main.sb_post_kpi(payload)
            else:
                try:
                    main.sb_post_kpi(payload)
                except main.WorkerStateWriteUnconfirmed as error:
                    assert "private response" not in str(error)
                else:
                    raise AssertionError(f"unconfirmed KPI insert accepted: {status}")
        assert post.call_count == 1
        assert post.call_args.kwargs["timeout"] == 30
        assert post.call_args.kwargs["headers"]["Prefer"] == "return=representation"
        assert post.call_args.kwargs["json"] == payload


def test_insert_receipts_preserve_json_value_kinds():
    from unittest import mock
    cases = [(0, False, False), (False, 0, False), (None, 0, False),
             ({"method": {"accepted": False}}, {"method": {"accepted": 0}}, False),
             ({"values": [False, 1]}, {"values": [0, 1]}, False),
             (1, 1.0, True), ({"values": [0, None, False]}, {"values": [0.0, None, False]}, True)]
    for writer in (main.sb_post_kpi, main.sb_post_artifact):
        for expected, actual, accepted in cases:
            payload = {"run_id": RUN_ID, "metadata_json": expected}
            response = mock.Mock(status_code=201, json=lambda: [{"id": "synthetic-record", **payload, "metadata_json": actual}])
            with mock.patch.object(main.requests, 'post', return_value=response) as post:
                try:
                    writer(payload)
                except main.WorkerStateWriteUnconfirmed:
                    assert not accepted, 'equivalent JSON number was refused'
                else:
                    assert accepted, 'receipt conflated JSON value kinds'
                assert post.call_count == 1


def test_kpi_insert_transport_or_json_uncertainty_does_not_retry():
    from unittest import mock
    for problem in (main.requests.Timeout("private transport"), ValueError("private JSON")):
        response = mock.Mock(status_code=201)
        response.json.side_effect = problem
        with mock.patch.object(main.requests, "post", return_value=response) as post:
            try:
                main.sb_post_kpi({"value": None})
            except main.WorkerStateWriteUnconfirmed as error:
                assert "private" not in str(error)
            else:
                raise AssertionError("uncertain KPI receipt accepted")
        assert post.call_count == 1
    with mock.patch.object(main.requests, "post", side_effect=main.requests.Timeout("private transport")) as post:
        try:
            main.sb_post_kpi({"value": None})
        except main.WorkerStateWriteUnconfirmed:
            pass
        else:
            raise AssertionError("KPI transport failure accepted")
        assert post.call_count == 1


def test_uncertain_kpi_insert_stops_stage_without_terminal_rewrite():
    import tempfile
    from unittest import mock
    def setup(*args, **kwargs):
        main.sb_post_kpi({"run_id": RUN_ID, "value": None})
        return {"log": "must not report this"}
    with tempfile.TemporaryDirectory() as work, \
         mock.patch.object(main, "RUN_WORK_ROOT", work), \
         mock.patch.object(main, "sb_claim_stage", return_value=True), \
         mock.patch.object(main, "sb_get_run", return_value={}), \
         mock.patch.object(main, "ensure_dynamic_package", return_value={"package_dir": work, "bbox": [0, 0, 1, 1]}), \
         mock.patch.object(main, "stage_setup", side_effect=setup), \
         mock.patch.object(main.requests, "post", side_effect=main.requests.Timeout("acknowledgement lost")), \
         mock.patch.object(main, "sb_patch_stage") as stage_write, \
         mock.patch.object(main, "sb_patch_run") as run_write:
        try:
            main.process_stage({"id": RUN_ID, "run_id": RUN_ID, "stage_name": "AequilibraE Setup"})
        except main.WorkerStateWriteUnconfirmed:
            pass
        else:
            raise AssertionError("stage continued after uncertain KPI insert")
        stage_write.assert_not_called()
        assert all(call.args[1]["status"] == "running" for call in run_write.call_args_list)


def test_artifact_insert_requires_exact_retained_receipt():
    from unittest import mock
    payload = {"run_id": RUN_ID, "value": None, "breakdown_json": {"status": "unassessed"}}
    row = {"id": "synthetic-kpi", **payload}
    for status, rows, accepted in ((201, [row], True), (503, [row], False), (204, None, False), (201, [], False), (201, [row, row], False), (201, [payload], False), (201, [{**row, "run_id": "other"}], False), (201, [{k: v for k, v in row.items() if k != "value"}], False), (201, [{**row, "value": 0}], False)):
        response = mock.Mock(status_code=status, text="private response")
        response.json.return_value = rows
        with mock.patch.object(main.requests, "post", return_value=response) as post:
            if accepted:
                assert main.sb_post_artifact(payload) == row
            else:
                try:
                    main.sb_post_artifact(payload)
                except main.WorkerStateWriteUnconfirmed as error:
                    assert "private response" not in str(error)
                else:
                    raise AssertionError(f"unconfirmed artifact insert accepted: {status}")
        assert post.call_count == 1
        assert post.call_args.kwargs["timeout"] == 30
        assert post.call_args.kwargs["headers"]["Prefer"] == "return=representation"
        assert post.call_args.kwargs["json"] == payload



def test_volume_geojson_retains_registration_uncertainty():
    import hashlib
    import tempfile
    from pathlib import Path
    from unittest import mock
    for uncertain in (False, True):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            (root / "aeq_project").mkdir()
            (root / "aeq_project/project_database.sqlite").touch()
            (root / "run_output").mkdir()
            (root / "run_output/link_volumes.csv").write_text("link_id,PCE_tot\n1,25.4\n2,0\n3,12\n")
            # Link 2 carries nothing and link 3 has no shape. The volume download
            # labels in model-run-manager.tsx promise the map file leaves both out.
            shapes = {1: '{"type":"LineString","coordinates":[[0,0],[1,1]]}', 2: '{"type":"LineString","coordinates":[[1,1],[2,2]]}', 3: None}
            connection = mock.Mock()
            connection.execute.side_effect = lambda _sql, params: mock.Mock(
                fetchone=lambda: (params[0], "local", "Synthetic link", shapes[params[0]]))
            calls = []
            def post(url, **kwargs):
                calls.append((url, kwargs))
                if "/storage/" in url:
                    assert kwargs["timeout"] == 60
                    assert kwargs["headers"]["x-upsert"] == "false"
                    return mock.Mock(status_code=201)
                if uncertain:
                    raise main.requests.Timeout("synthetic registration acknowledgement lost")
                payload = kwargs["json"]["p_payload"]
                retained_bytes = (root / "run_output/volumes.geojson").read_bytes()
                assert payload["content_hash"] == hashlib.sha256(retained_bytes).hexdigest()
                assert payload["metadata_json"]["features"] == 1
                mapped = [(f["properties"]["link_id"], f["properties"]["pce_tot"]) for f in main.json.loads(retained_bytes)["features"]]
                assert mapped == [(1, 25)]
                return mock.Mock(status_code=200, json=lambda: {**payload, "attempt_id": None})
            original_connect = main.sqlite3.connect
            with mock.patch.dict(main.os.environ, {"OPENPLAN_DEPLOYMENT_ID": "synthetic"}), mock.patch.object(main.sqlite3, "connect", side_effect=lambda path,*a,**k: connection if str(path).endswith("project_database.sqlite") else original_connect(path,*a,**k)), mock.patch.object(main.requests, "post", side_effect=post), mock.patch.object(main.requests, "get", side_effect=lambda *a, **k: mock.Mock(status_code=200, content=(root / "run_output/volumes.geojson").read_bytes())):
                try:
                    result = main.publish_volume_geojson(RUN_ID, "22222222-2222-4222-8222-222222222222", work, "synthetic-engine", {}, workspace_id=RUN_ID)
                except main.WorkerStateWriteUnconfirmed:
                    assert uncertain
                else:
                    if uncertain:
                        raise AssertionError("uncertain GeoJSON registration swallowed")
                    assert "Uploaded volumes GeoJSON (1 features)" in result
                    first_bytes=(root / "run_output/volumes.geojson").read_bytes()
                    first_inode=(root / "run_output/volumes.geojson").stat().st_ino
                    main.publish_volume_geojson(RUN_ID, "22222222-2222-4222-8222-222222222222", work, "synthetic-engine", {}, workspace_id=RUN_ID)
                    assert (root / "run_output/volumes.geojson").read_bytes()==first_bytes
                    assert (root / "run_output/volumes.geojson").stat().st_ino==first_inode
                    (root / "run_output/volumes.geojson").write_bytes(b"changed local map")
                    try:
                        main.publish_volume_geojson(RUN_ID, "22222222-2222-4222-8222-222222222222", work, "synthetic-engine", {}, workspace_id=RUN_ID)
                    except main.WorkerStateWriteUnconfirmed:
                        pass
                    else:
                        raise AssertionError("changed local map was overwritten")
                    assert (root / "run_output/volumes.geojson").read_bytes()==b"changed local map"
            assert len(calls) == (2 if uncertain else 3), calls
            assert connection.close.call_count == (1 if uncertain else 3)


def test_volume_geojson_missing_database_remains_explicit():
    import tempfile
    from unittest import mock
    with tempfile.TemporaryDirectory() as work, mock.patch.object(main.requests, "post") as post:
        result = main.publish_volume_geojson(RUN_ID, "22222222-2222-4222-8222-222222222222", work, "synthetic-engine", {}, workspace_id=RUN_ID)
    assert "Skipped GeoJSON generation because project database was missing" in result
    post.assert_not_called()


def test_geojson_storage_requires_exact_bytes_and_reconciles_lost_upload():
    import hashlib
    from unittest import mock
    data = b'{"type":"FeatureCollection","features":[]}'
    for status, retained, accepted in ((200, data, True), (200, b"changed", False), (404, data, False)):
        with mock.patch.object(main.requests, "post", side_effect=main.requests.Timeout("lost upload acknowledgement")) as post, mock.patch.object(main.requests, "get", return_value=mock.Mock(status_code=status, content=retained)) as get:
            try:
                reference = main.upload_volume_geojson_bytes(RUN_ID, "stage", data)
            except main.WorkerStateWriteUnconfirmed:
                assert not accepted
            else:
                if not accepted:
                    raise AssertionError("unverified GeoJSON bytes accepted")
                assert hashlib.sha256(data).hexdigest() in reference
            assert post.call_count == 1 and get.call_count == 1
            assert post.call_args.kwargs["headers"]["x-upsert"] == "false"
            assert get.call_args.kwargs["timeout"] == 60


TESTS = [value for name, value in sorted(globals().items()) if name.startswith("test_")]

if __name__ == "__main__":
    failures = 0
    for test in TESTS:
        try:
            test()
            print(f"ok  {test.__name__}")
        except AssertionError as error:
            failures += 1
            print(f"FAIL {test.__name__}: {error}")
    print()
    if failures:
        print(f"{failures} of {len(TESTS)} push-trigger checks FAILED.")
        sys.exit(1)
    print(f"{len(TESTS)} push-trigger checks passed.")
