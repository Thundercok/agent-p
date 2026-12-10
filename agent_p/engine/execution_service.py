"""
agent_p.engine.execution_service — Headless unified execution coordinator for all Agent-P capabilities.

Implements the single agentic execution entry point according to the immutable rule:
"TẤT CẢ CHỨC NĂNG ĐỀU ĐI THEO REASONING AGENTIC."

Manages the 6 lifecycle phases:
    accepted -> planning -> dispatching -> observing -> checking -> deciding
Enforces pre-checks (resource bindings, budget, idempotency, stale context)
and dispatches through ActionDispatcher / AssistantRuntime without creating
competing agent loops or domain UI bypasses.

Lane contract
- operation (requested_action): one dispatcher call plus the operation verifier.
- document (document_path): selected-document QA through AssistantRuntime.
- reasoning (lane="reasoning"): the injected reasoning engine; never falls back.
- assistant: the AssistantRuntime multi-step loop.

Budgets: deadline_s is cooperative (checked wherever should_cancel is polled) in
the operation, document and assistant lanes. The three reasoning counters are
forwarded to the reasoning engine, which has no deadline here. Any other limit
fails with "unsupported_execution_controls".

Idempotency: scoped to one AssistantRuntime, in memory, successes only, bounded.
A key is bound to a request fingerprint; execution_id, turn_id and generation
are not part of it. Reuse with a different request is "idempotency_conflict".

Concurrency: document and assistant lanes are serialized per runtime.

Callbacks: on_event, on_progress, on_text and on_step only observe, so their
exceptions are logged and ignored. should_cancel controls execution.
"""
from __future__ import annotations

from collections import OrderedDict
from contextlib import contextmanager
import copy
import hashlib
import json
import logging
from pathlib import Path
import threading
import time
import weakref
from typing import Any, Callable, Dict, List, Optional

from agent_p.engine.assistant_runtime import AgentResponse, AgentStep, AssistantRuntime
from agent_p.engine.execution import ExecutionRequest, execution_response
from agent_p.engine.verification import ExecutionEvidence
from agent_p.kernel.contracts import ExecutionEvent

logger = logging.getLogger(__name__)

_IDEMPOTENCY_LIMIT = 128
_COUNTERS = ("max_strategy_invocations", "max_underlying_requests", "max_generated_tokens")


class _RuntimeState:
    """State that must outlive the per-request service instances."""

    def __init__(self):
        self.guard = threading.Lock()
        self.run_lock = threading.RLock()
        self.replies: "OrderedDict[str, tuple[str, AgentResponse]]" = OrderedDict()
        self.key_locks: Dict[str, Any] = {}


_STATES: "weakref.WeakKeyDictionary[Any, _RuntimeState]" = weakref.WeakKeyDictionary()
_STATES_LOCK = threading.Lock()


def _runtime_state(runtime) -> _RuntimeState:
    if runtime is None:
        return _RuntimeState()
    with _STATES_LOCK:
        try:
            state = _STATES.get(runtime)
            if state is None:
                state = _STATES[runtime] = _RuntimeState()
        except TypeError:  # not weak-referenceable, so nothing can be shared
            state = _RuntimeState()
        return state


def _fingerprint(request: ExecutionRequest) -> str:
    context = {k: v for k, v in request.context.items() if k not in ("turn_ref", "execution_id")}
    body = [request.query, request.goal, request.lane, request.document_path,
            request.conversation_id, request.requested_action, request.resource_bindings,
            request.continuation, request.expected_outcomes, request.budget, context]
    return hashlib.sha256(json.dumps(body, sort_keys=True, default=repr).encode("utf-8")).hexdigest()


def _observer(callback):
    if not callable(callback):
        return None

    def call(value):
        try:
            callback(value)
        except Exception:
            logger.warning("Execution observer callback failed", exc_info=True)
    return call


def _rejected(request: ExecutionRequest, error: str) -> AgentResponse:
    return AgentResponse("", [], 0, 0, 0, error=error,
                         execution_id=request.execution_id, turn_id=request.turn_id)


@contextmanager
def _held(lock, should_cancel):
    """Wait for a lock without ignoring cancellation or the deadline."""
    while not lock.acquire(timeout=0.05):
        if should_cancel():
            yield False
            return
    try:
        yield True
    finally:
        lock.release()


_SUBPLAN_ARGS = {
    "pdf_select": ("path",),
    "pdf_search": ("selection", "query"),
    "pdf_read_page": ("selection",),
    "finder_preview": (),
    "finder_initial": (),
    "finder_refine": ("search", "request", "initial"),
}


class AgentExecutionService:
    """Headless service coordinating execution for chat, UI actions, and CLI."""

    def __init__(
        self,
        runtime: AssistantRuntime,
        *,
        reasoning_engine: Optional[Any] = None,
        allow_synthetic_policy: bool = False,
    ):
        self.runtime = runtime
        self.reasoning_engine = reasoning_engine
        self.allow_synthetic_policy = allow_synthetic_policy
        self._state = _runtime_state(runtime)

    def execute(
        self,
        request: ExecutionRequest,
        *,
        should_cancel: Optional[Callable[[], bool]] = None,
        on_event: Optional[Callable[[ExecutionEvent], None]] = None,
        on_progress: Optional[Callable[[str], None]] = None,
        on_text: Optional[Callable[[str], None]] = None,
        on_step: Optional[Callable[[AgentStep], None]] = None,
    ) -> AgentResponse:
        """Execute a business request through the unified agentic lifecycle."""
        on_event, on_progress, on_text, on_step = map(
            _observer, (on_event, on_progress, on_text, on_step))
        seq = 0
        events_emitted: List[ExecutionEvent] = []

        def emit(
            event_type: str,
            *,
            payload: Any = None,
            operation_name: Optional[str] = None,
            artifact_id: Optional[str] = None,
            error: Optional[str] = None,
            artifact_refs: Optional[List[str]] = None,
        ) -> ExecutionEvent:
            nonlocal seq
            seq += 1
            event = ExecutionEvent(
                type=event_type,
                operation_name=operation_name,
                artifact_id=artifact_id,
                payload=payload,
                error=error,
                turn_id=request.turn_id,
                execution_id=request.execution_id,
                generation=request.generation,
                sequence=seq,
                artifact_refs=artifact_refs or [],
            )
            events_emitted.append(event)
            if on_event:
                on_event(event)
            return event

        deadline_at: Optional[float] = None
        user_cancel = should_cancel
        expired = False

        def check_cancelled() -> bool:
            nonlocal expired
            if user_cancel and user_cancel():
                return True
            if deadline_at is not None and time.monotonic() >= deadline_at:
                expired = True
                return True
            return False

        # -----------------------------------------------------------------
        # Phase 1: ACCEPTED
        # -----------------------------------------------------------------
        emit("accepted", payload={"origin": request.origin, "goal": request.goal})

        if check_cancelled():
            emit("cancelling")
            emit("turn_failed", error="cancelled")
            return AgentResponse("", [], 0, 0, 0, error="cancelled",
                                 execution_id=request.execution_id, turn_id=request.turn_id)

        def run_lane() -> AgentResponse:
            nonlocal deadline_at, should_cancel
            # Pre-check: Budget validation
            budget = request.budget or {}
            deadline_s = budget.get("deadline_s") if "deadline_s" in budget else request.timeout_s
            counters = {k: budget[k] for k in _COUNTERS if budget.get(k) is not None}

            def reject(error: str) -> AgentResponse:
                emit("turn_failed", error=error)
                return _rejected(request, error)

            if any(v <= 0 for v in [deadline_s, *counters.values()] if v is not None):
                return reject("budget_exhausted")

            # Pre-check: the lane must be able to honour what was asked of it
            reasoning = request.lane == "reasoning" and not request.requested_action
            if request.lane == "operation" and not request.requested_action:
                return reject("missing_requested_action")
            if reasoning and self.reasoning_engine is None:
                return reject("reasoning_engine_unavailable")
            if request.lane == "document" and not request.requested_action and not (
                    request.document_path
                    or any(b.get("kind") == "document" for b in request.resource_bindings)):
                return reject("missing_selected_document")
            known = {"deadline_s", *_COUNTERS}
            if (any(k not in known and v is not None for k, v in budget.items())
                    or (reasoning and deadline_s is not None) or (not reasoning and counters)):
                return reject("unsupported_execution_controls")
            if deadline_s is not None:
                deadline_at = time.monotonic() + deadline_s
            should_cancel = check_cancelled

            # Pre-check: Resource bindings validation (reject stale resources when pinned by hash)
            for binding in request.resource_bindings:
                expected_sha = binding.get("sha256")
                if expected_sha:
                    path_str = binding.get("path") or binding.get("file_path")
                    if path_str:
                        p = Path(path_str).resolve()
                        if not p.is_file():
                            err = f"stale_resource_binding: Tệp không tồn tại hoặc đã bị xóa ({path_str})"
                            emit("turn_failed", error=err)
                            return AgentResponse("", [], 0, 0, 0, error="stale_resource_binding",
                                                 execution_id=request.execution_id, turn_id=request.turn_id)
                        actual_sha = hashlib.sha256(p.read_bytes()).hexdigest()
                        if actual_sha != expected_sha:
                            err = f"stale_resource_binding: Nội dung tệp đã thay đổi ({path_str})"
                            emit("turn_failed", error=err)
                            return AgentResponse("", [], 0, 0, 0, error="stale_resource_binding",
                                                 execution_id=request.execution_id, turn_id=request.turn_id)

            # Pre-check: Continuation validation
            if request.continuation:
                target_aid = request.continuation.get("artifact_id") or request.continuation.get("target_artifact_id")
                target_rev = request.continuation.get("revision") or request.continuation.get("target_revision")
                if target_aid:
                    art = self.runtime.artifact_store.get(target_aid)
                    if not art or (target_rev is not None and art.revision != target_rev):
                        err = f"stale_continuation: Artifact {target_aid} không tồn tại hoặc revision đã đổi"
                        emit("turn_failed", error=err)
                        return AgentResponse("", [], 0, 0, 0, error="stale_continuation",
                                             execution_id=request.execution_id, turn_id=request.turn_id)

            # -----------------------------------------------------------------
            # Phase 2: PLANNING
            # -----------------------------------------------------------------
            plan_desc = f"Action: {request.requested_action.get('name')}" if request.requested_action else f"Goal: {request.goal}"
            emit("planning", payload={"plan": plan_desc})

            if check_cancelled():
                emit("cancelling")
                emit("turn_failed", error="cancelled")
                return AgentResponse("", [], 0, 0, 0, error="cancelled",
                                     execution_id=request.execution_id, turn_id=request.turn_id)

            # -----------------------------------------------------------------
            # Phase 3 & 4: DISPATCHING & OBSERVING
            # -----------------------------------------------------------------
            from agent_p.engine.note_requirements import derive_note_requirements
            note_requirements = derive_note_requirements(
                request.query, getattr(self.runtime, 'artifact_store', None), request.turn_ref)

            # Case A: Explicit single action requested by user (direct action contract)
            if request.requested_action:
                action_name = request.requested_action.get("name") or request.requested_action.get("operation_name")
                action_args = request.requested_action.get("args") or request.requested_action.get("arguments") or {}
                emit("dispatching", operation_name=action_name, payload=action_args)

                if on_progress:
                    on_progress(f"Đang thực hiện thao tác {action_name}…")

                ctx = {
                    **request.context,
                    **request.assistant_context(),
                    "should_cancel": should_cancel,
                    "runtime": self.runtime,
                    "artifact_store": getattr(self.runtime, "artifact_store", None),
                    "model_client": getattr(self.runtime, 'document_model_client', None) or getattr(self.runtime, 'model_client', None),
                    "execution_id": request.execution_id,
                    "turn_id": request.turn_id,
                    "note_requirements": note_requirements,
                }
                dispatch_res = self.runtime.dispatcher.execute_operation(action_name, action_args, context=ctx)

                if dispatch_res.status == 'needs_input':
                    emit('waiting_input', operation_name=action_name, payload=dispatch_res.input_request)
                    return AgentResponse(
                        dispatch_res.input_request.prompt, [], 0, 1, 0,
                        pending_input_request=dispatch_res.input_request,
                        completion_status='needs_input',
                        artifacts=[dispatch_res.artifact] if dispatch_res.artifact else [],
                        execution_id=request.execution_id, turn_id=request.turn_id)

                art_id = dispatch_res.artifact.id if dispatch_res.artifact else None
                emit("observing", operation_name=action_name, artifact_id=art_id, payload=dispatch_res.result)

                # Phase 5: CHECKING
                emit("checking", operation_name=action_name)
                v_status = "UNKNOWN"
                v_reports = []
                op_def = self.runtime.registry.get_operation(action_name)
                if op_def and op_def.verifier:
                    evidence = ExecutionEvidence(
                        id=f"{request.execution_id}:op:{action_name}",
                        operation=action_name,
                        args=action_args,
                        result=dispatch_res.result,
                        sha256="",
                    )
                    v_rep = op_def.verifier.check_execution(evidence)
                    if v_rep:
                        v_status = v_rep.status.value
                        v_reports.append(v_rep.to_dict())

                # Phase 6: DECIDING
                emit("deciding", payload={"verification": v_status, "dispatch_status": dispatch_res.status})
                success = dispatch_res.status == "success" and v_status != "FAIL"
                err = (dispatch_res.error or "verification_failed") if not success else None

                step = AgentStep(
                    step_number=1,
                    thought=f"Đã thực thi {action_name}",
                    tool_name=action_name,
                    tool_args=action_args,
                    tool_result=dispatch_res.result,
                    error=err,
                    verification=v_reports,
                )
                if on_step:
                    on_step(step)

                if success:
                    if isinstance(dispatch_res.result, dict) and "result" in dispatch_res.result:
                        ans_text = str(dispatch_res.result["result"])
                    else:
                        ans_text = str(dispatch_res.result)
                else:
                    ans_text = ""

                resp = AgentResponse(
                    answer=ans_text,
                    steps=[step],
                    total_time_ms=0,
                    tool_call_count=1,
                    token_estimate=0,
                    error=err,
                    execution_id=request.execution_id,
                    turn_id=request.turn_id,
                    artifacts=[dispatch_res.artifact] if dispatch_res.artifact else [],
                    answer_verification_status=v_status,
                    verification_reports=v_reports,
                    completion_status=('partial' if isinstance(dispatch_res.result, dict)
                                       and dispatch_res.result.get('status') == 'partial' else
                                       'completed' if success else 'error'),
                )

                if success:
                    emit("turn_completed", payload={"status": resp.completion_status})
                else:
                    emit("turn_failed", error=err)
                return resp

            # Case B: Document QA (selected document path or bound document)
            doc_path = request.document_path
            if not doc_path and request.resource_bindings:
                bound_doc = next((b for b in request.resource_bindings if b.get("kind") == "document"), None)
                if bound_doc:
                    doc_path = bound_doc.get("path") or bound_doc.get("file_path")

            is_tool_or_note_query = any(k in request.query.lower() for k in (
                "smart note", "tạo note", "tạo ghi chú", "lưu note", "ghi chép", "checklist", "việc cần làm"
            ))

            if doc_path and not is_tool_or_note_query and not note_requirements.operation:
                emit("dispatching", operation_name="read_document", payload={"file_path": doc_path})
                from agent_p.engine.selected_document_qa import answer_selected_document

                ctx = request.assistant_context()
                ctx["selected_document_path"] = doc_path
                resp = answer_selected_document(
                    self.runtime,
                    request.query,
                    doc_path,
                    **ctx,
                    on_progress=on_progress,
                    on_text=on_text,
                    on_step=on_step,
                    should_cancel=should_cancel,
                )

                emit("observing", payload={"sources_count": len(resp.sources)})
                emit("checking", payload={"answer_verification": resp.answer_verification_status})
                emit("deciding", payload={"has_answer": bool(resp.answer), "error": resp.error})

                if not resp.error:
                    emit("turn_completed", payload={"sources": resp.sources})
                else:
                    emit("turn_failed", error=resp.error)
                return resp

            # Case C: Reasoning Engine strategy lane
            if reasoning:
                emit("dispatching", payload={"lane": "reasoning"})
                res = self.reasoning_engine.run(request.query, **request.assistant_context(), **counters)
                resp = execution_response(request, res)
                emit("observing")
                emit("checking")
                emit("deciding")
                if not resp.error:
                    emit("turn_completed")
                else:
                    emit("turn_failed", error=resp.error)
                return resp

            # Case D: General multi-step structured reasoning loop
            emit("dispatching", payload={"lane": "assistant"})
            run_ctx = request.assistant_context()
            if note_requirements.operation:
                run_ctx['note_requirements'] = note_requirements
            if doc_path and "selected_document_path" not in run_ctx:
                run_ctx["selected_document_path"] = doc_path
            step_cap = getattr(self.runtime, 'max_reasoning_steps', 8)
            resp = self.runtime.run(
                request.query,
                max_steps=min(8, step_cap) if type(step_cap) is int else 8,
                should_cancel=should_cancel,
                on_progress=on_progress,
                on_step=on_step,
                **run_ctx,
            )

            emit("observing", payload={"steps_count": len(resp.steps)})
            emit("checking", payload={"answer_verification": resp.answer_verification_status})
            emit("deciding", payload={"completion_status": resp.completion_status})

            if not resp.error:
                emit("turn_completed", payload={"status": resp.completion_status})
            else:
                emit("turn_failed", error=resp.error)
            return resp

        def finish() -> AgentResponse:
            try:
                resp = run_lane()
            except Exception as exc:
                emit("turn_failed", error=str(exc) or type(exc).__name__)
                raise
            if expired and resp.error:
                resp.error = "deadline_exceeded"
            elif resp.error and resp.error.startswith("cancelled"):
                resp.error = "cancelled"
            return resp

        def serialized() -> AgentResponse:
            if request.requested_action or request.lane == "reasoning":
                return finish()
            with _held(self._state.run_lock, check_cancelled) as acquired:
                if not acquired:
                    emit("turn_failed", error="cancelled")
                    return _rejected(request, "cancelled")
                return finish()

        key = request.idempotency_key
        if not key:
            return serialized()
        state = self._state
        fingerprint = _fingerprint(request)
        with state.guard:
            key_lock = state.key_locks.setdefault(key, threading.Lock())
        with _held(key_lock, check_cancelled) as acquired:
            if not acquired:
                emit("turn_failed", error="cancelled")
                return _rejected(request, "cancelled")
            with state.guard:
                stored = state.replies.get(key)
            if stored:
                if stored[0] != fingerprint:
                    emit("turn_failed", error="idempotency_conflict")
                    return _rejected(request, "idempotency_conflict")
                cached = copy.deepcopy(stored[1])
                cached.execution_id, cached.turn_id = request.execution_id, request.turn_id
                emit("turn_completed", payload={"idempotent_replay": True})
                return cached
            resp = serialized()
            if not resp.error and resp.completion_status != "needs_input":
                with state.guard:
                    state.replies[key] = (fingerprint, copy.deepcopy(resp))
                    while len(state.replies) > _IDEMPOTENCY_LIMIT:
                        state.key_locks.pop(state.replies.popitem(last=False)[0], None)
            return resp

    def execute_subplan(
        self,
        subplan_name: str,
        args: Dict[str, Any],
        *,
        should_cancel: Optional[Callable[[], bool]] = None,
        generation: Optional[int] = None,
    ) -> Any:
        """Run one allow-listed deterministic reader or Finder step.

        Raises ValueError for an unknown name or missing argument and
        InterruptedError on cancellation; other errors propagate. No lifecycle
        events: the caller owns presentation and telemetry.
        """
        required = _SUBPLAN_ARGS.get(subplan_name)
        if required is None:
            raise ValueError(f"Unknown subplan: {subplan_name}")
        missing = [name for name in required if args.get(name) is None]
        if missing:
            raise ValueError(f"{subplan_name} requires: {', '.join(missing)}")
        if should_cancel and should_cancel():
            raise InterruptedError("cancelled")

        if subplan_name == "pdf_select":
            select_fn = args.get("select_fn")
            if select_fn is None:
                from agent_p.engine.selected_pdf import select_pdf as select_fn
            path = args.get("path")
            return select_fn(path, should_cancel=should_cancel)
        elif subplan_name == "pdf_search":
            from agent_p.engine.selected_pdf import search_selected_pdf
            selection = args.get("selection")
            query = args.get("query")
            start = args.get("start_page", 1)
            return search_selected_pdf(selection, query, start_page=start, should_cancel=should_cancel)
        elif subplan_name == "pdf_read_page":
            from agent_p.engine.selected_pdf import read_selected_page
            selection = args.get("selection")
            page_number = args.get("page_number", 1)
            return read_selected_page(selection, page_number, should_cancel=should_cancel)
        elif subplan_name in ("finder_preview", "finder_initial"):
            search = args.get("search")
            request = args.get("request")
            if search is not None and request is not None:
                if should_cancel and should_cancel():
                    raise InterruptedError("finder_cancelled")
                return search.initial(request)
            from agent_p.kernel.capabilities.finder import deterministic_finder
            query = args.get("query", "")
            resource_kind = args.get("resource_kind", "any")
            limit = args.get("limit", 8)
            db = getattr(self.runtime, "db", None)
            catalog = args.get("catalog")
            return deterministic_finder(query, db=db, catalog=catalog, resource_kind=resource_kind, limit=limit)
        elif subplan_name == "finder_refine":
            search = args.get("search")
            request = args.get("request")
            initial = args.get("initial")
            if search is not None and request is not None and initial is not None:
                if should_cancel and should_cancel():
                    raise InterruptedError("finder_cancelled")
                return search.refine(request, initial)
            raise ValueError("finder_refine requires search, request, and initial in args")

