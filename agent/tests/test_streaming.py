import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.model import ChatModel, ModelUnavailable, emit_stream, stream_sink
from test_editor_tools import PAYLOAD, EditorModel


def sse(data):
    return ('data: ' + json.dumps(data, ensure_ascii=False) + '\n\n').encode()


@pytest.mark.asyncio
@pytest.mark.parametrize('protocol', ['chat-completions', 'responses'])
async def test_delta_arrives_before_model_finishes(protocol):
    received = asyncio.Event()
    release = asyncio.Event()
    events = []

    class Body(httpx.AsyncByteStream):
        async def __aiter__(self):
            if protocol == 'responses':
                yield sse({'type': 'response.output_text.delta', 'delta': '**你好**'})
            else:
                yield sse({'choices': [{'delta': {'content': '**你好**'}, 'finish_reason': None}]})
            await release.wait()
            if protocol == 'responses':
                yield sse({'type': 'response.completed', 'response': {'status': 'completed'}})
            else:
                yield sse({'choices': [{'delta': {}, 'finish_reason': 'stop'}]})
                yield b'data: [DONE]\n\n'

    def upstream(request):
        assert json.loads(request.content)['stream'] is True
        return httpx.Response(200, stream=Body())

    def sink(event):
        events.append(event)
        if event['type'] == 'delta':
            received.set()

    token = stream_sink.set(sink)
    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
            model = ChatModel(Settings(_env_file=None, model_base_url='http://model/v1', model_name='test', model_api_key='test', model_protocol=protocol), client)
            task = asyncio.create_task(model.generate([{'role': 'user', 'content': '你好'}]))
            await asyncio.wait_for(received.wait(), 1)
            assert not task.done()
            assert events[-1]['text'] == '**你好**'
            release.set()
            assert await task == '**你好**'
    finally:
        release.set()
        stream_sink.reset(token)


@pytest.mark.asyncio
async def test_chat_stream_rejects_truncation_and_invalid_tool_json():
    for content in [
        sse({'choices': [{'delta': {'content': '未完成'}}]}),
        sse({'choices': [{'delta': {'tool_calls': [{'index': 0, 'id': 'bad', 'function': {'name': 'update_component_style', 'arguments': '{'}}]}, 'finish_reason': 'tool_calls'}]}),
    ]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=content))) as client:
            model = ChatModel(Settings(_env_file=None, model_base_url='http://model/v1', model_name='test', model_api_key='test', model_protocol='chat-completions'), client)
            token = stream_sink.set(lambda event: None)
            try:
                with pytest.raises(ModelUnavailable):
                    await model.generate_tools([{'role': 'user', 'content': '修改'}], [])
            finally:
                stream_sink.reset(token)


def parse_events(response):
    assert response.headers['content-type'].startswith('text/event-stream')
    assert response.headers['x-accel-buffering'] == 'no'
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith('data: ')]


def test_stream_tool_roundtrip_and_session_cleanup():
    class StreamingModel(EditorModel):
        async def generate(self, messages):
            emit_stream('reset')
            emit_stream('delta', text='**修改成功**')
            return '**修改成功**'

    with TestClient(create_app(Settings(_env_file=None), StreamingModel())) as client:
        events = parse_events(client.post('/api/agent/edit/stream', json=PAYLOAD))
        pending = next(e['data'] for e in events if e['type'] == 'result')
        assert pending['status'] == 'awaiting_tools'
        assert events[-1]['type'] == 'done'
        path = '/api/agent/edit/' + pending['session_id'] + '/resume/stream'
        results = [{'tool_call_id': 'write-1', 'ok': True, 'message': '已修改', 'changed_ids': ['title-1']}]
        events = parse_events(client.post(path, json={'results': results}))
        assert [e['type'] for e in events] == ['phase', 'reset', 'delta', 'result', 'done']
        assert events[0]['phase'] == 'summarizing'
        assert events[-2]['data']['reply'] == '**修改成功**'
        assert not client.app.state.editor.sessions
        events = parse_events(client.post(path, json={'results': results}))
        assert events[0]['type'] == 'error'
        assert events[-1]['type'] == 'done'


@pytest.mark.asyncio
async def test_fragmented_tool_calls_are_assembled_only_after_completion():
    events = [
        {'choices': [{'delta': {'tool_calls': [{'index': 0, 'id': 'write-1', 'function': {'name': 'update_component_style', 'arguments': '{"targets":'}}]}}]},
        {'choices': [{'delta': {'tool_calls': [{'index': 0, 'function': {'arguments': '[{"id":"title-1","patch":{"color":"blue"}}]}'}}]}}]},
        {'choices': [{'delta': {}, 'finish_reason': 'tool_calls'}]},
    ]
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b''.join(sse(e) for e in events)))) as client:
        model = ChatModel(Settings(_env_file=None, model_base_url='http://model/v1', model_name='test', model_api_key='test', model_protocol='chat-completions'), client)
        emitted = []
        token = stream_sink.set(emitted.append)
        try:
            result = await model.generate_tools([{'role': 'user', 'content': '修改'}], [])
        finally:
            stream_sink.reset(token)
        assert result['tool_calls'][0]['arguments']['targets'][0]['patch'] == {'color': 'blue'}
        assert all(e['type'] != 'delta' for e in emitted)


@pytest.mark.asyncio
async def test_cancellation_removes_in_progress_editor_checkpoint():
    from app.editor_tools import EditorService, EditRequest

    started = asyncio.Event()

    class SlowModel:
        async def generate_tools(self, messages, tools):
            started.set()
            await asyncio.Event().wait()

    service = EditorService(SlowModel())
    task = asyncio.create_task(service.start(EditRequest.model_validate(PAYLOAD)))
    await asyncio.wait_for(started.wait(), 1)
    assert service.sessions
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert not service.sessions
