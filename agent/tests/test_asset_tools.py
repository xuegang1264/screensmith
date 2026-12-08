import json

import httpx
import pytest
from langgraph.checkpoint.memory import InMemorySaver

from app.asset_tools import AssetTools
from app.editor_tools import build_editor_graph, EditRequest
from test_editor_tools import PAYLOAD, tool


@pytest.mark.asyncio
async def test_asset_search_and_detail_use_fixed_service_and_real_urls():
    requests = []
    asset = {'id': 'image-1', 'collection_slug': 'mushroom-blue', 'name': '蓝色背景',
             'url': 'https://api.example.com/api/resources/collections/mushroom-blue/background.png',
             'width': 1920, 'height': 1080}
    def handler(request):
        requests.append(request)
        return httpx.Response(200, json={'assets': [asset]} if request.url.path.endswith('search') else {'asset': asset})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        tools = AssetTools(client, 'http://go.test:8080')
        assert (await tools.execute('search_image_assets', {'query': '蓝色', 'limit': 3}))['assets'] == [asset]
        assert (await tools.execute('get_image_asset', {'collection_slug': 'mushroom-blue', 'asset_id': 'image-1'}))['asset'] == asset
        assert requests[0].url.host == 'go.test'
        assert requests[0].url.params['limit'] == '3'
        with pytest.raises(ValueError):
            await tools.execute('search_image_assets', {'limit': 100})
        assert len(requests) == 2


@pytest.mark.asyncio
async def test_asset_service_failure_is_tool_error_without_raw_body():
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(503, text='private diagnostics'))) as client:
        with pytest.raises(ValueError, match='共享素材服务不可用') as error:
            await AssetTools(client, 'http://go.test').execute('search_image_assets', {})
        assert 'private diagnostics' not in str(error.value)


@pytest.mark.asyncio
async def test_graph_search_detail_then_background_write():
    image_url = 'https://api.example.com/api/resources/collections/mushroom-blue/background.png'
    class Model:
        count = 0
        async def generate_tools(self, messages, definitions):
            self.count += 1
            assert {'search_image_assets', 'get_image_asset'} <= {t['function']['name'] for t in definitions}
            if self.count == 1:
                return tool('search_image_assets', {'query': '蓝色背景'}, 'search')
            if self.count == 2:
                assert image_url in messages[-1]['content']
                return tool('get_image_asset', {'collection_slug': 'mushroom-blue', 'asset_id': 'image-1'}, 'detail')
            assert json.loads(messages[-1]['content'])['ok']
            return tool('update_component_style', {'targets': [{'id': 'title-1', 'patch': {'backgroundImage': image_url}}]}, 'apply')
    class Assets:
        async def execute(self, name, args):
            asset = {'id': 'image-1', 'url': image_url}
            return {'assets': [asset]} if name == 'search_image_assets' else {'asset': asset}
    request = EditRequest.model_validate(PAYLOAD)
    request.capabilities[0].style_schema['properties']['backgroundImage'] = {'type': 'string'}
    graph = build_editor_graph(Model(), InMemorySaver(), Assets())
    state = await graph.ainvoke({'request': request}, {'configurable': {'thread_id': 'assets'}})
    assert state['__interrupt__']
    assert state['pending'][0]['arguments']['targets'][0]['patch']['backgroundImage'] == image_url
    assert not state['pending'][0]['validation_errors']


@pytest.mark.asyncio
async def test_collection_catalog_returns_all_assets_in_one_request():
    assets = [{'id': f'asset-{i}', 'url': f'https://assets.test/{i}.png', 'width': 1920, 'height': 1080} for i in range(35)]
    requests = []
    def handler(request):
        requests.append(request)
        return httpx.Response(200, json={'assets': assets})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await AssetTools(client, 'http://go.test').execute('list_image_assets', {'collection_slug': 'agriculture-teal'})
    assert result['assets'] == assets
    assert len(requests) == 1
    assert requests[0].url.path == '/api/collections/agriculture-teal/images'
