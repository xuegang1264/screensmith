import asyncio
import json

import httpx
import pytest
from pydantic import ValidationError

from app.config import Settings
from app.model import ChatModel, model_request_timeout, stream_sink


def test_timeout_zero_disables_read_only_and_accepts_long_finite_values():
    settings = Settings(_env_file=None)
    timeout = model_request_timeout(settings)
    assert timeout.read is None
    assert timeout.connect == 15
    assert timeout.write == 60
    assert timeout.pool == 30
    assert model_request_timeout(Settings(_env_file=None, model_timeout_seconds=900)).read == 900
    with pytest.raises(ValidationError):
        Settings(_env_file=None, model_timeout_seconds=-1)


@pytest.mark.asyncio
@pytest.mark.parametrize('protocol,streaming', [('chat-completions', False), ('chat-completions', True), ('responses', True)])
@pytest.mark.parametrize('read_seconds', [0, 900])
@pytest.mark.parametrize('output_tokens', [0, 16384])
async def test_all_model_paths_apply_upstream_read_setting(protocol, streaming, read_seconds, output_tokens):
    def upstream(request):
        body = json.loads(request.content)
        output_key = 'max_output_tokens' if protocol == 'responses' else 'max_tokens'
        if output_tokens:
            assert body[output_key] == output_tokens
        else:
            assert 'max_tokens' not in body and 'max_output_tokens' not in body
        assert request.extensions['timeout'] == {
            'connect': 15, 'read': read_seconds or None, 'write': 60, 'pool': 30}
        if protocol == 'responses':
            event = {'type': 'response.completed', 'response': {'status': 'completed', 'output': [
                {'type': 'message', 'content': [{'type': 'output_text', 'text': '完成'}]}]}}
        elif streaming:
            assert json.loads(request.content)['stream'] is True
            event = {'choices': [{'delta': {'content': '完成'}, 'finish_reason': 'stop'}]}
        else:
            return httpx.Response(200, json={'choices': [{'message': {'content': '完成'}}]})
        return httpx.Response(200, content=('data: ' + json.dumps(event) + '\n\n').encode())

    settings = Settings(_env_file=None, model_base_url='http://model.test/v1', model_api_key='test',
                        model_name='glm-5.4', model_protocol=protocol, model_timeout_seconds=read_seconds,
                        model_max_output_tokens=output_tokens)
    token = stream_sink.set((lambda event: None) if streaming else None)
    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
            assert await ChatModel(settings, client).generate([{'role': 'user', 'content': '测试'}]) == '完成'
    finally:
        stream_sink.reset(token)


@pytest.mark.asyncio
async def test_unlimited_read_keeps_manual_cancellation_available():
    entered = asyncio.Event()

    async def upstream(request):
        assert request.extensions['timeout']['read'] is None
        entered.set()
        await asyncio.Event().wait()

    settings = Settings(_env_file=None, model_base_url='http://model.test/v1', model_api_key='test', model_name='glm-5.4')
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        task = asyncio.create_task(ChatModel(settings, client).generate([{'role': 'user', 'content': '测试'}]))
        await asyncio.wait_for(entered.wait(), timeout=1)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
