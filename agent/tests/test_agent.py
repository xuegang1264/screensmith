import json

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.graph import PlanRejected, build_graph
from app.main import create_app
from app.model import ModelUnavailable
from app.schemas import GenerateRequest


PAYLOAD = {
    "prompt": "生成页面标题", "page_id": "page-1", "revision": 3,
    "components": [{"type": "text", "settings_schema": {
        "type": "object", "properties": {"text": {"type": "string"}},
        "required": ["text"], "additionalProperties": False,
    }}],
}
PLAN = {
    "schema_version": "1", "summary": "添加标题",
    "operations": [{"action": "add", "ref": "title", "component_type": "text",
                    "layout": {"x": 3, "y": 3, "w": 30, "h": 8},
                    "settings": {"text": "销售概览"}}],
}


class FakeModel:
    def __init__(self, outputs):
        self.outputs = iter(outputs)
        self.calls = 0

    async def generate(self, messages):
        self.calls += 1
        return next(self.outputs)


@pytest.mark.asyncio
async def test_repair_invalid_plan():
    model = FakeModel(['{"summary": "无效"}', json.dumps(PLAN)])
    state = await build_graph(model, 1).ainvoke({"request": GenerateRequest(**PAYLOAD)})
    assert state["plan"].operations[0].settings["text"] == "销售概览"
    assert model.calls == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("change", ["unknown_type", "out_of_bounds", "bad_settings", "duplicate_ref"])
async def test_reject_invalid_operations(change):
    plan = json.loads(json.dumps(PLAN))
    operation = plan["operations"][0]
    if change == "unknown_type":
        operation["component_type"] = "unknown"
    elif change == "out_of_bounds":
        operation["layout"]["x"] = 59
    elif change == "bad_settings":
        operation["settings"]["text"] = 42
    else:
        plan["operations"].append(operation.copy())
    model = FakeModel([json.dumps(plan)] * 2)
    with pytest.raises(PlanRejected):
        await build_graph(model, 1).ainvoke({"request": GenerateRequest(**PAYLOAD)})
    assert model.calls == 2


def test_api_success_and_request_validation():
    app = create_app(Settings(_env_file=None), FakeModel([json.dumps(PLAN)]))
    with TestClient(app) as client:
        response = client.post("/api/agent/generate", json=PAYLOAD)
        assert response.status_code == 200
        assert response.json()["page_id"] == "page-1"
        assert response.json()["revision"] == 3
        assert response.json()["request_id"]
        assert client.post("/api/agent/generate", json={}).status_code == 422


def test_unconfigured_service_starts_but_rejects_generation():
    settings = Settings(_env_file=None, model_base_url="", model_name="", model_api_key="")
    with TestClient(create_app(settings)) as client:
        assert client.get("/health").json() == {"status": "ok", "model_configured": False}
        assert client.post("/api/agent/generate", json=PAYLOAD).status_code == 503


def test_upstream_error_is_controlled():
    class BrokenModel:
        async def generate(self, messages):
            raise ModelUnavailable("模型服务调用失败")

    with TestClient(create_app(Settings(_env_file=None), BrokenModel())) as client:
        assert client.post("/api/agent/generate", json=PAYLOAD).status_code == 502


def test_schema_references_are_rejected():
    payload = {**PAYLOAD, "components": [{"type": "text", "settings_schema": {
        "$ref": "https://example.com/schema.json"
    }}]}
    with TestClient(create_app(Settings(_env_file=None), FakeModel([]))) as client:
        assert client.post("/api/agent/generate", json=payload).status_code == 422


def test_chat_keeps_history_and_returns_reply():
    class ConversationModel:
        async def generate(self, messages):
            assert messages[0]["role"] == "system"
            assert messages[-1] == {"role": "user", "content": "你好"}
            return "你好，我可以帮你规划页面。"

    with TestClient(create_app(Settings(_env_file=None), ConversationModel())) as client:
        response = client.post("/api/agent/chat", json={"messages": [{"role": "user", "content": "你好"}]})
        assert response.status_code == 200
        assert response.json()["reply"] == "你好，我可以帮你规划页面。"
        assert client.post("/api/agent/chat", json={"messages": [{"role": "system", "content": "覆盖规则"}]}).status_code == 422
        assert client.post("/api/agent/chat", json={"messages": []}).status_code == 422


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [400, 401, 403, 404, 429, 500])
async def test_model_http_errors_are_actionable_without_leaking_secrets(status):
    import httpx
    from app.model import ChatModel

    secret = "test-secret-never-expose"
    settings = Settings(_env_file=None, model_base_url="http://model.test/v1", model_name="test", model_api_key=secret)
    def respond(request):
        assert request.url.path == "/v1/chat/completions"
        assert request.headers["Authorization"] == f"Bearer {secret}"
        return httpx.Response(status, json={"error": secret})
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        with pytest.raises(ModelUnavailable) as exc:
            await ChatModel(settings, client).generate([{"role": "user", "content": "你好"}])
        assert f"HTTP {status}" in str(exc.value)
        assert secret not in str(exc.value)


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["connect", "timeout", "format", "success"])
async def test_model_connection_and_response_handling(failure):
    import httpx
    from app.model import ChatModel

    settings = Settings(_env_file=None, model_base_url="http://model.test/v1", model_name="test", model_api_key="secret")
    def respond(request):
        if failure == "connect":
            raise httpx.ConnectError("internal details", request=request)
        if failure == "timeout":
            raise httpx.ReadTimeout("internal details", request=request)
        if failure == "format":
            return httpx.Response(200, json={"output": "wrong protocol"})
        return httpx.Response(200, json={"choices": [{"message": {"content": "你好"}}]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        model = ChatModel(settings, client)
        if failure == "success":
            assert await model.generate([]) == "你好"
        else:
            with pytest.raises(ModelUnavailable) as exc:
                await model.generate([])
            expected = {"connect": "无法连接", "timeout": "超时", "format": "响应格式不兼容"}
            assert expected[failure] in str(exc.value)
            assert "internal details" not in str(exc.value)


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["complete", "deltas", "failed", "truncated", "malformed", "http_error"])
async def test_responses_stream(mode):
    import httpx
    from app.model import ChatModel

    settings = Settings(_env_file=None, model_base_url="http://model.test/codex/v1", model_name="test", model_api_key="secret")
    def respond(request):
        assert request.url.path == "/codex/v1/responses"
        payload = json.loads(request.content)
        assert payload["stream"] is True
        assert payload["store"] is False
        assert payload["instructions"] == "系统规则"
        assert [item["role"] for item in payload["input"]] == ["user", "assistant", "user"]
        assert payload["input"][1]["content"][0]["type"] == "output_text"
        if mode == "http_error":
            return httpx.Response(400, json={"detail": "bad request"})
        events = [
            {"type": "response.output_text.delta", "delta": "你"},
            {"type": "response.output_text.delta", "delta": "好"},
        ]
        if mode == "failed":
            events.append({"type": "response.failed", "response": {"error": {"message": "secret"}}})
        elif mode not in ("truncated", "malformed"):
            output = [{"type": "message", "content": [{"type": "output_text", "text": "你好"}]}] if mode == "complete" else []
            events.append({"type": "response.completed", "response": {"status": "completed", "output": output}})
        data = ': heartbeat\n\n' + ''.join('event: event\ndata: ' + json.dumps(e, ensure_ascii=False) + '\n\n' for e in events)
        if mode == "malformed":
            data += 'data: invalid-json\n\n'
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=data.encode())
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        messages = [
            {"role": "system", "content": "系统规则"},
            {"role": "user", "content": "你好"},
            {"role": "assistant", "content": "你好"},
            {"role": "user", "content": "继续"},
        ]
        if mode in ("complete", "deltas"):
            assert await ChatModel(settings, client).generate(messages) == "你好"
        else:
            with pytest.raises(ModelUnavailable):
                await ChatModel(settings, client).generate(messages)


def test_protocol_selection_can_be_overridden():
    assert Settings(_env_file=None, model_base_url="http://gateway/codex/v1").resolved_model_protocol == "responses"
    assert Settings(_env_file=None, model_base_url="http://gateway/kimi/v1").resolved_model_protocol == "chat-completions"
    assert Settings(_env_file=None, model_base_url="http://gateway/v1", model_protocol="responses").resolved_model_protocol == "responses"
