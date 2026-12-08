import json

import httpx
import pytest

from app.config import Settings
from app.model import ChatModel, ModelUnavailable, stream_sink
from app.observability import RequestTrace, configure_logging, error_fields, trace_context
from app.upstream_errors import MAX_ERROR_BYTES, diagnostics


@pytest.mark.asyncio
@pytest.mark.parametrize('mode', ['json', 'chat-stream', 'responses'])
async def test_429_diagnostics_survive_error_chain_and_are_redacted(tmp_path, mode):
    path = tmp_path / 'agent.jsonl'
    secret = 'configured-api-key-never-log'
    prompt = 'private user prompt never log this'
    settings = Settings(_env_file=None, agent_log_file=str(path), model_base_url='http://gateway.test/v1',
                        model_api_key=secret, model_name='test', model_protocol='responses' if mode == 'responses' else 'chat-completions')
    def upstream(request):
        return httpx.Response(429, json={'error': {'code': 'insufficient_quota', 'type': 'quota_error',
            'message': f'Quota exhausted. api_key={secret} Bearer sk-testcredential {prompt} https://user:pass@gateway.test?token=private'}},
            headers={'X-Request-ID': 'provider-request-123', 'Retry-After': '30',
                     'X-RateLimit-Remaining-Tokens': '0', 'Set-Cookie': 'private-cookie'})
    close = configure_logging(settings)
    sink = stream_sink.set((lambda event: None) if mode == 'chat-stream' else None)
    trace = trace_context.set(RequestTrace('local-request'))
    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
            with pytest.raises(ModelUnavailable) as caught:
                await ChatModel(settings, client).generate([{'role': 'user', 'content': prompt}])
        fields = error_fields(caught.value)
        assert fields['upstream_http_status'] == 429
        assert fields['error_message'] == '模型服务返回 HTTP 429：模型服务限流或额度不足，请稍后重试'
        assert fields['upstream_429_reason'] == 'quota_exhausted'
        assert fields['upstream_request_id'] == 'provider-request-123'
        assert fields['upstream_retry_after'] == '30'
        assert fields['upstream_remaining_tokens'] == '0'
        assert 'Quota exhausted' in fields['upstream_error_message']
    finally:
        stream_sink.reset(sink)
        trace_context.reset(trace)
        close()
    text = path.read_text()
    rows = [json.loads(line) for line in text.splitlines()]
    row = next(row for row in rows if row['event'] == 'model.call.end')
    assert row['outcome'] == 'error'
    assert row['error_message'] == fields['error_message']
    assert all(private not in text for private in [secret, prompt, 'sk-testcredential', 'user:pass', 'token=private', 'private-cookie'])


@pytest.mark.parametrize('message,code,expected', [
    ('Too many concurrent requests', '', 'concurrency_limit'),
    ('Tokens per minute exceeded', '', 'token_rate_limit'),
    ('Requests per minute exceeded', '', 'request_rate_limit'),
    ('余额不足', '', 'quota_exhausted'),
    ('', 'insufficient_quota', 'quota_exhausted'),
    ('Too many requests', '', 'unknown'),
    ('', '', 'unknown'),
])
def test_429_classification_requires_explicit_evidence(message, code, expected):
    result = diagnostics(json.dumps({'error': {'message': message, 'code': code}}).encode(), {}, 429)
    assert result['upstream_429_reason'] == expected


def test_non_json_large_errors_and_arbitrary_exceptions_do_not_leak():
    result = diagnostics(b'<html>private diagnostic</html>' * MAX_ERROR_BYTES, {}, 429)
    assert result['upstream_error_body_truncated'] is True
    assert result['upstream_429_reason'] == 'unknown'
    assert 'upstream_error_message' not in result
    assert error_fields(RuntimeError('private diagnostic')) == {'error_type': 'RuntimeError'}
    result = diagnostics(json.dumps({'error': {'message': 'x' * 1000}}).encode(), {}, 503)
    assert len(result['upstream_error_message']) == 512
    assert 'upstream_429_reason' not in result


@pytest.mark.asyncio
async def test_stream_error_body_read_is_bounded_and_closed():
    class ErrorBody(httpx.AsyncByteStream):
        reads = 0
        closed = False

        async def __aiter__(self):
            for _ in range(100):
                self.reads += 1
                yield b'x' * 4096

        async def aclose(self):
            self.closed = True

    body = ErrorBody()
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/v1', model_name='test', model_api_key='secret')
    sink = stream_sink.set(lambda event: None)
    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(429, stream=body))) as client:
            with pytest.raises(ModelUnavailable) as caught:
                await ChatModel(settings, client).generate([{'role': 'user', 'content': 'hello'}])
        assert body.reads == 5
        assert body.closed
        assert error_fields(caught.value)['upstream_error_body_truncated'] is True
    finally:
        stream_sink.reset(sink)


@pytest.mark.asyncio
async def test_error_body_read_failure_preserves_429_and_request_id():
    from app.upstream_errors import check_status

    class BrokenBody(httpx.AsyncByteStream):
        async def __aiter__(self):
            raise httpx.ReadError('private connection data')
            yield b''

    response = httpx.Response(429, headers={'X-Request-ID': 'trace-429'}, stream=BrokenBody(), request=httpx.Request('POST', 'https://gateway.test'))
    try:
        with pytest.raises(httpx.HTTPStatusError) as caught:
            await check_status(response)
        details = caught.value.response.extensions['agent_error_diagnostics']
        assert details['upstream_error_body_read_failed'] is True
        assert details['upstream_request_id'] == 'trace-429'
        assert details['upstream_429_reason'] == 'unknown'
        assert 'private' not in json.dumps(details)
    finally:
        await response.aclose()


@pytest.mark.asyncio
async def test_sse_error_log_contains_same_chinese_message_as_frontend(tmp_path):
    from app.main import create_app
    from test_editor_tools import PAYLOAD

    path = tmp_path / 'agent.jsonl'
    settings = Settings(_env_file=None, agent_log_file=str(path), model_base_url='http://gateway.test/v1', model_name='test', model_api_key='secret')
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(429, json={
        'error': {'code': 'rate_limit_exceeded', 'message': 'Concurrent requests limit exceeded'}}, headers={'Retry-After': '2'}))) as upstream:
        app = create_app(settings, ChatModel(settings, upstream))
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://agent.test') as client:
                response = await client.post('/api/agent/edit/stream', json=PAYLOAD)
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    event = next(row for row in rows if row['event'] == 'agent.stream.error')
    assert event['error_message'] in response.text
    assert event['upstream_429_reason'] == 'concurrency_limit'
    assert event['upstream_retry_after'] == '2'
    end = next(row for row in rows if row['event'] == 'agent.request.end')
    assert end['http_status'] == 200
    assert end['outcome'] == 'error'
