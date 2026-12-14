import asyncio
import copy
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.model import ChatModel, ModelUnavailable, stream_sink
from app.observability import RequestTrace, configure_logging, log_event, trace_context
from test_editor_tools import PAYLOAD, EditorModel


PRIVATE = 'private-content-must-not-appear'


def records(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def test_requests_and_resume_share_session_but_have_distinct_request_ids(tmp_path):
    path = tmp_path / 'agent.jsonl'
    value = copy.deepcopy(PAYLOAD)
    value['messages'][0]['content'] = PRIVATE
    settings = Settings(_env_file=None, agent_log_file=str(path), model_api_key=PRIVATE)
    with TestClient(create_app(settings, EditorModel())) as client:
        first = client.post('/api/agent/edit?secret=' + PRIVATE, json=value, headers={'X-Request-ID': PRIVATE})
        pending = first.json()
        first_id = first.headers['x-request-id']
        second = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={'batch_id': pending['batch_id'],
            'results': [{'tool_call_id': 'write-1', 'ok': True, 'message': PRIVATE, 'changed_ids': ['title-1']}]})
        assert second.status_code == 200
        second_id = second.headers['x-request-id']
        assert first_id != second_id
        assert first_id != PRIVATE
    rows = records(path)
    ends = [row for row in rows if row['event'] == 'agent.request.end']
    assert len(ends) == 2
    assert {row['request_id'] for row in ends} == {first_id, second_id}
    assert {row['session_id'] for row in ends} == {pending['session_id']}
    assert all(row['outcome'] == 'ok' and row['duration_ms'] >= 0 for row in ends)
    assert ends[1]['route'] == '/api/agent/edit/{session_id}/resume'
    assert ends[1]['executed_batches'] == 1
    assert ends[1]['changed_targets'] == 1
    assert any(row['event'] == 'agent.node.end' and row['outcome'] == 'paused' for row in rows)
    assert any(row['event'] == 'agent.tool.end' and row['outcome'] == 'awaiting_browser' for row in rows)
    assert any(row['event'] == 'agent.batch.received' for row in rows)
    assert PRIVATE not in path.read_text()


@pytest.mark.parametrize('exception', [ModelUnavailable(PRIVATE), RuntimeError(PRIVATE)])
def test_sse_errors_after_200_are_not_logged_as_success(tmp_path, exception):
    path = tmp_path / 'agent.jsonl'

    class BrokenModel:
        async def generate_tools(self, messages, tools):
            raise exception

    with TestClient(create_app(Settings(_env_file=None, agent_log_file=str(path)), BrokenModel())) as client:
        response = client.post('/api/agent/edit/stream', json=PAYLOAD)
        assert response.status_code == 200
        assert '"type": "error"' in response.text
    rows = records(path)
    end = next(row for row in rows if row['event'] == 'agent.request.end')
    assert end['http_status'] == 200 and end['outcome'] == 'error'
    assert end['request_id'] == response.headers['x-request-id']
    assert any(row['event'] == 'agent.stream.error' and row['error_type'] == type(exception).__name__ for row in rows)
    assert PRIVATE not in path.read_text()


@pytest.mark.asyncio
@pytest.mark.parametrize('protocol', ['chat-completions', 'responses'])
async def test_model_logs_timings_counts_and_usage_without_contents(tmp_path, protocol):
    path = tmp_path / 'model.jsonl'
    settings = Settings(_env_file=None, agent_log_file=str(path), model_base_url='http://model.test/v1',
                        model_name='glm-5.4', model_api_key=PRIVATE, model_protocol=protocol)
    close = configure_logging(settings)

    def upstream(request):
        if protocol == 'responses':
            events = [{'type': 'response.output_text.delta', 'delta': PRIVATE},
                      {'type': 'response.completed', 'response': {'status': 'completed', 'usage': {
                          'input_tokens': 12, 'output_tokens': 3, 'total_tokens': 15, 'private': PRIVATE},
                          'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': PRIVATE}]}]}}]
        else:
            events = [{'choices': [{'delta': {'content': PRIVATE}, 'finish_reason': 'stop'}],
                       'usage': {'prompt_tokens': 12, 'completion_tokens': 3, 'total_tokens': 15, 'private': PRIVATE}}]
        return httpx.Response(200, content=''.join('data: ' + json.dumps(e) + '\n\n' for e in events).encode())

    token = trace_context.set(RequestTrace('request-test', session_id='session-test'))
    sink = stream_sink.set(lambda event: None)
    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
            result = await ChatModel(settings, client).generate([{'role': 'user', 'content': [
                {'type': 'text', 'text': PRIVATE}, {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + PRIVATE}}]}])
            assert result == PRIVATE
    finally:
        stream_sink.reset(sink)
        trace_context.reset(token)
        close()
    rows = records(path)
    start = next(row for row in rows if row['event'] == 'model.call.start')
    end = next(row for row in rows if row['event'] == 'model.call.end')
    assert start['model_call_id'] == end['model_call_id']
    assert start['image_count'] == 1
    assert start['text_chars'] == len(PRIVATE)
    assert end['outcome'] == 'ok'
    assert end['output_chars'] == len(PRIVATE)
    assert end['usage']['total_tokens'] == 15
    assert end['first_text_ms'] >= 0 and end['first_event_ms'] >= 0
    assert 'private' not in end['usage']
    assert PRIVATE not in path.read_text()
    assert 'data:image' not in path.read_text()


@pytest.mark.asyncio
async def test_concurrent_inputs_append_both_requests_without_reset(tmp_path):
    path = tmp_path / 'agent.jsonl'
    settings = Settings(_env_file=None, agent_log_file=str(path), model_base_url='http://model.test/v1',
                        model_name='glm-5.4', model_api_key=PRIVATE)

    async def upstream(request):
        await asyncio.sleep(.01)
        return httpx.Response(200, json={'choices': [{'message': {'content': PRIVATE}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as model_client:
        app = create_app(settings, ChatModel(settings, model_client))
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://agent.test') as client:
                responses = await asyncio.gather(*[client.post('/api/agent/chat', json={
                    'messages': [{'role': 'user', 'content': PRIVATE}]}) for _ in range(2)])
    ids = {response.headers['x-request-id'] for response in responses}
    assert len(ids) == 2
    rows = records(path)
    kept_ids = {row['request_id'] for row in rows if 'request_id' in row}
    assert kept_ids == ids
    for request_id in kept_ids:
        events = [row for row in rows if row.get('request_id') == request_id]
        assert len([row for row in events if row['event'] == 'model.call.start']) == 1
        assert len([row for row in events if row['event'] == 'model.call.end']) == 1
        end = next(row for row in events if row['event'] == 'agent.request.end')
        assert end['model_calls'] == 1
        assert end['model_duration_ms'] >= 0
        assert all(row.get('phase') == 'respond' for row in events if row['event'].startswith('model.call'))
    assert PRIVATE not in path.read_text()


def test_rotating_json_logs_are_valid_and_handlers_do_not_duplicate(tmp_path):
    path = tmp_path / 'agent.jsonl'
    settings = Settings(_env_file=None, agent_log_file=str(path), agent_log_max_bytes=1024, agent_log_backups=2)
    for _ in range(2):
        close = configure_logging(settings)
        try:
            for count in range(40):
                log_event('test.rotation', count=count)
        finally:
            close()
    files = list(tmp_path.glob('agent.jsonl*'))
    assert len(files) == 3
    assert all(records(file) for file in files)
    assert all(file.stat().st_size <= 1024 for file in files)


@pytest.mark.asyncio
async def test_cancelled_model_call_is_logged_and_metrics_context_is_cleared(tmp_path):
    from app.model import model_metrics
    path = tmp_path / 'cancel.jsonl'
    settings = Settings(_env_file=None, agent_log_file=str(path), model_base_url='http://model.test/v1',
                        model_name='glm-5.4', model_api_key=PRIVATE)
    entered = asyncio.Event()

    async def upstream(request):
        entered.set()
        await asyncio.Event().wait()

    close = configure_logging(settings)
    try:
        async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
            task = asyncio.create_task(ChatModel(settings, client).generate([{'role': 'user', 'content': PRIVATE}]))
            await asyncio.wait_for(entered.wait(), timeout=1)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        assert model_metrics.get() is None
    finally:
        close()
    end = next(row for row in records(path) if row['event'] == 'model.call.end')
    assert end['outcome'] == 'cancelled'
    assert end['error_type'] == 'CancelledError'
    assert PRIVATE not in path.read_text()


def test_new_messages_and_older_resumes_all_append_to_the_same_conversation(tmp_path):
    path = tmp_path / 'agent.jsonl'
    with TestClient(create_app(Settings(_env_file=None, agent_log_file=str(path)), EditorModel())) as client:
        first = client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': 'continuous-chat', 'X-Turn-ID': 'turn-1'})
        old = first.json()
        old_id = first.headers['x-request-id']
        before_second = path.read_text()
        second = client.post('/api/agent/edit/stream', json=PAYLOAD, headers={'X-Conversation-ID': 'continuous-chat', 'X-Turn-ID': 'turn-2'})
        new = next(json.loads(line[6:])['data'] for line in second.text.splitlines()
                   if line.startswith('data: ') and json.loads(line[6:]).get('type') == 'result')
        assert path.read_text().startswith(before_second)
        before_resume = path.read_text()
        done = client.post(f"/api/agent/edit/{old['session_id']}/resume", json={'batch_id': old['batch_id'],
            'results': [{'tool_call_id': 'write-1', 'ok': True, 'message': '成功', 'changed_ids': ['title-1']}]})
        assert done.status_code == 200
        assert path.read_text().startswith(before_resume)
        latest = client.post(f"/api/agent/edit/{new['session_id']}/resume/stream", json={'batch_id': new['batch_id'],
            'results': [{'tool_call_id': 'write-1', 'ok': True, 'message': '成功', 'changed_ids': ['title-1']}]})
        assert latest.status_code == 200
        rows = records(path)
        assert old_id in {row['request_id'] for row in rows}
        assert {row['conversation_id'] for row in rows} == {'continuous-chat'}
        assert done.headers['x-turn-id'] == 'turn-1'
        assert latest.headers['x-turn-id'] == 'turn-2'
        assert all(not row['log_reset'] for row in rows if row['event'] == 'agent.request.start')


def test_clarification_answer_preserves_log_and_uses_a_new_message_turn(tmp_path):
    from test_clarification import ClarifyModel
    path = tmp_path / 'agent.jsonl'
    with TestClient(create_app(Settings(_env_file=None, agent_log_file=str(path)), ClarifyModel())) as client:
        first = client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': 'clarification-chat', 'X-Turn-ID': 'question-turn'})
        pending = first.json()
        before = path.read_text()
        answer = client.post(f"/api/agent/edit/{pending['session_id']}/answer/stream", json={
            'clarification_id': pending['clarification_id'], 'answer': '整个页面',
            'canvas_context': PAYLOAD['canvas_context']}, headers={'X-Turn-ID': 'answer-turn'})
        assert answer.status_code == 200
        assert path.read_text().startswith(before)
        rows = records(path)
        assert {row['conversation_id'] for row in rows} == {'clarification-chat'}
        assert {row['turn_id'] for row in rows} == {'question-turn', 'answer-turn'}
        assert all(not row['log_reset'] for row in rows if row['event'] == 'agent.request.start')


def test_reset_discards_rotated_logs_from_previous_user_input(tmp_path):
    from app.observability import reset_user_log
    path = tmp_path / 'agent.jsonl'
    close = configure_logging(Settings(_env_file=None, agent_log_file=str(path),
                                       agent_log_max_bytes=1024, agent_log_backups=2))
    try:
        for index in range(40):
            log_event('old.input', count=index)
        assert len(list(tmp_path.glob('agent.jsonl*'))) == 3
        reset_user_log()
        log_event('new.input')
        assert len(list(tmp_path.glob('agent.jsonl*'))) == 1
        assert [row['event'] for row in records(path)] == ['new.input']
    finally:
        close()


def test_explicit_clear_starts_a_clean_log_and_invalidates_pending_tasks(tmp_path):
    from uuid import uuid4
    conversation = str(uuid4())
    other = str(uuid4())
    next_conversation = str(uuid4())
    path = tmp_path / 'agent.jsonl'
    path.write_text('{"event":"legacy.record"}\n')
    with TestClient(create_app(Settings(_env_file=None, agent_log_file=str(path)), EditorModel())) as client:
        pending = client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': conversation}).json()
        client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': other})
        assert any(row.get('conversation_id') == conversation for row in records(path))
        assert any(row.get('conversation_id') == other for row in records(path))
        response = client.post('/api/agent/conversations/clear', json={'conversation_id': conversation, 'next_conversation_id': next_conversation})
        assert response.status_code == 200, response.text
        assert response.json()['conversation_id'] == next_conversation
        rows = records(path)
        assert not any(row.get('conversation_id') == conversation for row in rows)
        assert not any(row.get('conversation_id') == other for row in rows)
        assert not any(row['event'] == 'legacy.record' for row in rows)
        assert any(row['event'] == 'agent.conversation.cleared' and row['conversation_id'] == next_conversation for row in rows)
        before_stale_resume = path.read_text()
        stale = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={'batch_id': pending['batch_id'],
            'results': [{'tool_call_id': 'write-1', 'ok': True, 'message': '成功', 'changed_ids': ['title-1']}]})
        assert stale.status_code == 404
        assert path.read_text() == before_stale_resume
        invalid = client.post('/api/agent/conversations/clear', json={'conversation_id': other, 'next_conversation_id': other})
        assert invalid.status_code == 422
        assert path.read_text() == before_stale_resume


def test_start_fresh_conversation_cleans_all_logs_and_retry_preserves_current_records(tmp_path):
    path = tmp_path / 'agent.jsonl'
    path.write_text('{"event":"legacy.record"}\n')
    backup = tmp_path / 'agent.jsonl.1'
    backup.write_text('{"event":"old.rotation"}\n')
    with TestClient(create_app(Settings(_env_file=None, agent_log_file=str(path)), EditorModel())) as client:
        pending = client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': 'previous-chat'}).json()
        response = client.post('/api/agent/conversations/start', json={'conversation_id': 'fresh-chat'})
        assert response.status_code == 200
        assert response.headers['x-conversation-id'] == 'fresh-chat'
        assert not backup.exists()
        assert {row['conversation_id'] for row in records(path)} == {'fresh-chat'}
        assert any(row['event'] == 'agent.conversation.started' and row['log_reset'] for row in records(path))
        client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': 'fresh-chat'})
        before_retry = path.read_text()
        retry = client.post('/api/agent/conversations/start', json={'conversation_id': 'fresh-chat'})
        assert retry.status_code == 200
        assert path.read_text().startswith(before_retry)
        assert any(row['event'] == 'agent.conversation.started' and not row['log_reset'] for row in records(path))
        before_old_request = path.read_text()
        client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={'batch_id': pending['batch_id'],
            'results': [{'tool_call_id': 'write-1', 'ok': True, 'message': '成功', 'changed_ids': ['title-1']}]})
        client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': 'previous-chat'})
        assert path.read_text() == before_old_request


def test_each_conversation_writes_its_own_log_file(tmp_path):
    from uuid import uuid4
    first, second = str(uuid4()), str(uuid4())
    path = tmp_path / 'agent.jsonl'
    with TestClient(create_app(Settings(_env_file=None, agent_log_file=str(path)), EditorModel())) as client:
        client.post('/api/agent/conversations/start', json={'conversation_id': first})
        client.post('/api/agent/conversations/start', json={'conversation_id': second})
        client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': first})
        client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': second})
        first_file = tmp_path / 'conversations' / f'{first}.jsonl'
        second_file = tmp_path / 'conversations' / f'{second}.jsonl'
        assert first_file.exists() and second_file.exists()
        assert {row['conversation_id'] for row in records(first_file)} == {first}
        assert {row['conversation_id'] for row in records(second_file)} == {second}


def test_delete_conversation_removes_log_file_and_pending_tasks(tmp_path):
    from uuid import uuid4
    conversation = str(uuid4())
    path = tmp_path / 'agent.jsonl'
    with TestClient(create_app(Settings(_env_file=None, agent_log_file=str(path)), EditorModel())) as client:
        client.post('/api/agent/conversations/start', json={'conversation_id': conversation})
        pending = client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': conversation}).json()
        log_file = tmp_path / 'conversations' / f'{conversation}.jsonl'
        assert log_file.exists()
        response = client.post('/api/agent/conversations/delete', json={'conversation_id': conversation})
        assert response.status_code == 200, response.text
        assert response.json()['conversation_id'] == conversation
        assert not log_file.exists()
        stale = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={'batch_id': pending['batch_id'],
            'results': [{'tool_call_id': 'write-1', 'ok': True, 'message': '成功', 'changed_ids': ['title-1']}]})
        assert stale.status_code == 404


def test_clear_removes_old_conversation_log_and_starts_new_one(tmp_path):
    from uuid import uuid4
    conversation, next_conversation = str(uuid4()), str(uuid4())
    path = tmp_path / 'agent.jsonl'
    with TestClient(create_app(Settings(_env_file=None, agent_log_file=str(path)), EditorModel())) as client:
        client.post('/api/agent/conversations/start', json={'conversation_id': conversation})
        client.post('/api/agent/edit', json=PAYLOAD, headers={'X-Conversation-ID': conversation})
        old_file = tmp_path / 'conversations' / f'{conversation}.jsonl'
        assert old_file.exists()
        response = client.post('/api/agent/conversations/clear', json={'conversation_id': conversation, 'next_conversation_id': next_conversation})
        assert response.status_code == 200, response.text
        assert not old_file.exists()
        new_file = tmp_path / 'conversations' / f'{next_conversation}.jsonl'
        assert new_file.exists()
        assert {row['conversation_id'] for row in records(new_file)} == {next_conversation}


def test_new_log_filters_inflight_records_from_previous_conversation(tmp_path):
    from app.observability import start_conversation_log
    path = tmp_path / 'agent.jsonl'
    close = configure_logging(Settings(_env_file=None, agent_log_file=str(path)))
    try:
        generation, _ = start_conversation_log('old-chat')
        old_trace = RequestTrace('old', conversation_id='old-chat', log_generation=generation)
        start_conversation_log('new-chat')
        token = trace_context.set(old_trace)
        try:
            log_event('old.late.record')
        finally:
            trace_context.reset(token)
        assert records(path) == []
    finally:
        close()


def test_scoped_clear_filters_late_records_without_dropping_other_tabs_or_fragments(tmp_path):
    from uuid import uuid4
    from app.observability import reset_user_log
    conversation, other = str(uuid4()), str(uuid4())
    path = tmp_path / 'agent.jsonl'
    close = configure_logging(Settings(_env_file=None, agent_log_file=str(path), agent_log_max_bytes=1024, agent_log_backups=5))
    try:
        for index in range(12):
            for name in (conversation, other):
                token = trace_context.set(RequestTrace('request', conversation_id=name, conversation_generation=0))
                try:
                    log_event('before.clear', index=index)
                finally:
                    trace_context.reset(token)
        reset_user_log(conversation)
        token = trace_context.set(RequestTrace('old-request', conversation_id=conversation, conversation_generation=0))
        try:
            log_event('old.late.record')
        finally:
            trace_context.reset(token)
        token = trace_context.set(RequestTrace('other-request', conversation_id=other, conversation_generation=0))
        try:
            log_event('other.still.running')
        finally:
            trace_context.reset(token)
        rows = [row for file in tmp_path.glob('agent.jsonl*') for row in records(file)]
        assert not any(row['conversation_id'] == conversation for row in rows)
        assert any(row['conversation_id'] == other for row in rows)
        assert any(row['event'] == 'other.still.running' for row in rows)
    finally:
        close()
