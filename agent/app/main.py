import asyncio
import json
from contextlib import asynccontextmanager, suppress
from uuid import uuid4

import httpx
from pydantic import Field, model_validator
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .editor_tools import EditorService, EditRequest, EditResponse, ResumeRequest, ClarificationAnswer, SessionError
from .observability import RequestLoggingMiddleware, configure_logging, delete_conversation_log, error_fields, log_event, mark_outcome, start_conversation_log, trace_context, conversation_generation
from .config import Settings
from .asset_tools import AssetTools
from .graph import PlanRejected, build_chat_graph, build_graph
from .model import ChatModel, ModelUnavailable, stream_sink, usage_sink
from .model_catalog import ModelCatalog
from .schemas import StrictModel, ChatRequest, ChatResponse, GenerateRequest, GenerateResponse


class StartConversationRequest(StrictModel):
    conversation_id: str = Field(pattern=r'^[A-Za-z0-9_-]{1,100}$')


class ClearConversationRequest(StartConversationRequest):
    next_conversation_id: str = Field(pattern=r'^[A-Za-z0-9_-]{1,100}$')

    @model_validator(mode='after')
    def different_conversations(self):
        if self.conversation_id == self.next_conversation_id:
            raise ValueError('清空后须使用新的对话 ID')
        return self


def create_app(settings: Settings | None = None, model=None) -> FastAPI:
    settings = settings or Settings()

    def require_model():
        if model is None and not settings.model_configured:
            raise HTTPException(503, "尚未配置模型服务，请设置 MODEL_BASE_URL、MODEL_NAME、MODEL_API_KEY")

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        close_logging = configure_logging(settings)
        cleanup_task = None
        try:
            async with httpx.AsyncClient() as client:
                app.state.model_catalog = ModelCatalog(settings, client)
                chat_model = model or ChatModel(settings, client, app.state.model_catalog)
                app.state.graph = build_graph(chat_model, settings.max_repairs)
                app.state.chat_graph = build_chat_graph(chat_model)
                app.state.editor = EditorService(chat_model, AssetTools(client, settings.asset_service_base_url))
                cleanup_task = asyncio.create_task(app.state.editor.cleanup_loop())
                yield
        finally:
            if cleanup_task:
                cleanup_task.cancel()
                with suppress(asyncio.CancelledError):
                    await cleanup_task
            close_logging()

    app = FastAPI(title="画布智能体 API", version="0.1.0", lifespan=lifespan)
    app.add_middleware(RequestLoggingMiddleware)
    app.add_middleware(
        CORSMiddleware, allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST"], allow_headers=["Content-Type", "X-Conversation-ID", "X-Turn-ID"], expose_headers=["X-Request-ID", "X-Conversation-ID", "X-Turn-ID"],
    )

    @app.get("/health")
    async def health():
        return {"status": "ok", "model_configured": settings.model_configured}

    @app.get("/api/agent/models")
    async def models(request: Request):
        return await request.app.state.model_catalog.list_models()

    def activate_conversation(conversation_id: str):
        generation, reset = start_conversation_log(conversation_id)
        trace = trace_context.get()
        if trace:
            trace.conversation_id = conversation_id
            trace.log_generation = generation
            trace.conversation_generation = conversation_generation(conversation_id)
            trace.turn_id = ''
        return reset

    @app.post('/api/agent/conversations/start')
    async def start_conversation(payload: StartConversationRequest):
        reset = activate_conversation(payload.conversation_id)
        log_event('agent.conversation.started', log_reset=reset)
        return {'conversation_id': payload.conversation_id}

    @app.post('/api/agent/conversations/clear')
    async def clear_conversation(payload: ClearConversationRequest, request: Request):
        request.app.state.editor.discard_conversation(payload.conversation_id)
        delete_conversation_log(payload.conversation_id)
        reset = activate_conversation(payload.next_conversation_id)
        log_event('agent.conversation.cleared', previous_conversation_id=payload.conversation_id, log_reset=reset)
        return {'conversation_id': payload.next_conversation_id}

    @app.post('/api/agent/conversations/delete')
    async def delete_conversation(payload: StartConversationRequest, request: Request):
        request.app.state.editor.discard_conversation(payload.conversation_id)
        delete_conversation_log(payload.conversation_id)
        return {'conversation_id': payload.conversation_id}

    @app.post("/api/agent/generate", response_model=GenerateResponse)
    async def generate(payload: GenerateRequest, request: Request, _=Depends(require_model)):
        try:
            state = await request.app.state.graph.ainvoke(
                {"request": payload}, config={"recursion_limit": 32},
            )
        except ModelUnavailable as exc:
            raise HTTPException(502, str(exc)) from exc
        except PlanRejected as exc:
            raise HTTPException(422, str(exc)) from exc
        return GenerateResponse(
            request_id=str(uuid4()), page_id=payload.page_id,
            revision=payload.revision, plan=state["plan"],
        )

    @app.post("/api/agent/chat", response_model=ChatResponse)
    async def chat(payload: ChatRequest, request: Request, _=Depends(require_model)):
        try:
            state = await request.app.state.chat_graph.ainvoke({
                "messages": [message.model_dump() for message in payload.messages],
            })
        except ModelUnavailable as exc:
            raise HTTPException(502, str(exc)) from exc
        return ChatResponse(request_id=str(uuid4()), reply=state["reply"])

    @app.post("/api/agent/edit", response_model=EditResponse)
    async def edit(payload: EditRequest, request: Request, _=Depends(require_model)):
        try:
            return await request.app.state.editor.start(payload)
        except SessionError as exc:
            raise HTTPException(exc.status, str(exc)) from exc
        except ModelUnavailable as exc:
            raise HTTPException(502, str(exc)) from exc

    @app.post("/api/agent/edit/{session_id}/resume", response_model=EditResponse)
    async def resume_edit(session_id: str, payload: ResumeRequest, request: Request):
        try:
            return await request.app.state.editor.resume(session_id, payload.results, payload.batch_id, payload.canvas_context)
        except SessionError as exc:
            raise HTTPException(exc.status, str(exc)) from exc
        except ModelUnavailable as exc:
            raise HTTPException(502, str(exc)) from exc

    def stream_response(operation):
        async def events():
            queue = asyncio.Queue(maxsize=4096)

            def emit(event):
                try:
                    queue.put_nowait(event)
                except asyncio.QueueFull as exc:
                    raise ModelUnavailable("客户端接收过慢，请重试") from exc

            async def run():
                token = stream_sink.set(emit)
                usage_token = usage_sink.set(emit)
                try:
                    result = await operation()
                    await queue.put({"type": "result", "data": result.model_dump()})
                except (ModelUnavailable, SessionError) as exc:
                    mark_outcome('error')
                    log_event('agent.stream.error', **error_fields(exc))
                    await queue.put({"type": "error", "message": str(exc)})
                except asyncio.CancelledError:
                    mark_outcome('cancelled')
                    log_event('agent.stream.cancelled')
                    raise
                except Exception as exc:
                    mark_outcome('error')
                    log_event('agent.stream.error', **error_fields(exc))
                    await queue.put({"type": "error", "message": "智能体处理失败，请检查后端日志"})
                finally:
                    stream_sink.reset(token)
                    usage_sink.reset(usage_token)
                await queue.put({"type": "done"})

            task = asyncio.create_task(run())
            try:
                while True:
                    try:
                        event = await asyncio.wait_for(queue.get(), timeout=15)
                    except asyncio.TimeoutError:
                        yield ": heartbeat\n\n"
                        continue
                    yield "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
                    if event["type"] == "done":
                        break
            finally:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
        return StreamingResponse(events(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    @app.post("/api/agent/edit/stream")
    async def edit_stream(payload: EditRequest, request: Request, _=Depends(require_model)):
        return stream_response(lambda: request.app.state.editor.start(payload))

    @app.post("/api/agent/edit/{session_id}/resume/stream")
    async def resume_stream(session_id: str, payload: ResumeRequest, request: Request):
        return stream_response(lambda: request.app.state.editor.resume(session_id, payload.results, payload.batch_id, payload.canvas_context))

    @app.post('/api/agent/edit/{session_id}/answer', response_model=EditResponse)
    async def answer_edit(session_id: str, payload: ClarificationAnswer, request: Request):
        try:
            return await request.app.state.editor.answer(session_id, payload)
        except SessionError as exc:
            raise HTTPException(exc.status, str(exc)) from exc
        except ModelUnavailable as exc:
            raise HTTPException(502, str(exc)) from exc

    @app.post('/api/agent/edit/{session_id}/answer/stream')
    async def answer_stream(session_id: str, payload: ClarificationAnswer, request: Request):
        return stream_response(lambda: request.app.state.editor.answer(session_id, payload))

    return app


app = create_app()
