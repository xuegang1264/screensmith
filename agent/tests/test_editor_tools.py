import json

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


PAYLOAD = {
    'messages': [{'role': 'user', 'content': '将选中的标题改为蓝色'}], 'context_token': 'snapshot-1',
    'canvas_context': {'pageId': 'page-1', 'selectedElementIds': ['title-1'], 'elements': [
        {'instanceId': 'title-1', 'componentType': 'text', 'layout': {'x': 1, 'y': 1, 'w': 20, 'h': 10}}
    ]},
    'capabilities': [{'type': 'text', 'style_schema': {'type': 'object', 'properties': {'color': {'type': 'string'}}, 'additionalProperties': False}, 'settings_schema': {}}],
}


def tool(name, arguments, call_id):
    return {'text': '', 'tool_calls': [{'id': call_id, 'name': name, 'arguments': arguments}]}


class EditorModel:
    def __init__(self):
        self.calls = 0

    async def generate_tools(self, messages, tools):
        self.calls += 1
        names = {t['function']['name'] for t in tools}
        assert 'update_component_style' in names
        if self.calls == 1:
            return tool('get_canvas_context', {}, 'read-1')
        if self.calls == 2:
            assert any(m['role'] == 'tool' and 'title-1' in m['content'] for m in messages)
            return tool('get_component_capabilities', {}, 'read-2')
        return tool('update_component_style', {'targets': [{'id': 'title-1', 'patch': {'color': '#1677ff'}}]}, 'write-1')

    async def generate(self, messages):
        result = [json.loads(m['content']) for m in messages if m['role'] == 'tool'][-1]
        return '已修改标题颜色。' if result['ok'] else '未修改：' + result['message']


def test_catalog_classification_reaches_model_and_capability_reads_before_template_creation():
    from copy import deepcopy
    payload = deepcopy(PAYLOAD)
    payload['capabilities'].extend([
        {'type': 'metric-card', 'category': 'template', 'creation_mode': 'composition',
         'description': '指标卡组合模板', 'settings_schema': {}, 'style_schema': {}},
        {'type': 'tabs', 'category': 'functional', 'creation_mode': 'interactive-container',
         'description': '标签页功能容器', 'settings_schema': {}, 'style_schema': {}},
    ])

    class CatalogModel:
        calls = 0

        async def generate_tools(self, messages, tools):
            self.calls += 1
            system = messages[0]['content']
            catalog = json.loads(system.split('真实组件目录：', 1)[1].split('\n', 1)[0])
            metric = next(cap for cap in catalog if cap['type'] == 'metric-card')
            assert metric['category'] == 'template'
            assert metric['creation_mode'] == 'composition'
            tabs = next(cap for cap in catalog if cap['type'] == 'tabs')
            assert tabs['creation_mode'] == 'interactive-container'
            assert '不能假定新画布存在同类型的封闭组件实例' in system
            assert '未授权时不自动转换旧实例' in system
            if self.calls == 1:
                return tool('get_component_capabilities', {'component_types': ['metric-card', 'tabs']}, 'catalog')
            entries = json.loads(messages[-1]['content'])['data']
            assert {entry['type']: entry['creation_mode'] for entry in entries} == {
                'metric-card': 'composition', 'tabs': 'interactive-container'}
            return tool('add_component', {'targets': [{'id': 'new-metric', 'patch': {
                'componentType': 'metric-card', 'layout': {'x': 10, 'y': 20, 'w': 15, 'h': 10}}}]}, 'create')

    with TestClient(create_app(Settings(_env_file=None), CatalogModel())) as client:
        response = client.post('/api/agent/edit', json=payload)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result['status'] == 'awaiting_tools'
        assert result['tool_calls'][0]['name'] == 'add_component'
        assert result['tool_calls'][0]['validation_errors'] == []


def test_group_only_capability_cannot_be_used_as_a_new_component():
    import pytest
    from app.editor_tools import EditRequest, validate_write
    request = EditRequest.model_validate({**PAYLOAD, 'capabilities': [{
        'type': 'existing-group', 'category': 'template', 'creation_mode': 'group', 'settings_schema': {}, 'style_schema': {}}]})
    with pytest.raises(ValueError, match='新增组件类型不存在'):
        validate_write({'name': 'add_component', 'arguments': {'targets': [{'id': 'new-group', 'patch': {
            'componentType': 'existing-group', 'layout': {'x': 0, 'y': 0, 'w': 10, 'h': 10}}}]}}, request)


def test_read_interrupt_resume_and_prevent_replay():
    with TestClient(create_app(Settings(_env_file=None), EditorModel())) as client:
        response = client.post('/api/agent/edit', json=PAYLOAD)
        assert response.status_code == 200, response.text
        pending = response.json()
        assert pending['status'] == 'awaiting_tools'
        assert pending['context_token'] == 'snapshot-1'
        assert pending['tool_calls'][0]['arguments']['targets'][0]['id'] == 'title-1'
        path = '/api/agent/edit/' + pending['session_id'] + '/resume'
        assert client.post(path, json={'results': [{'tool_call_id': 'wrong', 'ok': True, 'message': ''}]}).status_code == 422
        result = client.post(path, json={'results': [{'tool_call_id': 'write-1', 'ok': True, 'message': '修改成功', 'changed_ids': ['title-1']}]})
        assert result.status_code == 200, result.text
        assert result.json()['status'] == 'completed'
        assert result.json()['reply'] == '已修改标题颜色。'
        assert client.post(path, json={'results': [{'tool_call_id': 'write-1', 'ok': True, 'message': ''}]}).status_code == 404


def test_execution_failure_is_reported_and_no_false_success():
    with TestClient(create_app(Settings(_env_file=None), EditorModel())) as client:
        pending = client.post('/api/agent/edit', json=PAYLOAD).json()
        result = client.post('/api/agent/edit/' + pending['session_id'] + '/resume', json={'results': [
            {'tool_call_id': 'write-1', 'ok': False, 'message': '页面已变化'}
        ]})
        assert result.json()['reply'] == '未修改：页面已变化'


def test_invalid_target_is_reported_and_skipped_without_retargeting():
    class RepairModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('update_component_style', {'targets': [{'id': 'unknown', 'patch': {'color': '#fff'}}]}, 'bad')
            assert any(m['role'] == 'tool' and not json.loads(m['content'])['ok'] for m in messages)
            return {'text': '目标不明确，请选择一个组件。', 'tool_calls': []}
    with TestClient(create_app(Settings(_env_file=None), RepairModel())) as client:
        result = client.post('/api/agent/edit', json=PAYLOAD)
        assert result.status_code == 200, result.text
        pending = result.json()
        error = pending['tool_calls'][0]['validation_errors'][0]
        assert error['target_id'] == 'unknown'
        assert error['retryable'] is False
        result = client.post('/api/agent/edit/' + pending['session_id'] + '/resume', json={
            'batch_id': pending['batch_id'], 'canvas_context': PAYLOAD['canvas_context'],
            'results': [{'tool_call_id': 'bad', 'ok': False, 'message': error['message'], 'items': [error]}],
        })
        assert result.json()['status'] == 'completed'
        assert result.json()['reply'].startswith('未修改：')


async def _native_tool_roundtrip(protocol):
    import httpx
    from app.model import ChatModel
    from app.editor_tools import TOOLS

    calls = 0
    async def handler(request):
        nonlocal calls
        calls += 1
        payload = json.loads(request.content)
        if protocol == 'chat-completions':
            assert payload['tools'][0]['function']['name'] == 'get_canvas_context'
            if calls == 1:
                return httpx.Response(200, json={'choices': [{'message': {'content': None, 'tool_calls': [
                    {'id': 'native-1', 'type': 'function', 'function': {'name': 'get_canvas_context', 'arguments': '{}'}}
                ]}}]})
            assert payload['messages'][-1]['role'] == 'tool'
            return httpx.Response(200, json={'choices': [{'message': {'content': '已读取'}}]})
        assert payload['stream'] is True
        assert payload['tools'][0]['name'] == 'get_canvas_context'
        assert payload['tools'][0]['strict'] is False
        if calls == 1:
            output = [{'type': 'function_call', 'call_id': 'native-1', 'name': 'get_canvas_context', 'arguments': '{}'}]
        else:
            assert payload['input'][-1] == {'type': 'function_call_output', 'call_id': 'native-1', 'output': '{"ok": true}'}
            assert any(item.get('type') == 'function_call' for item in payload['input'])
            output = [{'type': 'message', 'content': [{'type': 'output_text', 'text': '已读取'}]}]
        event = {'type': 'response.completed', 'response': {'status': 'completed', 'output': output}}
        return httpx.Response(200, content=('data: ' + json.dumps(event) + '\n\n').encode(), headers={'content-type': 'text/event-stream'})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        model = ChatModel(Settings(_env_file=None, model_base_url='http://test/v1', model_name='test', model_api_key='secret', model_protocol=protocol), client)
        messages = [{'role': 'system', 'content': '系统'}, {'role': 'user', 'content': '读取'}]
        first = await model.generate_tools(messages, TOOLS)
        assert first['tool_calls'] == [{'id': 'native-1', 'name': 'get_canvas_context', 'arguments': {}}]
        message = {'role': 'assistant', 'content': None, 'tool_calls': [{'id': 'native-1', 'type': 'function', 'function': {'name': 'get_canvas_context', 'arguments': '{}'}}]}
        if first.get('response_items'):
            message['_response_items'] = first['response_items']
        second = await model.generate_tools([*messages, message, {'role': 'tool', 'tool_call_id': 'native-1', 'content': '{"ok": true}'}], TOOLS)
        assert second['text'] == '已读取'
        assert second['tool_calls'] == []


import pytest


@pytest.mark.asyncio
@pytest.mark.parametrize('protocol', ['chat-completions', 'responses'])
async def test_native_tool_protocols(protocol):
    await _native_tool_roundtrip(protocol)


def test_capability_schemas_do_not_fetch_remote_references():
    payload = json.loads(json.dumps(PAYLOAD))
    payload['capabilities'][0]['style_schema'] = {'$ref': 'http://internal/schema'}
    with TestClient(create_app(Settings(_env_file=None), EditorModel())) as client:
        assert client.post('/api/agent/edit', json=payload).status_code == 422


def test_tool_loop_has_a_hard_limit():
    class LoopModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            return tool('get_canvas_context', {}, f'read-{self.calls}')
    model = LoopModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        result = client.post('/api/agent/edit', json=PAYLOAD)
        assert result.status_code == 502
        assert '轮次超限' in result.json()['detail']
        assert model.calls == 8
        assert not client.app.state.editor.sessions


def test_capability_read_can_filter_component_types_and_repair_invalid_arguments():
    payload = json.loads(json.dumps(PAYLOAD))
    payload['capabilities'].append({'type': 'select', 'style_schema': {}, 'settings_schema': {}})

    class FilterModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('get_component_capabilities', {'component_types': ['missing']}, 'bad-read')
            if self.calls == 2:
                assert json.loads(messages[-1]['content'])['ok'] is False
                return tool('get_component_capabilities', {'component_types': ['text']}, 'filtered-read')
            content = json.loads(messages[-1]['content'])
            assert content['ok'] is True
            assert [cap['type'] for cap in content['data']] == ['text']
            return {'text': '已读取当前文字组件的能力。', 'tool_calls': []}

    with TestClient(create_app(Settings(_env_file=None), FilterModel())) as client:
        result = client.post('/api/agent/edit', json=payload)
        assert result.status_code == 200
        assert result.json()['status'] == 'completed'


def test_element_style_schema_accepts_optional_defaults_and_rejects_out_of_range_values():
    payload = json.loads(json.dumps(PAYLOAD))
    payload['canvas_context']['elements'][0]['componentType'] = 'data-table'
    payload['capabilities'] = [{'type': 'data-table', 'style_schema': {
        'type': 'object', 'properties': {
            'epRowHeight': {'anyOf': [{'type': 'number', 'minimum': 16, 'maximum': 200}, {'type': 'string', 'enum': ['']}]},
            'epHeaderBackground': {'type': 'string'}, 'customCss': {'type': 'string', 'maxLength': 10000},
        }, 'additionalProperties': False,
    }, 'settings_schema': {}}]

    class StyleModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('update_component_style', {'targets': [{'id': 'title-1', 'patch': {'epRowHeight': 201}}]}, 'bad-height')
            assert json.loads([m for m in messages if m['role'] == 'tool'][-1]['content'])['ok'] is False
            return tool('update_component_style', {'targets': [{'id': 'title-1', 'patch': {
                'epRowHeight': '', 'epHeaderBackground': '#123456', 'customCss': '.el-table th { font-weight: 700; }',
            }}]}, 'style-write')

    with TestClient(create_app(Settings(_env_file=None), StyleModel())) as client:
        result = client.post('/api/agent/edit', json=payload)
        assert result.status_code == 200
        pending = result.json()
        assert pending['status'] == 'awaiting_tools'
        error = pending['tool_calls'][0]['validation_errors'][0]
        assert error['fields'] == ['epRowHeight']
        result = client.post('/api/agent/edit/' + pending['session_id'] + '/resume', json={
            'batch_id': pending['batch_id'], 'canvas_context': payload['canvas_context'],
            'results': [{'tool_call_id': 'bad-height', 'ok': False, 'message': error['message'], 'items': [error]}],
        })
        pending = result.json()
        assert pending['tool_calls'][0]['arguments']['targets'][0]['patch']['epRowHeight'] == ''
        result = client.post('/api/agent/edit/' + pending['session_id'] + '/resume', json={'results': [
            {'tool_call_id': 'style-write', 'ok': False, 'message': '浏览器 CSS 校验失败，未修改画布'},
        ], 'batch_id': pending['batch_id']})
        assert result.status_code == 200
        assert result.json()['reply'].startswith('未修改：')


def test_partial_repair_preserves_success_and_rejects_replay():
    payload = json.loads(json.dumps(PAYLOAD))
    payload['canvas_context']['elements'].append({**payload['canvas_context']['elements'][0], 'instanceId': 'title-2'})

    class PartialModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('update_component_style', {'targets': [
                    {'id': 'title-1', 'patch': {'color': '#112233'}},
                    {'id': 'title-2', 'patch': {'unknown': True}},
                ]}, 'partial')
            assert '只修复' in messages[-1]['content']
            return tool('update_component_style', {'targets': [
                {'id': 'title-1', 'patch': {'color': '#ffffff'}},
                {'id': 'title-2', 'patch': {'color': '#334455'}},
            ]}, 'repair')

    with TestClient(create_app(Settings(_env_file=None), PartialModel())) as client:
        pending = client.post('/api/agent/edit', json=payload).json()
        errors = pending['tool_calls'][0]['validation_errors']
        assert len(errors) == 1 and errors[0]['target_id'] == 'title-2'
        path = '/api/agent/edit/' + pending['session_id'] + '/resume'
        success = {'target_index': 0, 'target_id': 'title-1', 'fields': ['color'], 'ok': True,
                   'changed': True, 'retryable': False, 'code': 'completed', 'message': '成功'}
        body = {'batch_id': pending['batch_id'], 'canvas_context': payload['canvas_context'], 'results': [
            {'tool_call_id': 'partial', 'ok': False, 'message': '部分成功', 'changed_ids': [], 'items': [success, errors[0]]},
        ]}
        assert client.post(path, json=body).status_code == 422
        body['results'][0]['changed_ids'] = ['title-1']
        repaired = client.post(path, json=body)
        assert repaired.status_code == 200, repaired.text
        repaired = repaired.json()
        assert repaired['batch_id'] != pending['batch_id']
        rejected = repaired['tool_calls'][0]['validation_errors']
        assert len(rejected) == 1 and rejected[0]['target_id'] == 'title-1'
        assert rejected[0]['retryable'] is False
        assert client.post(path, json=body).status_code in (409, 422)


def test_repair_limit_stops_after_two_retries():
    class InvalidModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            return tool('update_component_style', {'targets': [{'id': 'title-1', 'patch': {'unknown': True}}]}, f'bad-{self.calls}')

    model = InvalidModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=PAYLOAD).json()
        for attempt in range(3):
            assert pending['status'] == 'awaiting_tools'
            error = pending['tool_calls'][0]['validation_errors'][0]
            response = client.post('/api/agent/edit/' + pending['session_id'] + '/resume', json={
                'batch_id': pending['batch_id'], 'canvas_context': PAYLOAD['canvas_context'],
                'results': [{'tool_call_id': f'bad-{attempt + 1}', 'ok': False, 'message': error['message'], 'items': [error]}],
            })
            assert response.status_code == 200, response.text
            pending = response.json()
        assert pending['status'] == 'completed'
        assert model.calls == 3


def test_composition_tools_are_registered_validate_group_ids_and_pause_for_browser():
    import copy
    from app.editor_tools import TOOLS
    payload = copy.deepcopy(PAYLOAD)
    payload['canvas_context']['groups'] = [{
        'id': 'progress-group', 'composition': {'version': 1, 'type': 'progress-gauge',
        'settings': {'value': 25, 'total': 100}, 'layout': {'mode': 'auto'}},
        'members': [{'elementId': 'title-1', 'part': 'title'}],
    }]
    payload['capabilities'].append({
        'type': 'composition:progress-gauge',
        'settings_schema': {'type': 'object', 'properties': {'value': {'type': 'number', 'minimum': 0}, 'total': {'type': 'number', 'exclusiveMinimum': 0}}, 'additionalProperties': False},
        'style_schema': {'type': 'object', 'properties': {'mode': {'type': 'string', 'enum': ['auto', 'free']}}, 'additionalProperties': False},
    })
    names = {entry['function']['name'] for entry in TOOLS}
    assert {'update_composition_settings', 'update_composition_layout'} <= names

    class CompositionModel(EditorModel):
        async def generate_tools(self, messages, tools):
            return {'text': '', 'tool_calls': [
                {'id': 'data', 'name': 'update_composition_settings', 'arguments': {'targets': [
                    {'id': 'progress-group', 'patch': {'value': 80}},
                    {'id': 'progress-group', 'patch': {'total': 0}},
                    {'id': 'missing-group', 'patch': {'value': 10}},
                ]}},
                {'id': 'layout', 'name': 'update_composition_layout', 'arguments': {'targets': [
                    {'id': 'progress-group', 'patch': {'mode': 'free'}},
                ]}},
            ]}
    with TestClient(create_app(Settings(_env_file=None), CompositionModel())) as client:
        response = client.post('/api/agent/edit', json=payload)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result['status'] == 'awaiting_tools'
        assert len(result['tool_calls']) == 2
        assert [item['target_index'] for item in result['tool_calls'][0]['validation_errors']] == [1, 2]
        assert result['tool_calls'][1]['validation_errors'] == []


def test_ranking_native_progress_binding_is_checked_before_browser_execution():
    """同批有效样式不受绑定数据错误影响，独立进度条仍可改值。"""
    import copy
    payload = copy.deepcopy(PAYLOAD)
    payload['canvas_context']['elements'] = [
        {'instanceId': name, 'componentType': 'progress-gauge', 'layout': {'x': 0, 'y': 0, 'w': 10, 'h': 10}}
        for name in ['ranking-bar', 'standalone-bar']
    ]
    payload['canvas_context']['groups'] = [{
        'id': 'ranking', 'composition': {'type': 'ranking-list', 'version': 2},
        'members': [{'elementId': 'ranking-bar', 'part': 'row:a:progress'}],
    }]
    payload['capabilities'] = [{
        'type': 'progress-gauge',
        'settings_schema': {'type': 'object', 'properties': {key: {'type': 'number'} for key in ['value', 'total']}, 'additionalProperties': False},
        'style_schema': {'type': 'object', 'properties': {'progressColor': {'type': 'string'}}, 'additionalProperties': False},
    }]

    class RankingModel(EditorModel):
        async def generate_tools(self, messages, tools):
            system = messages[0]['content']
            assert '布局占位矩形只能修改基础样式' in system
            assert 'composition.version=2' in system
            return {'text': '', 'tool_calls': [
                {'id': 'data', 'name': 'update_component_settings', 'arguments': {'targets': [
                    {'id': 'ranking-bar', 'patch': {'value': 80}},
                    {'id': 'standalone-bar', 'patch': {'value': 80}},
                ]}},
                {'id': 'style', 'name': 'update_component_style', 'arguments': {'targets': [
                    {'id': 'ranking-bar', 'patch': {'progressColor': '#123456'}},
                ]}},
            ]}
    with TestClient(create_app(Settings(_env_file=None), RankingModel())) as client:
        response = client.post('/api/agent/edit', json=payload)
        assert response.status_code == 200, response.text
        calls = response.json()['tool_calls']
        assert [e['target_index'] for e in calls[0]['validation_errors']] == [0]
        assert 'update_composition_settings' in calls[0]['validation_errors'][0]['message']
        assert calls[1]['validation_errors'] == []


def test_simple_layout_labels_do_not_grant_advanced_component_capabilities():
    import copy
    payload = copy.deepcopy(PAYLOAD)
    payload['canvas_context']['elements'][0].update(componentType='rectangle', name='运行趋势内容')
    payload['capabilities'] = [{
        'type': 'rectangle', 'settings_schema': {},
        'style_schema': {'type': 'object', 'properties': {'fill': {'type': 'string'}}, 'additionalProperties': False},
    }]

    class SkeletonModel(EditorModel):
        async def generate_tools(self, messages, tools):
            return tool('update_component_style', {'targets': [
                {'id': 'title-1', 'patch': {'chartColor': '#123456'}},
                {'id': 'title-1', 'patch': {'fill': '#123456'}},
            ]}, 'skeleton')
    with TestClient(create_app(Settings(_env_file=None), SkeletonModel())) as client:
        response = client.post('/api/agent/edit', json=payload)
        assert response.status_code == 200, response.text
        assert [e['target_index'] for e in response.json()['tool_calls'][0]['validation_errors']] == [0]


def test_add_component_registers_validates_and_resumes_with_real_instance_ids():
    import copy
    patch = {'componentType': 'text', 'layout': {'x': 0, 'y': 90, 'w': 60, 'h': 10}, 'style': {'color': '#123456'}}

    class AddModel(EditorModel):
        async def generate_tools(self, messages, tools):
            assert 'add_component' in {entry['function']['name'] for entry in tools}
            if any(message['role'] == 'tool' for message in messages):
                result = [json.loads(m['content']) for m in messages if m['role'] == 'tool'][-1]
                assert result['items'][0]['created_ids'] == ['new-real-id']
                assert '本批执行成功' in messages[-1]['content']
                return {'text': '已新增底部通栏。', 'tool_calls': []}
            return tool('add_component', {'targets': [{'id': 'footer', 'patch': patch}]}, 'add')

        async def generate(self, messages):
            result = [json.loads(m['content']) for m in messages if m['role'] == 'tool'][-1]
            assert result['items'][0]['created_ids'] == ['new-real-id']
            return '已新增底部通栏。'

    with TestClient(create_app(Settings(_env_file=None), AddModel())) as client:
        pending = client.post('/api/agent/edit', json=PAYLOAD).json()
        assert pending['tool_calls'][0]['validation_errors'] == []
        context = copy.deepcopy(PAYLOAD['canvas_context'])
        context['elements'].append({'instanceId': 'new-real-id', 'componentType': 'text', 'layout': patch['layout']})
        result = {'tool_call_id': 'add', 'ok': True, 'message': '已新增', 'changed_ids': ['footer'], 'items': [{
            'target_index': 0, 'target_id': 'footer', 'fields': list(patch), 'ok': True, 'changed': True,
            'message': '已新增', 'created_ids': ['title-1'],
        }]}
        path = '/api/agent/edit/' + pending['session_id'] + '/resume'
        body = {'batch_id': pending['batch_id'], 'results': [result], 'canvas_context': context}
        assert client.post(path, json=body).status_code == 422
        result['items'][0]['created_ids'] = ['new-real-id']
        response = client.post(path, json=body)
        assert response.status_code == 200, response.text
        assert response.json()['reply'] == '已新增底部通栏。'
        assert client.post(path, json=body).status_code == 404


def test_add_component_partial_validation_and_failed_execution_without_fresh_context():
    class InvalidAddModel(EditorModel):
        async def generate_tools(self, messages, tools):
            return tool('add_component', {'targets': [
                {'id': 'good', 'patch': {'componentType': 'text', 'layout': {'x': 0, 'y': 90, 'w': 60, 'h': 10}}},
                {'id': 'bad-position', 'patch': {'componentType': 'text', 'layout': {'x': 0, 'y': 99, 'w': 60, 'h': 10}}},
                {'id': 'bad-type', 'patch': {'componentType': 'invented', 'layout': {'x': 0, 'y': 90, 'w': 60, 'h': 10}}},
                {'id': 'bad-style', 'patch': {'componentType': 'text', 'layout': {'x': 0, 'y': 90, 'w': 60, 'h': 10}, 'style': {'chartColor': '#123456'}}},
            ]}, 'add-invalid')

        async def generate(self, messages):
            return '画布已变化，未新增组件。'

    with TestClient(create_app(Settings(_env_file=None), InvalidAddModel())) as client:
        pending = client.post('/api/agent/edit', json=PAYLOAD).json()
        call = pending['tool_calls'][0]
        assert [item['target_index'] for item in call['validation_errors']] == [1, 2, 3]
        items = [{'target_index': i, 'target_id': target['id'], 'fields': list(target['patch']),
                  'message': '画布已变化', 'code': 'stale_context'} for i, target in enumerate(call['arguments']['targets'])]
        response = client.post('/api/agent/edit/' + pending['session_id'] + '/resume', json={
            'batch_id': pending['batch_id'], 'results': [{'tool_call_id': 'add-invalid', 'ok': False, 'message': '画布已变化', 'items': items}],
        })
        assert response.status_code == 200, response.text
        assert response.json()['status'] == 'completed'


def test_layout_queries_apply_resume_and_append_content_plan():
    from copy import deepcopy

    preset = {'id': 'six-panels', 'name': '六宫格', 'description': '六区',
              'regions': [{'name': '标题', 'role': 'header', 'x': 0, 'y': 0, 'w': 60, 'h': 10, 'details': []}]}
    skeleton = {'name': '骨架', 'targets': [{'tool_name': 'apply_layout_preset', 'target_id': 'six-panels'}]}
    fill = {'name': '标题填充', 'targets': [{'tool_name': 'update_component_settings', 'target_id': 'fresh-title'}]}

    class LayoutModel:
        def __init__(self):
            self.step = 0

        async def generate_tools(self, messages, tools):
            names = {t['function']['name'] for t in tools}
            assert {'list_layout_presets', 'get_layout_preset', 'apply_layout_preset'} <= names
            self.step += 1
            if self.step == 1:
                return tool('list_layout_presets', {}, 'layouts')
            if self.step == 2:
                result = json.loads(messages[-1]['content'])['data']
                assert result[0]['id'] == preset['id']
                assert 'details' not in result[0]['regions'][0]
                return tool('get_layout_preset', {'layout_id': 'six-panels'}, 'detail')
            if self.step == 3:
                assert json.loads(messages[-1]['content'])['data'] == preset
                return tool('plan_canvas', {'mode': 'draw', 'sections': [skeleton]}, 'plan')
            if self.step == 4:
                return tool('apply_layout_preset', {'targets': [{'id': 'six-panels', 'patch': {'mode': 'empty'}}]}, 'apply')
            if self.step == 5:
                return tool('get_canvas_context', {}, 'read-new')
            if self.step == 6:
                assert json.loads(messages[-1]['content'])['data']['elements'][0]['instanceId'] == 'fresh-title'
                return tool('plan_canvas', {'mode': 'draw', 'sections': [skeleton, fill]}, 'extend')
            if self.step == 7:
                return tool('update_component_settings', {'targets': [{'id': 'fresh-title', 'patch': {'text': '农业大屏'}}]}, 'fill')
            raise AssertionError('完成后不应重复应用布局或继续循环')

        async def generate(self, messages):
            raise AssertionError('本测试不需要模型生成总结')

    payload = deepcopy(PAYLOAD)
    payload['canvas_context']['elements'] = []
    payload['canvas_context']['selectedElementIds'] = []
    payload['layout_presets'] = [preset]
    payload['capabilities'][0]['settings_schema'] = {'type': 'object', 'properties': {'text': {'type': 'string'}}, 'additionalProperties': False}
    model = LayoutModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        response = client.post('/api/agent/edit', json=payload)
        assert response.status_code == 200, response.text
        pending = response.json()
        assert pending['tool_calls'][0]['name'] == 'apply_layout_preset'
        assert not pending['tool_calls'][0]['validation_errors']
        context = {**payload['canvas_context'], 'elements': [{'instanceId': 'fresh-title', 'componentType': 'text', 'layout': {'x': 0, 'y': 0, 'w': 60, 'h': 10}}]}
        result = {'tool_call_id': 'apply', 'tool_name': 'apply_layout_preset', 'ok': True, 'message': '已应用', 'changed_ids': ['six-panels'],
                  'items': [{'target_index': 0, 'target_id': 'six-panels', 'fields': ['mode'], 'ok': True, 'changed': True, 'message': '已应用', 'created_ids': ['fresh-title']}]}
        path = '/api/agent/edit/' + pending['session_id'] + '/resume'
        response = client.post(path, json={'batch_id': pending['batch_id'], 'results': [result], 'canvas_context': context})
        assert response.status_code == 200, response.text
        pending = response.json()
        assert pending['status'] == 'awaiting_tools', pending
        assert pending['tool_calls'][0]['name'] == 'update_component_settings'
        assert not pending['tool_calls'][0]['validation_errors']
        result = {'tool_call_id': 'fill', 'ok': True, 'message': '已填充', 'changed_ids': ['fresh-title'],
                  'items': [{'target_index': 0, 'target_id': 'fresh-title', 'fields': ['text'], 'ok': True, 'changed': True, 'message': '已填充'}]}
        response = client.post(path, json={'batch_id': pending['batch_id'], 'results': [result], 'canvas_context': context})
        assert response.status_code == 200, response.text
        assert response.json()['status'] == 'completed'
        assert '2 个区域目标均已执行通过' in response.json()['reply']
        assert model.step == 7


def test_layout_write_validation_rejects_unknown_preset_and_nonempty_page():
    import pytest
    from app.editor_tools import EditRequest, validate_write
    request = EditRequest.model_validate({**PAYLOAD, 'layout_presets': [{'id': 'six-panels'}]})
    for layout_id, mode, message in [('missing', 'replace', '不存在'), ('six-panels', 'empty', '已有内容')]:
        with pytest.raises(ValueError, match=message):
            validate_write({'name': 'apply_layout_preset', 'arguments': {'targets': [{'id': layout_id, 'patch': {'mode': mode}}]}}, request)
