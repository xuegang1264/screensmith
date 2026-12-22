import asyncio
import copy
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.editor_tools import EditorService
from app.main import create_app
from app.model import ChatModel, ModelUnavailable, selected_model, stream_sink, usage_sink
from app.model_catalog import ModelCatalog
from test_editor_tools import PAYLOAD, EditorModel


@pytest.mark.asyncio
@pytest.mark.parametrize('catalog_available', [True, False])
async def test_catalog_does_not_add_configured_models(catalog_available):
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/codex/v1', model_api_key='private-key',
                        model_name='default', model_routes={'glm-5.4': {'base_url': 'http://gateway.test/glm/v1'}})
    def upstream(request):
        return httpx.Response(200, json={'data': [{'id': 'discovered'}]}) if catalog_available else httpx.Response(429)
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        data = await ModelCatalog(settings, client).list_models()
    assert data['models'] == ([{'id': 'discovered'}] if catalog_available else [])
    assert bool(data['warning']) != catalog_available
    assert 'private-key' not in json.dumps(data)
    assert 'http://' not in json.dumps(data)


@pytest.mark.asyncio
async def test_catalog_merges_distinct_gateways_and_routes_discovered_models():
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/codex/v1', model_api_key='private-key',
                        model_name='default', model_routes={
                            name: {'base_url': 'http://gateway.test/glm/v1', 'protocol': 'chat-completions'}
                            for name in ('configured-glm', 'another-configured-glm')})
    discovery_paths = []
    glm_available = True

    def upstream(request):
        assert request.headers['Authorization'] == 'Bearer private-key'
        if request.method == 'GET':
            discovery_paths.append(request.url.path)
            if request.url.path == '/codex/v1/models':
                return httpx.Response(200, json={'data': ['gpt-model', 'shared-model']})
            assert request.url.path == '/glm/v1/models'
            return httpx.Response(200, json={'data': ['glm-model', 'shared-model']}) if glm_available else httpx.Response(503)
        assert request.url.path == '/glm/v1/chat/completions'
        assert json.loads(request.content)['model'] == 'glm-model'
        return httpx.Response(200, json={'choices': [{'message': {'content': 'OK'}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        catalog = ModelCatalog(settings, client)
        result = await catalog.list_models()
        assert sorted(discovery_paths) == ['/codex/v1/models', '/glm/v1/models']
        assert result['models'] == [{'id': name} for name in ('glm-model', 'gpt-model', 'shared-model')]
        assert not result['warning']
        assert catalog.model_endpoint('shared-model') == ('http://gateway.test/codex/v1', 'responses')

        glm_available = False
        result = await catalog.list_models()
        assert result['models'] == [{'id': name} for name in ('gpt-model', 'shared-model')]
        assert '部分网关' in result['warning']
        model = ChatModel(settings, client, catalog)
        token = selected_model.set('glm-model')
        try:
            assert await model.generate([{'role': 'user', 'content': 'hi'}]) == 'OK'
        finally:
            selected_model.reset(token)


@pytest.mark.asyncio
@pytest.mark.parametrize('streaming', [False, True])
async def test_model_route_switches_address_and_protocol_with_shared_key_without_cross_request_leaks(streaming):
    requests = []
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/codex/v1', model_api_key='shared-key',
                        model_name='default', model_protocol='responses',
                        model_routes={'glm-5.4': {'base_url': 'http://gateway.test/glm/v1/'}})
    async def upstream(request):
        await asyncio.sleep(0)
        body = json.loads(request.content)
        requests.append((request.url.path, body['model']))
        assert request.headers['Authorization'] == 'Bearer shared-key'
        if body['model'] == 'glm-5.4':
            assert request.url.path == '/glm/v1/chat/completions'
            if not streaming:
                return httpx.Response(200, json={'choices': [{'message': {'content': 'OK'}}]})
            events = [{'choices': [{'delta': {'content': 'OK'}, 'finish_reason': 'stop'}]}]
        else:
            assert request.url.path == '/codex/v1/responses'
            events = [{'type': 'response.completed', 'response': {'status': 'completed', 'output': [
                {'type': 'message', 'content': [{'type': 'output_text', 'text': 'OK'}]}]}}]
        return httpx.Response(200, content=''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode())
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        model = ChatModel(settings, client)
        async def generate(name):
            token = selected_model.set(name)
            sink = stream_sink.set((lambda event: None) if streaming else None)
            try:
                assert await model.generate([{'role': 'user', 'content': 'hi'}]) == 'OK'
            finally:
                stream_sink.reset(sink)
                selected_model.reset(token)
        await asyncio.gather(generate('glm-5.4'), generate('other-model'))
        assert await model.generate([{'role': 'user', 'content': 'hi'}]) == 'OK'
    assert set(requests) == {('/glm/v1/chat/completions', 'glm-5.4'), ('/codex/v1/responses', 'other-model'),
                             ('/codex/v1/responses', 'default')}
    assert settings.model_base_url == 'http://gateway.test/codex/v1'
    assert settings.model_protocol == 'responses'


@pytest.mark.asyncio
async def test_selected_route_stays_active_through_browser_tool_resume():
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/codex/v1', model_api_key='shared-key',
                        model_name='default', model_routes={'glm-5.4': {'base_url': 'http://gateway.test/glm/v1'}})
    paths = []
    def upstream(request):
        body = json.loads(request.content)
        paths.append(request.url.path)
        assert request.url.path == '/glm/v1/chat/completions'
        assert request.headers['Authorization'] == 'Bearer shared-key'
        assert body['model'] == 'glm-5.4'
        if body.get('tools'):
            return httpx.Response(200, json={'choices': [{'message': {'content': None, 'tool_calls': [
                {'id': 'route-write', 'type': 'function', 'function': {'name': 'update_component_style',
                    'arguments': json.dumps({'targets': [{'id': 'title-1', 'patch': {'color': '#1677ff'}}]})}}
            ]}}]})
        return httpx.Response(200, json={'choices': [{'message': {'content': '已修改'}}]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as model_client:
        app = create_app(settings, ChatModel(settings, model_client))
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://agent.test') as client:
                first = await client.post('/api/agent/edit', json={**copy.deepcopy(PAYLOAD), 'model_name': 'glm-5.4'})
                assert first.status_code == 200, first.text
                pending = first.json()
                assert pending['status'] == 'awaiting_tools'
                second = await client.post('/api/agent/edit/' + pending['session_id'] + '/resume', json={
                    'batch_id': pending['batch_id'], 'results': [
                        {'tool_call_id': 'route-write', 'ok': True, 'message': 'OK', 'changed_ids': ['title-1']}]})
                assert second.status_code == 200, second.text
                assert second.json()['status'] == 'completed'
    assert len(paths) >= 2
    assert selected_model.get() is None


@pytest.mark.asyncio
async def test_model_catalog_uses_server_credentials_and_deduplicates_discovered_models():
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/codex/v1', model_api_key='private-key', model_name='default')
    def upstream(request):
        assert request.url.path == '/codex/v1/models'
        assert request.headers['Authorization'] == 'Bearer private-key'
        return httpx.Response(200, json={'data': [{'id': 'b'}, {'id': 'a'}, {'id': 'b'}, {'id': 'private-key'}, {'id': []}, 'c']})
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        data = await ModelCatalog(settings, client).list_models()
    assert data == {'default_model': 'default', 'models': [{'id': name} for name in ['a', 'b', 'c']], 'warning': ''}
    assert 'private-key' not in json.dumps(data)


@pytest.mark.asyncio
@pytest.mark.parametrize('failure', ['network', 'auth', 'invalid', 'redirect'])
async def test_model_discovery_failure_returns_empty_catalog_without_secret(failure):
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/v1', model_api_key='private-key', model_name='default')
    def upstream(request):
        if failure == 'network':
            raise httpx.ConnectError('private-key', request=request)
        if failure == 'auth':
            return httpx.Response(401, json={'error': {'message': 'private-key'}})
        if failure == 'redirect':
            return httpx.Response(302, headers={'Location': 'http://other.test'})
        return httpx.Response(200, json={})
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        data = await ModelCatalog(settings, client).list_models()
    assert data['models'] == []
    assert data['warning']
    assert 'private-key' not in json.dumps(data)


def test_models_endpoint_works_without_model_configuration():
    with TestClient(create_app(Settings(_env_file=None, model_base_url='', model_api_key='', model_name=''))) as client:
        response = client.get('/api/agent/models')
        assert response.status_code == 200
        assert response.json() == {'default_model': '', 'models': [], 'warning': '模型服务尚未配置'}


@pytest.mark.asyncio
@pytest.mark.parametrize('protocol', ['chat-completions', 'responses'])
async def test_parallel_model_selection_is_isolated_and_usage_normalized(protocol):
    requests = []
    events = []
    def upstream(request):
        payload = json.loads(request.content)
        requests.append(payload)
        if protocol == 'responses':
            data = [{'type': 'response.completed', 'response': {'status': 'completed', 'usage': {'input_tokens': 12, 'output_tokens': 3, 'total_tokens': 15},
                     'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': 'OK'}]}]}}]
        else:
            assert payload['stream_options'] == {'include_usage': True}
            data = [{'choices': [{'delta': {'content': 'OK'}, 'finish_reason': 'stop'}]},
                    {'choices': [], 'usage': {'prompt_tokens': 12, 'completion_tokens': 3, 'total_tokens': 15}}]
        return httpx.Response(200, content=''.join('data: ' + json.dumps(event) + '\n\n' for event in data).encode())
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/v1', model_protocol=protocol, model_api_key='private', model_name='default')
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        model = ChatModel(settings, client)
        async def generate(name):
            token = selected_model.set(name)
            sink = stream_sink.set(lambda event: None)
            usage = usage_sink.set(events.append)
            try:
                await asyncio.sleep(0)
                assert await model.generate([{'role': 'user', 'content': 'hi'}]) == 'OK'
            finally:
                usage_sink.reset(usage)
                stream_sink.reset(sink)
                selected_model.reset(token)
        await asyncio.gather(generate('model-a'), generate('model-b'))
    assert {payload['model'] for payload in requests} == {'model-a', 'model-b'}
    assert settings.model_name == 'default'
    assert selected_model.get() is None
    assert len({event['model_call_id'] for event in events}) == 2
    assert {event['model'] for event in events} == {'model-a', 'model-b'}
    final = [event for event in events if event['reported']]
    assert len(final) == 2
    assert all(event['input_tokens'] == 12 and event['output_tokens'] == 3 and event['total_tokens'] == 15 for event in final)


@pytest.mark.asyncio
async def test_usage_event_survives_hidden_planning_sink_and_missing_usage():
    settings = Settings(_env_file=None, model_base_url='http://gateway.test/v1', model_api_key='private', model_name='default')
    events = []
    responses = [httpx.Response(200, json={'choices': [{'message': {'content': 'OK'}}], 'usage': {'prompt_tokens': 2, 'completion_tokens': 1}}),
                 httpx.Response(429, json={'error': {'code': 'quota'}})]
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda request: responses.pop(0))) as client:
        model = ChatModel(settings, client)
        token = usage_sink.set(events.append)
        try:
            # Internal planning can mute text output without muting accounting.
            assert await model.generate([{'role': 'user', 'content': 'hi'}]) == 'OK'
            with pytest.raises(ModelUnavailable):
                await model.generate([{'role': 'user', 'content': 'hi'}])
        finally:
            usage_sink.reset(token)
    assert events[1]['total_tokens'] == 3
    assert events[1]['reported'] is True
    assert events[-1]['total_tokens'] is None
    assert events[-1]['reported'] is False
    assert events[0]['model_call_id'] == events[1]['model_call_id']


def test_model_choice_survives_browser_resume_and_context_resets():
    class ChosenModel(EditorModel):
        async def generate_tools(self, messages, tools):
            assert selected_model.get() == 'chosen'
            return await super().generate_tools(messages, tools)

        async def generate(self, messages):
            assert selected_model.get() == 'chosen'
            return await super().generate(messages)

    with TestClient(create_app(Settings(_env_file=None), ChosenModel())) as client:
        pending = client.post('/api/agent/edit', json={**copy.deepcopy(PAYLOAD), 'model_name': 'chosen'}).json()
        response = client.post('/api/agent/edit/' + pending['session_id'] + '/resume', json={'results': [
            {'tool_call_id': 'write-1', 'ok': True, 'message': 'OK', 'changed_ids': ['title-1']}]})
        assert response.status_code == 200, response.text
        assert response.json()['status'] == 'completed'
        assert client.post('/api/agent/edit', json={**PAYLOAD, 'model_name': 'invalid model'}).status_code == 422
    assert selected_model.get() is None
