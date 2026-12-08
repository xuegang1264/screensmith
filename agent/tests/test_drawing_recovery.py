import copy
import json

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.editor_tools import build_editor_graph
from test_editor_tools import tool
from test_editor_tools import PAYLOAD
from test_vision import IMAGE
from test_page_drawing import PageModel, add, payload, receipt


def pinned(messages):
    return json.loads(next(message['content'].split('执行状态（数据）：', 1)[1]
                           for message in messages if isinstance(message.get('content'), str)
                           and message['content'].startswith('执行状态（数据）：')))


def test_large_capability_and_assets_survive_compaction_and_repeated_queries_use_cache():
    value = payload()
    large = '大字段说明不可丢弃' * 9000
    value['capabilities'][0]['style_schema']['properties']['color']['description'] = large
    value['messages'] = [{'role': 'user', 'content': '上一轮问题'}, {'role': 'assistant', 'content': '上一轮回答'}, *value['messages']]

    class Assets:
        calls = 0

        async def execute(self, name, arguments):
            self.calls += 1
            return {'assets': [{'id': 'background', 'collection_slug': 'mushroom-blue', 'url': 'https://assets.test/blue.png'}]}

    def check(messages):
        current = pinned(messages)
        assert current['capabilities_by_type']['text']['style_schema']['properties']['color']['description'] == large
        assert current['assets'][0]['url'] == 'https://assets.test/blue.png'
        assert current['visual_analysis']
        assert current['plan']['sections'][0]['name'] == 'title'
        assert messages[1]['content'] == '上一轮问题'
        assert isinstance(messages[len(value['messages'])]['content'], list)
        return tool('list_image_assets', {'collection_slug': 'mushroom-blue'}, 'repeat-assets')

    first = {'text': '', 'tool_calls': [
        {'id': 'caps', 'name': 'get_component_capabilities', 'arguments': {'component_types': ['text']}},
        {'id': 'assets', 'name': 'list_image_assets', 'arguments': {'collection_slug': 'mushroom-blue'}},
    ]}
    model = PageModel(['title'], [first, check, add('title')])
    app = create_app(Settings(_env_file=None), model)
    assets = Assets()
    with TestClient(app) as client:
        app.state.editor.graph = build_editor_graph(model, app.state.editor.saver, assets)
        pending = client.post('/api/agent/edit', json=value)
        assert pending.status_code == 200, pending.text
        assert pending.json()['status'] == 'awaiting_tools'
        assert assets.calls == 1


@pytest.mark.parametrize('regions', [['环境指标', '环境调控'], []])
def test_skeleton_receipt_cannot_complete_full_image_task_without_content_plan(regions):
    class SkeletonModel(PageModel):
        async def generate(self, messages):
            if isinstance(messages[-1]['content'], list):
                return '页眉、六个环境指标、中间三栏、下方两栏。'
            return json.dumps({'mode': 'draw', 'stage': 'skeleton', 'content_regions': regions,
                              'sections': [{'name': '骨架', 'targets': [{'tool_name': 'apply_layout_preset', 'target_id': 'six-panels'}]}]})

    value = payload()
    value['canvas_context']['elements'] = []
    value['canvas_context']['selectedElementIds'] = []
    value['layout_presets'] = [{'id': 'six-panels', 'name': '六宫格'}]
    steps = [tool('apply_layout_preset', {'targets': [{'id': 'six-panels', 'patch': {'mode': 'empty'}}]}, 'layout')]
    steps += [{'text': '已完成', 'tool_calls': []}] * 3
    with TestClient(create_app(Settings(_env_file=None), SkeletonModel([], steps))) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        result = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={
            'batch_id': pending['batch_id'], 'canvas_context': {**value['canvas_context'], 'elements': [{'instanceId': 'frame', 'componentType': 'rectangle'}]},
            'results': [{'tool_call_id': 'layout', 'ok': True, 'message': '骨架已应用', 'changed_ids': ['six-panels'], 'items': [{
                'target_index': 0, 'target_id': 'six-panels', 'fields': ['mode'], 'ok': True, 'changed': True,
                'created_ids': ['frame'], 'message': '骨架已应用'}]}]})
        assert result.status_code == 200, result.text
        data = result.json()
        assert data['task_status'] == 'partial'
        assert '内容填充与样式阶段' in data['reply']
        if regions:
            assert '环境指标' in data['reply'] and '环境调控' in data['reply']
        else:
            assert '参考图内容区域清单' in data['reply']
        assert '均已执行通过' not in data['reply']


def test_continue_restores_image_analysis_plan_and_receipts_without_redrawing_completed_targets():
    steps = [add('title'), *[{'text': '尚未完成', 'tool_calls': []}] * 3, add('panel')]
    model = PageModel(['title', 'panel'], steps)
    value = payload()
    owner = {'X-Conversation-ID': 'drawing-owner'}
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value, headers=owner).json()
        # Receipt helper does not send ownership headers, but the saved session retains its owner.
        partial = receipt(client, pending, value['canvas_context'])
        assert partial['task_status'] == 'partial'
        followup = copy.deepcopy(value)
        followup.update(images=[], task_id=partial['task_id'], continue_task=True,
                        context_token='next-snapshot', messages=[{'role': 'user', 'content': '请你继续'}])
        response = client.post('/api/agent/edit', json=followup, headers=owner)
        assert response.status_code == 200, response.text
        next_batch = response.json()
        assert next_batch['tool_calls'][0]['arguments']['targets'][0]['id'] == 'panel'
        memory = client.app.state.editor.tasks[next_batch['task_id']]
        assert len(memory['images']) == 1
        assert memory['state']['visual_analysis']
        assert memory['state']['outcomes'][0]['target_id'] == 'title'
        done = receipt(client, next_batch, followup['canvas_context'])
        assert done['task_status'] == 'applied'
        assert len(followup['canvas_context']['elements']) == 3


@pytest.mark.parametrize('change', ['page', 'project', 'document', 'owner', 'expired', 'clear'])
def test_reference_task_rejects_stale_or_unowned_continuation(change):
    model = PageModel(['title'], [{'text': '未执行', 'tool_calls': []}] * 3)
    value = payload()
    owner = {'X-Conversation-ID': 'reference-owner'}
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        first = client.post('/api/agent/edit', json=value, headers=owner).json()
        followup = copy.deepcopy(value)
        followup.update(images=[], task_id=first['task_id'], continue_task=True)
        headers = owner
        if change == 'page': followup['canvas_context']['pageId'] = 'other-page'
        elif change == 'project': followup['canvas_context']['projectId'] = 'other-project'
        elif change == 'document': followup['canvas_context']['elements'] = []
        elif change == 'owner': headers = {'X-Conversation-ID': 'other-owner'}
        elif change == 'expired': client.app.state.editor.tasks[first['task_id']]['created'] -= 1801
        elif change == 'clear': client.app.state.editor.discard_conversation('reference-owner')
        response = client.post('/api/agent/edit', json=followup, headers=headers)
        assert response.status_code in (404, 409), response.text
        assert model.calls == 3


def test_clarification_can_receive_actual_image_and_restart_drawing_from_current_canvas():
    class SupplementModel(PageModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('ask_user', {'question': '请补充参考截图'}, 'need-image')
            assert any(isinstance(message.get('content'), list) and any(part['type'] == 'image_url'
                       for part in message['content']) for message in messages)
            return add('title')

    model = SupplementModel(['title'], [])
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=PAYLOAD).json()
        assert pending['status'] == 'awaiting_user'
        result = client.post(f"/api/agent/edit/{pending['session_id']}/answer", json={
            'clarification_id': pending['clarification_id'], 'answer': '按补充的参考图还原',
            'canvas_context': PAYLOAD['canvas_context'], 'images': [IMAGE],
        })
        assert result.status_code == 200, result.text
        assert result.json()['status'] == 'awaiting_tools'
        assert result.json()['session_id'] != pending['session_id']
        assert pending['session_id'] not in client.app.state.editor.sessions
