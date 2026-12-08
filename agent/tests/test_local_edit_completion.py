from copy import deepcopy
import json

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from test_editor_tools import PAYLOAD, tool


def metric_payload():
    payload = deepcopy(PAYLOAD)
    payload['messages'] = [
        {'role': 'user', 'content': '之前修改过环形图'},
        {'role': 'assistant', 'content': '此前结果：图表已修改，新增五张卡片。'},
        {'role': 'user', 'content': '把这些指标中的数值、单位、指标名字用三个文本组件分开，并单独给出样式'},
    ]
    payload['canvas_context']['elements'][0]['children'] = [{'props': {'text': '育秧面积 200 亩'}}]
    payload['capabilities'][0]['settings_schema'] = {
        'type': 'object', 'properties': {'text': {'type': 'string'}}, 'additionalProperties': False,
    }
    return payload


def receipt(pending, context, created=None, deleted=None):
    results = []
    for call in pending['tool_calls']:
        items = [{
            'target_index': index, 'target_id': target['id'], 'fields': list(target.get('patch', {})),
            'ok': True, 'changed': True, 'code': 'completed', 'message': '成功',
            'created_ids': (created or {}).get(target['id'], []),
            'deleted_ids': (deleted or {}).get(target['id'], []),
        } for index, target in enumerate(call['arguments']['targets'])]
        results.append({'tool_call_id': call['id'], 'tool_name': call['name'], 'ok': True,
                        'message': '本批已执行', 'changed_ids': [item['target_id'] for item in items], 'items': items})
    return {'batch_id': pending['batch_id'], 'canvas_context': context, 'results': results}


def test_split_continues_after_addition_then_reuses_source_for_styled_name():
    class SplitModel:
        calls = 0

        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('add_component', {'targets': [
                    {'id': ref, 'patch': {'componentType': 'text', 'layout': {'x': x, 'y': 1, 'w': 4, 'h': 3},
                                         'settings': {'text': text}, 'style': {'color': color}}}
                    for ref, x, text, color in [('value', 1, '200', '#77F4FF'), ('unit', 5, '亩', '#BCF1F2')]
                ]}, 'add-texts')
            assert '本批执行成功' in messages[-1]['content']
            assert '只报告本轮' in messages[-1]['content']
            current = json.loads(messages[-1]['content'].split('需要时重新查询：', 1)[1])
            assert len(current['elements']) == 3
            assert {element['instanceId'] for element in current['elements']} == {'title-1', 'value-real', 'unit-real'}
            if self.calls == 2:
                assert current['elements'][0]['children'][0]['props']['text'] == '育秧面积 200 亩'
                return {'text': '', 'tool_calls': [
                    {'id': 'name-text', 'name': 'update_component_settings',
                     'arguments': {'targets': [{'id': 'title-1', 'patch': {'text': '育秧面积'}}]}},
                    {'id': 'name-style', 'name': 'update_component_style',
                     'arguments': {'targets': [{'id': 'title-1', 'patch': {'color': '#FFFFFF'}}]}},
                ]}
            assert current['elements'][0]['children'][0]['props']['text'] == '育秧面积'
            return {'text': '本轮已拆成数值、单位、名称三个文本并分别设置样式，已移除旧混合文本中的重复内容。', 'tool_calls': []}

        async def generate(self, messages):
            raise AssertionError('完成核对后的最终回复应直接使用，不再生成历史汇总')

    payload = metric_payload()
    model = SplitModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=payload).json()
        context = deepcopy(payload['canvas_context'])
        context['elements'] += [
            {'instanceId': real, 'componentType': 'text', 'layout': {'x': x, 'y': 1, 'w': 4, 'h': 3},
             'children': [{'props': {'text': text, 'color': color}}]}
            for real, x, text, color in [('value-real', 1, '200', '#77F4FF'), ('unit-real', 5, '亩', '#BCF1F2')]
        ]
        result = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=receipt(
            pending, context, {'value': ['value-real'], 'unit': ['unit-real']}))
        assert result.status_code == 200, result.text
        cleanup = result.json()
        assert cleanup['status'] == 'awaiting_tools'
        assert cleanup['batch_mode'] == 'initial'  # New work, not a failure repair.
        assert all(not call['validation_errors'] for call in cleanup['tool_calls'])
        context['elements'][0]['children'][0]['props'] = {'text': '育秧面积', 'color': '#FFFFFF'}
        final = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=receipt(cleanup, context))
        assert final.status_code == 200, final.text
        assert final.json()['status'] == 'completed'
        assert final.json()['reply'].startswith('本轮已拆成')
        assert '此前结果' not in final.json()['reply']
        assert model.calls == 3


def test_local_replacement_can_delete_source_after_new_texts_are_confirmed():
    class ReplaceModel:
        calls = 0

        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('add_component', {'targets': [{
                    'id': 'new-name', 'patch': {'componentType': 'text', 'layout': {'x': 1, 'y': 1, 'w': 10, 'h': 3},
                                               'settings': {'text': '育秧面积'}}
                }]}, 'add')
            if self.calls == 2:
                assert 'new-real' in messages[-1]['content']
                return tool('delete_component', {'targets': [{'id': 'title-1'}]}, 'delete')
            return {'text': '替代文本已创建，原组件已删除。', 'tool_calls': []}

        async def generate(self, messages):
            raise AssertionError('不应提前进入只总结的节点')

    payload = metric_payload()
    with TestClient(create_app(Settings(_env_file=None), ReplaceModel())) as client:
        pending = client.post('/api/agent/edit', json=payload).json()
        context = deepcopy(payload['canvas_context'])
        context['elements'].append({'instanceId': 'new-real', 'componentType': 'text'})
        response = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=receipt(
            pending, context, {'new-name': ['new-real']}))
        assert response.status_code == 200, response.text
        deleting = response.json()
        assert deleting['tool_calls'][0]['name'] == 'delete_component'
        assert deleting['tool_calls'][0]['validation_errors'] == []
        context['elements'] = [element for element in context['elements'] if element['instanceId'] != 'title-1']
        context['selectedElementIds'] = []
        response = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=receipt(
            deleting, context, deleted={'title-1': ['title-1']}))
        assert response.status_code == 200, response.text
        assert response.json()['status'] == 'completed'
        assert response.json()['reply'] == '替代文本已创建，原组件已删除。'


def test_failure_summary_excludes_prior_conversation_and_does_not_continue_stale_work():
    class StaleModel:
        calls = 0

        async def generate_tools(self, messages, tools):
            self.calls += 1
            return tool('update_component_settings', {'targets': [{'id': 'title-1', 'patch': {'text': '育秧面积'}}]}, 'edit')

        async def generate(self, messages):
            assert not any('此前结果' in str(message.get('content')) for message in messages)
            assert '只根据本轮' in messages[-1]['content']
            return '页面变化，本轮未应用修改。'

    model = StaleModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=metric_payload()).json()
        response = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={
            'batch_id': pending['batch_id'], 'results': [{'tool_call_id': 'edit', 'ok': False, 'message': '画布已变化',
                'items': [{'target_index': 0, 'target_id': 'title-1', 'fields': ['text'], 'ok': False,
                           'code': 'stale_context', 'retryable': False, 'message': '画布已变化'}]}]})
        assert response.status_code == 200, response.text
        assert response.json()['status'] == 'completed'
        assert model.calls == 1


def test_successful_local_batches_still_stop_at_round_limit_with_unverified_status():
    class EndlessModel:
        calls = 0

        async def generate_tools(self, messages, tools):
            self.calls += 1
            return tool('add_component', {'targets': [{
                'id': f'part-{self.calls}', 'patch': {'componentType': 'text', 'layout': {'x': 1, 'y': 1, 'w': 2, 'h': 2}}
            }]}, f'add-{self.calls}')

        async def generate(self, messages):
            assert '未完成完整性核验' in messages[-1]['content']
            return '已执行部分新增操作。'

    payload = metric_payload()
    model = EndlessModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=payload).json()
        context = deepcopy(payload['canvas_context'])
        for index in range(1, 9):
            context['elements'].append({'instanceId': f'real-{index}', 'componentType': 'text'})
            result = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=receipt(
                pending, context, {f'part-{index}': [f'real-{index}']}))
            assert result.status_code == 200, result.text
            pending = result.json()
            assert pending['status'] == ('completed' if index == 8 else 'awaiting_tools')
        assert model.calls == 8
        assert pending['reply'].startswith('已达到处理上限，本轮完整要求尚未核验')
