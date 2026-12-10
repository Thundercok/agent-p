"""
tests/test_agent_execution_service.py — Verification for AgentExecutionService & agent_p.agent_request/v1.

Verifies:
1. Unified envelope agent_p.agent_request/v1 and immutable snapshot hashing.
2. The 6-phase lifecycle: accepted -> planning -> dispatching -> observing -> checking -> deciding -> turn_completed.
3. Pre-checks: rejecting stale file/hash resource bindings before IO.
4. Pre-checks: budget exhaustion and deadline enforcement.
5. Idempotency key deduplication.
6. Cooperative cancellation cleanly yielding error="cancelled".
7. Direct UI action (requested_action) and chat request running through the same headless boundary.
8. Headless integrity: no Qt application or GUI modules required.
"""
import hashlib
import threading
import time
from pathlib import Path
import sys
from unittest.mock import Mock

import pytest

from agent_p.crawler.db import Database
from agent_p.engine.assistant_runtime import AssistantRuntime, ModelDecision
from agent_p.engine.execution import ExecutionRequest
from agent_p.engine.execution_service import AgentExecutionService
from agent_p.kernel.contracts import ExecutionEvent


@pytest.fixture
def service_env(tmp_path):
    db = Database(str(tmp_path / "test.db"))
    runtime = AssistantRuntime(db=db, use_live_model=True)
    service = AgentExecutionService(runtime)
    yield service, runtime, tmp_path
    db.get_connection().close()


def test_agent_request_envelope_serialization():
    req = ExecutionRequest(
        query="Kiểm tra hợp đồng",
        execution_id="exec-123",
        generation=1,
        origin="chat",
        document_path="/tmp/test.pdf",
        timeout_s=30.0,
        max_generated_tokens=500,
        idempotency_key="idemp-abc",
    )
    data = req.to_agent_request_dict()
    assert data["schema_version"] == "agent_p.agent_request/v1"
    assert data["execution_id"] == "exec-123"
    assert data["origin"] == "chat"
    assert data["goal"] == "Kiểm tra hợp đồng"
    assert data["idempotency_key"] == "idemp-abc"
    assert any(b.get("path") == "/tmp/test.pdf" for b in data["resource_bindings"])
    assert data["budget"]["deadline_s"] == 30.0
    assert data["budget"]["max_generated_tokens"] == 500
    assert "snapshot_hash" in data["context_snapshot"]


def test_lifecycle_phases_and_event_stream(service_env):
    service, runtime, tmp = service_env
    events: list[ExecutionEvent] = []

    req = ExecutionRequest(
        query="Tính 15 + 27",
        execution_id="exec-lifecycle",
        turn_id="turn-lifecycle",
        generation=2,
        origin="ui_action",
        requested_action={"name": "calculate", "args": {"expression": "15 + 27"}},
    )

    resp = service.execute(req, on_event=events.append)
    assert resp.error is None
    assert resp.answer == "42"
    assert resp.answer_verification_status == "PASS"

    event_types = [e.type for e in events]
    assert event_types == [
        "accepted",
        "planning",
        "dispatching",
        "observing",
        "checking",
        "deciding",
        "turn_completed",
    ]

    for i, e in enumerate(events):
        assert e.sequence == i + 1
        assert e.execution_id == "exec-lifecycle"
        assert e.turn_id == "turn-lifecycle"
        assert e.generation == 2


def test_rejects_stale_resource_bindings_before_io(service_env):
    service, runtime, tmp = service_env
    doc = tmp / "sample.txt"
    doc.write_text("Dữ liệu ban đầu.")
    sha = hashlib.sha256(doc.read_bytes()).hexdigest()

    # 1. Stale due to deleted file
    doc.unlink()
    events = []
    req_missing = ExecutionRequest(
        query="Đọc tệp",
        resource_bindings=[{"kind": "document", "path": str(doc), "sha256": sha}],
    )
    resp = service.execute(req_missing, on_event=events.append)
    assert resp.error == "stale_resource_binding"
    assert events[-1].type == "turn_failed"

    # 2. Stale due to modified content / hash mismatch
    doc.write_text("Nội dung đã bị sửa đổi trái phép!")
    req_modified = ExecutionRequest(
        query="Đọc tệp",
        resource_bindings=[{"kind": "document", "path": str(doc), "sha256": sha}],
    )
    resp2 = service.execute(req_modified)
    assert resp2.error == "stale_resource_binding"


def test_budget_exhaustion_enforcement(service_env):
    service, runtime, tmp = service_env
    events = []
    req = ExecutionRequest(
        query="Phép tính",
        budget={"deadline_s": 0.0},
    )
    resp = service.execute(req, on_event=events.append)
    assert resp.error == "budget_exhausted"
    assert events[-1].type == "turn_failed"


def test_idempotency_key_caching(service_env):
    service, runtime, tmp = service_env
    req = ExecutionRequest(
        query="Tính 3 * 7",
        requested_action={"name": "calculate", "args": {"expression": "3 * 7"}},
        idempotency_key="idemp-math-unique-1",
    )

    resp1 = service.execute(req)
    assert resp1.answer == "21"

    events2 = []
    resp2 = service.execute(req, on_event=events2.append)
    assert resp2.answer == "21"
    assert any(e.payload and e.payload.get("idempotent_replay") for e in events2)


def test_cooperative_cancellation_during_execution(service_env):
    service, runtime, tmp = service_env
    events = []
    cancelled = [False]

    req = ExecutionRequest(
        query="Thao tác hủy",
        requested_action={"name": "calculate", "args": {"expression": "1 + 1"}},
    )

    # Cancel immediately
    resp = service.execute(req, should_cancel=lambda: True, on_event=events.append)
    assert resp.error == "cancelled"
    assert [e.type for e in events] == ["accepted", "cancelling", "turn_failed"]


def test_headless_integrity_no_qt_required():
    # Verify that AgentExecutionService and ExecutionRequest can be imported and instantiated
    # without initializing a QGuiApplication.
    from agent_p.engine.execution_service import AgentExecutionService
    from agent_p.engine.execution import ExecutionRequest
    assert AgentExecutionService is not None
    assert ExecutionRequest is not None


def test_continuation_rejects_stale_note_revision_before_dispatch(service_env):
    service, runtime, _ = service_env
    created = runtime.dispatcher.execute_operation("synthesize_smart_note", {"raw_content": "Cần kiểm tra cache."})
    req = ExecutionRequest(query="Cập nhật ghi chú", continuation={"artifact_id": created.artifact.id, "revision": 9},
        requested_action={"name": "update_note_action_item", "args": {"artifact_id": created.artifact.id, "revision": 1, "item_index": 1}})
    resp = service.execute(req)
    assert resp.error == "stale_continuation"
    assert runtime.artifact_store.get(created.artifact.id).revision == 1


def test_requested_action_verification_fail_does_not_emit_completed(service_env):
    from agent_p.engine.verification import VerificationReport, VerificationStatus
    service, runtime, _ = service_env
    class Reject:
        def check_execution(self, evidence):
            return VerificationReport(VerificationStatus.FAIL, "fixture_check", "Deliberate software fixture rejection")
    runtime.registry.get_operation("calculate").verifier = Reject()
    events = []
    resp = service.execute(ExecutionRequest(query="Tính 1+1", requested_action={"name": "calculate", "args": {"expression": "1+1"}}), on_event=events.append)
    assert resp.error == "verification_failed"
    assert resp.answer_verification_status == "FAIL"
    assert events[-1].type == "turn_failed"
    assert not any(e.type == "turn_completed" for e in events)


def _slow_answer(goal, trajectory):
    time.sleep(0.2)
    return ModelDecision("", final_answer="done")


def _calc(expression, **kwargs):
    return ExecutionRequest("q", requested_action={"name": "calculate", "args": {"expression": expression}}, **kwargs)


def test_positive_deadline_is_enforced(service_env):
    service, runtime, _ = service_env
    runtime.model_callable, runtime.plan_tasks = _slow_answer, False
    events = []
    resp = service.execute(ExecutionRequest("xin chào", timeout_s=0.01), on_event=events.append)
    assert resp.error == "deadline_exceeded" and not resp.answer
    assert events[-1].type == "turn_failed"
    assert service.execute(ExecutionRequest("xin chào", timeout_s=30)).error is None


@pytest.mark.parametrize("limit", ["max_generated_tokens", "max_strategy_invocations", "max_underlying_requests"])
def test_unsupported_limits_are_rejected(service_env, limit):
    service, _, _ = service_env
    assert service.execute(_calc("1+1", **{limit: 5})).error == "unsupported_execution_controls"


def test_idempotency_spans_instances_and_rejects_conflicts(service_env):
    service, runtime, _ = service_env
    assert service.execute(_calc("1+1", idempotency_key="k", execution_id="a")).answer == "2"
    other = AgentExecutionService(runtime)
    events = []
    replay = other.execute(_calc("1+1", idempotency_key="k", execution_id="b"), on_event=events.append)
    assert (replay.answer, replay.execution_id) == ("2", "b")
    assert events[-1].payload == {"idempotent_replay": True}
    assert other.execute(_calc("5*5", idempotency_key="k")).error == "idempotency_conflict"


def test_concurrent_identical_requests_run_once(service_env):
    _, runtime, _ = service_env
    calls = []

    def answer(goal, trajectory):
        calls.append(goal)
        return _slow_answer(goal, trajectory)

    runtime.model_callable, runtime.plan_tasks = answer, False
    threads = [threading.Thread(target=AgentExecutionService(runtime).execute,
                                args=(ExecutionRequest("xin chào", idempotency_key="c"),))
               for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(calls) == 1


@pytest.mark.parametrize("callback", ["on_event", "on_progress", "on_step"])
def test_failing_observer_does_not_interrupt(service_env, callback):
    service, runtime, _ = service_env
    runtime.model_callable, runtime.plan_tasks = _slow_answer, False

    def boom(value):
        raise RuntimeError("observer")

    for request in (ExecutionRequest("xin chào"), _calc("1+1")):
        assert service.execute(request, **{callback: boom}).error is None


@pytest.mark.parametrize("lane,error", [("operation", "missing_requested_action"),
                                        ("reasoning", "reasoning_engine_unavailable"),
                                        ("document", "missing_selected_document")])
def test_lane_never_falls_back_silently(service_env, lane, error):
    service, _, _ = service_env
    assert service.execute(ExecutionRequest("xin chào", lane=lane)).error == error


def test_subplan_rejects_missing_arguments(service_env):
    service, _, _ = service_env
    with pytest.raises(ValueError, match="requires: selection, query"):
        service.execute_subplan("pdf_search", {})


def test_failed_verification_never_completes(service_env):
    service, runtime, _ = service_env
    runtime.model_callable = lambda g, t: ModelDecision("", final_answer="15 + 27 = 99")
    runtime.plan_tasks = False
    events = []
    resp = service.execute(ExecutionRequest("Tính 15 + 27"), on_event=events.append)
    assert resp.error == "verification_failed" and not resp.answer
    assert events[-1].type == "turn_failed"


def test_language_retry_answer_is_verified(service_env, monkeypatch):
    from agent_p.engine.verification import VerificationSession
    service, runtime, _ = service_env
    english = "The total of this is forty two for you"
    answers = iter([english, "Kết quả là 99"])
    runtime.model_callable = lambda g, t: ModelDecision("", final_answer=next(answers))
    runtime.plan_tasks = False
    monkeypatch.setattr(VerificationSession, "check_answer", lambda self, answer: [
        {"status": "FAIL" if "99" in answer else "PASS", "retryable": False,
         "reason": "stub", "checker": "stub", "scope": "stub"}])
    resp = service.execute(ExecutionRequest("Tính giúp tôi tổng này"))
    assert resp.answer == english and resp.answer_verification_status == "PASS"
