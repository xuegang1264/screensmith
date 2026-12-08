from uuid import uuid4

import httpx
import json
import pytest
from fastapi.testclient import TestClient

from app.asset_tools import AssetTools
from app.editor_tools import EditorService
from app.config import Settings
from app.main import create_app
from test_editor_tools import PAYLOAD, tool


@pytest.mark.parametrize('scenario', ['reference', 'copy', 'no_match'])
def test_discover_private_template_then_choose_action(scenario):
    template_id = uuid4().hex
    title = '本轮新建的园区能耗模板'
    preset = {'id': 'grid', 'name': '分区布局', 'regions': []}

    class Model:
        async def generate_tools(self, messages, definitions):
            last = messages[-1]
            if last['role'] != 'tool':
                return tool('search_templates', {'query': '园区'}, 'search')
            data = json.loads(last['content'])['data']
            if last['tool_call_id'] == 'search':
                if not data['templates']:
                    return tool('list_layout_presets', {}, 'layouts')
                return tool('get_template', {'id': data['templates'][0]['id']}, 'detail')
            if last['tool_call_id'] == 'layouts':
                return tool('apply_layout_preset', {'targets': [{'id': data[0]['id'], 'patch': {'mode': 'empty'}}]}, 'fallback')
            assert data['name'] == title
            if scenario == 'copy':
                return tool('apply_template', {'targets': [{'id': data['id'], 'patch': {}}]}, 'copy')
            return {'text': '已查看模板配色，未套用。', 'tool_calls': []}

    payload = {**PAYLOAD, 'messages': [{'role': 'user', 'content': {'copy': '基于园区模板做一版', 'reference': '仅参考园区模板的配色，先说明设计', 'no_match': '生成园区能耗大屏'}[scenario]}],
               'canvas_context': {'pageId': 'page', 'elements': [], 'selectedElementIds': []}, 'layout_presets': [preset]}
    with TestClient(create_app(Settings(_env_file=None), Model())) as client:
        pending = client.post('/api/agent/edit', json=payload).json()
        path = f"/api/agent/edit/{pending['session_id']}/resume"

        def resume_read(pending, resource):
            call = pending['tool_calls'][0]
            response = client.post(path, json={'batch_id': pending['batch_id'], 'results': [{'tool_call_id': call['id'], 'ok': True, 'message': '只读', 'resource': resource}]})
            assert response.status_code == 200, response.text
            return response.json()

        assert pending['tool_calls'][0]['name'] == 'search_templates'
        pending = resume_read(pending, {'templates': [] if scenario == 'no_match' else [{'id': template_id, 'name': title}]})
        if scenario == 'no_match':
            assert pending['tool_calls'][0]['name'] == 'apply_layout_preset'
            return
        assert pending['tool_calls'][0]['arguments']['id'] == template_id
        result = resume_read(pending, {'id': template_id, 'name': title, 'elements': []})
        if scenario == 'copy':
            assert result['tool_calls'][0]['name'] == 'apply_template'
            assert not result['tool_calls'][0]['validation_errors']
        else:
            assert result['status'] == 'completed'
            assert '已读取但未套用的模板：' + title in result['reply']


@pytest.mark.asyncio
async def test_catalog_discovers_new_pack_then_searches_by_returned_code():
    code = uuid4().hex
    def handler(request):
        if request.url.path == '/api/collections/catalog':
            return httpx.Response(200, json={'options': [{'kind': 'collection', 'code': code, 'name': '浅色园区'}]})
        assert request.url.path == '/api/collections/search' and request.url.params['collection_slug'] == code
        return httpx.Response(200, json={'assets': []})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        tools = AssetTools(client, 'http://go.test')
        catalog = await tools.execute('list_image_catalog', {'query': '浅色'})
        assert catalog['total'] == 1
        assert await tools.execute('search_image_assets', {'collection_slug': catalog['options'][0]['code']}) == {'assets': []}


def test_copy_then_fill_from_discovered_pack_reports_only_used_images():
    template_id, pack_id, element_id = [uuid4().hex for _ in range(3)]
    image_url = f'https://assets.test/{pack_id}/background.png'
    skeleton = {'name': '园区模板副本', 'targets': [{'tool_name': 'apply_template', 'target_id': template_id}]}
    fill = {'name': '浅色主背景', 'targets': [{'tool_name': 'update_component_style', 'target_id': element_id}]}

    class Model:
        step = 0

        async def generate_tools(self, messages, definitions):
            self.step += 1
            if self.step == 1:
                return tool('search_templates', {'query': '园区'}, 'search')
            if self.step == 2:
                found = json.loads(messages[-1]['content'])['data']['templates'][0]
                return tool('get_template', {'id': found['id']}, 'detail')
            if self.step == 3:
                assert json.loads(messages[-1]['content'])['data']['id'] == template_id
                return tool('plan_canvas', {'mode': 'draw', 'sections': [skeleton]}, 'plan')
            if self.step == 4:
                return tool('apply_template', {'targets': [{'id': template_id, 'patch': {}}]}, 'copy')
            if self.step == 5:
                return tool('get_canvas_context', {}, 'canvas')
            if self.step == 6:
                assert json.loads(messages[-1]['content'])['data']['elements'][0]['instanceId'] == element_id
                return tool('list_image_catalog', {'query': '浅色'}, 'catalog')
            if self.step == 7:
                option = json.loads(messages[-1]['content'])['data']['options'][0]
                return tool('search_image_assets', {'collection_slug': option['code']}, 'images')
            if self.step == 8:
                assert json.loads(messages[-1]['content'])['data']['assets'][0]['url'] == image_url
                return tool('plan_canvas', {'mode': 'draw', 'sections': [skeleton, fill]}, 'extend')
            assert self.step == 9
            return tool('update_component_style', {'targets': [{'id': element_id, 'patch': {'backgroundImage': image_url}}]}, 'fill')

    def resources(request):
        if request.url.path.endswith('catalog'):
            return httpx.Response(200, json={'options': [{'kind': 'collection', 'code': pack_id, 'name': '当日上传浅色素材'}]})
        assert request.url.params['collection_slug'] == pack_id
        return httpx.Response(200, json={'assets': [{'id': 'first', 'name': '园区底图', 'url': image_url}, {'id': 'other', 'name': '未采用图标', 'url': 'https://assets.test/other.png'}]})

    model = Model()
    app = create_app(Settings(_env_file=None), model)
    context = {'pageId': 'empty', 'selectedElementIds': [], 'elements': []}
    payload = {**PAYLOAD, 'messages': [{'role': 'user', 'content': '基于园区模板做一个浅色大屏，使用最新上传的浅色背景'}], 'canvas_context': context,
               'capabilities': [{'type': 'text', 'settings_schema': {}, 'style_schema': {'type': 'object', 'properties': {'backgroundImage': {'type': 'string'}}}}]}
    with TestClient(app) as client:
        upstream = httpx.AsyncClient(transport=httpx.MockTransport(resources))
        app.state.editor = EditorService(model, AssetTools(upstream, 'http://go.test'))
        pending = client.post('/api/agent/edit', json=payload).json()
        path = f"/api/agent/edit/{pending['session_id']}/resume"
        for call_id in ['search', 'detail', 'copy', 'fill']:
            current = pending['tool_calls'][0]
            assert current['id'] == call_id and not current['validation_errors'], pending
            result = {'tool_call_id': call_id, 'ok': True, 'message': '成功'}
            packet = {'results': [result], 'batch_id': pending['batch_id']}
            if call_id in ('search', 'detail'):
                detail = {'id': template_id, 'name': '新建园区模板'}
                result['resource'] = {'templates': [detail]} if call_id == 'search' else detail
            else:
                target = current['arguments']['targets'][0]
                item = {'target_index': 0, 'target_id': target['id'], 'fields': list(target['patch']), 'ok': True, 'changed': True, 'message': '成功'}
                result.update(items=[item], changed_ids=[target['id']])
                if call_id == 'copy':
                    context['elements'] = [{'instanceId': element_id, 'componentType': 'text', 'children': [{'props': {'text': 'https://assets.test/other.png'}}]}]
                    item['created_ids'] = [element_id]
                else:
                    context['elements'][0]['children'][0]['props'].update(target['patch'])
                packet['canvas_context'] = context
            response = client.post(path, json=packet)
            assert response.status_code == 200, response.text
            pending = response.json()
        assert pending['task_status'] == 'applied'
        assert '已套用模板：新建园区模板' in pending['reply'] and '当前画布引用的检索图片：园区底图' in pending['reply']
        assert '未采用图标' not in pending['reply']
        client.portal.call(upstream.aclose)
