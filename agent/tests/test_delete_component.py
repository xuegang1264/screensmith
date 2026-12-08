from copy import deepcopy
import json

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.editor_tools import DeleteArguments, EditRequest, validate_write
from app.main import create_app
from test_editor_tools import PAYLOAD, tool


def delete_payload():
    payload = deepcopy(PAYLOAD)
    payload['messages'] = [{'role': 'user', 'content': '删除选中的组件'}]
    context = payload['canvas_context']
    context['elements'] += [dict(context['elements'][0], instanceId='second'),
                            dict(context['elements'][0], instanceId='outside')]
    context['selectedElementIds'] = ['title-1', 'second']
    context['groups'] = [
        {'id': 'parent', 'members': [{'elementId': 'title-1'}]},
        {'id': 'child', 'parentId': 'parent', 'members': [{'elementId': 'second'}]},
    ]
    return payload


def delete_call(target='parent'):
    return {'name': 'delete_component', 'arguments': {'targets': [{'id': target}]}}


class DeleteModel:
    async def generate_tools(self, messages, tools):
        if any(message['role'] == 'tool' for message in messages):
            result = json.loads([message for message in messages if message['role'] == 'tool'][-1]['content'])
            assert result['items'][0]['deleted_ids'] == ['title-1', 'second']
            return {'text': '已删除选中组合。', 'tool_calls': []}
        schema = next(item['function']['parameters'] for item in tools if item['function']['name'] == 'delete_component')
        assert schema['$defs']['DeleteTarget']['required'] == ['id']
        assert '不能用透明度、隐藏或清空文字代替删除' in messages[0]['content']
        return tool('delete_component', delete_call()['arguments'], 'delete-1')

    async def generate(self, messages):
        result = json.loads([message for message in messages if message['role'] == 'tool'][-1]['content'])
        assert result['items'][0]['deleted_ids'] == ['title-1', 'second']
        return '已删除选中组合。'


def deletion_receipt(pending, payload):
    context = deepcopy(payload['canvas_context'])
    context['elements'] = [element for element in context['elements'] if element['instanceId'] == 'outside']
    context['groups'] = []
    context['selectedElementIds'] = []
    return {'batch_id': pending['batch_id'], 'canvas_context': context, 'results': [{
        'tool_call_id': 'delete-1', 'tool_name': 'delete_component', 'ok': True, 'message': '已删除',
        'changed_ids': ['parent'], 'items': [{
            'target_index': 0, 'target_id': 'parent', 'fields': [], 'ok': True, 'changed': True,
            'deleted_ids': ['title-1', 'second'], 'code': 'completed', 'message': '已删除',
        }],
    }]}


def test_delete_tool_accepts_id_without_patch_and_validates_nested_group():
    payload = delete_payload()
    request = EditRequest.model_validate(payload)
    validate_write(delete_call(), request)
    assert DeleteArguments.model_validate(delete_call()['arguments']).targets[0].patch == {}
    with pytest.raises(ValueError):
        DeleteArguments.model_validate({'targets': [{'id': 'parent', 'patch': {'opacity': 0}}]})
    with pytest.raises(ValueError, match='初始选区'):
        validate_write(delete_call('outside'), request)
    with pytest.raises(ValueError, match='不存在'):
        validate_write(delete_call('missing'), request)
    payload['canvas_context']['elements'][1]['layout'] = {'draggable': False}
    with pytest.raises(ValueError, match='锁定'):
        validate_write(delete_call(), EditRequest.model_validate(payload))


def test_delete_roundtrip_checks_removed_members_and_accepts_selection_shrink():
    payload = delete_payload()
    with TestClient(create_app(Settings(_env_file=None), DeleteModel())) as client:
        response = client.post('/api/agent/edit', json=payload)
        assert response.status_code == 200, response.text
        pending = response.json()
        assert pending['tool_calls'][0]['validation_errors'] == []
        receipt = deletion_receipt(pending, payload)
        result = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=receipt)
        assert result.status_code == 200, result.text
        assert result.json()['status'] == 'completed'
        assert result.json()['reply'] == '已删除选中组合。'
        assert client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=receipt).status_code == 404


@pytest.mark.parametrize('damage', ['no_snapshot', 'not_removed', 'extra_removed', 'wrong_ids', 'wrong_selection', 'wrong_project', 'no_items'])
def test_delete_rejects_inconsistent_browser_receipts(damage):
    payload = delete_payload()
    with TestClient(create_app(Settings(_env_file=None), DeleteModel())) as client:
        pending = client.post('/api/agent/edit', json=payload).json()
        receipt = deletion_receipt(pending, payload)
        if damage == 'no_snapshot':
            del receipt['canvas_context']
        elif damage == 'not_removed':
            receipt['canvas_context']['elements'] = payload['canvas_context']['elements']
        elif damage == 'extra_removed':
            receipt['canvas_context']['elements'] = []
        elif damage == 'wrong_ids':
            receipt['results'][0]['items'][0]['deleted_ids'] = ['outside']
        elif damage == 'wrong_selection':
            receipt['canvas_context']['selectedElementIds'] = ['outside']
        elif damage == 'wrong_project':
            receipt['canvas_context']['projectId'] = 'another-project'
        elif damage == 'no_items':
            receipt['results'][0]['items'] = []
        result = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=receipt)
        assert result.status_code in (409, 422), result.text
        # Rejected receipts never consume the valid pending batch.
        valid = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=deletion_receipt(pending, payload))
        assert valid.status_code == 200, valid.text


def test_deletion_scope_does_not_expand_after_selected_elements_are_removed():
    payload = delete_payload()
    request = EditRequest.model_validate(payload)
    request.canvas_context['selectedElementIds'] = []
    with pytest.raises(ValueError, match='初始选区'):
        validate_write(delete_call('outside'), request, ['title-1', 'second'])
    # Without an initial selection, an explicitly targeted ordinary element can be deleted.
    validate_write(delete_call('outside'), request, [])


def test_multibatch_graph_keeps_initial_deletion_scope_after_selection_becomes_empty():
    class PlannedDeleteModel(DeleteModel):
        calls = 0

        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('plan_canvas', {'mode': 'draw', 'sections': [{'name': '删除目标', 'targets': [
                    {'tool_name': 'delete_component', 'target_id': target} for target in ['parent', 'outside']
                ]}]}, 'plan-delete')
            return tool('delete_component', delete_call('parent' if self.calls == 2 else 'outside')['arguments'],
                        'delete-1' if self.calls == 2 else 'delete-2')

    payload = delete_payload()
    with TestClient(create_app(Settings(_env_file=None), PlannedDeleteModel())) as client:
        response = client.post('/api/agent/edit', json=payload)
        assert response.status_code == 200, response.text
        pending = response.json()
        result = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json=deletion_receipt(pending, payload))
        assert result.status_code == 200, result.text
        next_call = result.json()['tool_calls'][0]
        assert next_call['arguments']['targets'][0]['id'] == 'outside'
        assert '初始选区' in next_call['validation_errors'][0]['message']
        assert next_call['validation_errors'][0]['retryable'] is False


def test_delete_preflight_rejects_outside_selection_and_page_background():
    payload = delete_payload()
    payload['canvas_context']['selectedElementIds'] = []
    payload['canvas_context']['elements'][0]['semanticRole'] = 'page-background'
    with pytest.raises(ValueError, match='页面背景'):
        validate_write(delete_call('title-1'), EditRequest.model_validate(payload))
