import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.model import ChatModel, ModelResponseError, ModelUnavailable, stream_sink
from test_editor_tools import PAYLOAD, EditorModel, tool
from test_streaming import sse, parse_events


@pytest.mark.asyncio
@pytest.mark.parametrize('body,code', [
    (b'data: {not-json-secret}\n\n', 'sse_json'),
    (sse({'choices': [{'delta': {'content': ['secret']}}]}), 'stream_event_shape'),
    (sse({'choices': [{'delta': {'tool_calls': [{'function': {'arguments': 'secret'}}]}}]}), 'tool_fragment'),
    (sse({'choices': [{'delta': {'tool_calls': [{'index': 0, 'id': 'call', 'function': {'name': 'update_component_style', 'arguments': '{secret'}}]}, 'finish_reason': 'tool_calls'}]}), 'tool_arguments_json'),
    (sse({'choices': [{'delta': {'tool_calls': [{'index': 0, 'function': {'name': 'update_component_style', 'arguments': '{}'}}]}, 'finish_reason': 'tool_calls'}]}), 'tool_call_shape'),
])
async def test_error_classification_and_sanitized_diagnostics(body, code, caplog):
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=body))) as client:
        model = ChatModel(Settings(_env_file=None, model_base_url='http://test/v1', model_name='test', model_api_key='credential-secret', model_protocol='chat-completions'), client)
        token = stream_sink.set(lambda e: None)
        try:
            with pytest.raises(ModelResponseError) as error:
                await model.generate_tools([{'role': 'user', 'content': 'secret'}], [])
            assert error.value.code == code
            assert code in str(error.value)
            assert 'secret' not in str(error.value)
            assert 'secret' not in caplog.text
            assert code in caplog.text
        finally:
            stream_sink.reset(token)


def test_corrupt_response_retries_then_executes_one_valid_batch():
    class RecoverModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                raise ModelResponseError('tool_arguments_json', '模型工具参数不是合法 JSON')
            assert not any(m.get('tool_calls') for m in messages)
            assert '尚未执行' in messages[-1]['content']
            return tool('update_component_style', {'targets': [{'id': 'title-1', 'patch': {'color': '#112233'}}]}, 'valid')

    model = RecoverModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        events = parse_events(client.post('/api/agent/edit/stream', json=PAYLOAD))
        assert any(e.get('phase') == 'retrying' for e in events)
        pending = next(e['data'] for e in events if e['type'] == 'result')
        assert pending['status'] == 'awaiting_tools'
        assert len(pending['tool_calls']) == 1
        assert pending['tool_calls'][0]['id'] == 'valid'
        assert model.calls == 2


def test_recovery_stops_after_two_retries_and_cleans_session():
    class BrokenModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            raise ModelResponseError('sse_json', '模型流事件不是合法 JSON')

    model = BrokenModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        events = parse_events(client.post('/api/agent/edit/stream', json=PAYLOAD))
        assert model.calls == 3
        assert sum(e.get('phase') == 'retrying' for e in events) == 2
        assert not any(e['type'] == 'result' for e in events)
        assert 'sse_json' in next(e['message'] for e in events if e['type'] == 'error')
        assert not client.app.state.editor.sessions


def test_transport_failure_is_not_retried_as_parsing_error():
    class OfflineModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            raise ModelUnavailable('模型密钥无效')

    model = OfflineModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        assert client.post('/api/agent/edit', json=PAYLOAD).status_code == 502
        assert model.calls == 1


def test_recovery_after_partial_execution_cannot_replay_successful_fields():
    payload = json.loads(json.dumps(PAYLOAD))
    payload['canvas_context']['elements'].append({**payload['canvas_context']['elements'][0], 'instanceId': 'title-2'})

    class PartialModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 2:
                raise ModelResponseError('tool_arguments_json', '模型工具参数不是合法 JSON')
            return tool('update_component_style', {'targets': [
                {'id': 'title-1', 'patch': {'color': '#112233'}},
                {'id': 'title-2', 'patch': {'unknown': True} if self.calls == 1 else {'color': '#334455'}},
            ]}, f'write-{self.calls}')

    with TestClient(create_app(Settings(_env_file=None), PartialModel())) as client:
        pending = client.post('/api/agent/edit', json=payload).json()
        error = pending['tool_calls'][0]['validation_errors'][0]
        response = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={
            'batch_id': pending['batch_id'], 'canvas_context': payload['canvas_context'], 'results': [{
                'tool_call_id': 'write-1', 'ok': False, 'message': '部分成功', 'changed_ids': ['title-1'], 'items': [
                    {'target_index': 0, 'target_id': 'title-1', 'fields': ['color'], 'ok': True, 'changed': True, 'message': '成功'}, error,
                ],
            }],
        })
        assert response.status_code == 200, response.text
        pending = response.json()
        assert pending['status'] == 'awaiting_tools'
        errors = pending['tool_calls'][0]['validation_errors']
        assert len(errors) == 1 and errors[0]['target_id'] == 'title-1'
        assert errors[0]['retryable'] is False
