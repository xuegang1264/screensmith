import json

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import Settings
from app.main import create_app
from app.model import ChatModel, ModelUnavailable
from app.schemas import ImageAttachment
from test_editor_tools import PAYLOAD

PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
IMAGE = {'name': '参考.png', 'data_url': PNG}


@pytest.mark.parametrize('url', ['https://example.com/a.png', 'data:image/svg+xml;base64,PHN2Zz4=',
                                  'data:image/png;base64,%%%%', 'data:image/png;base64,YWJj',
                                  'data:image/png;base64,' + 'A' * 2800001])
def test_reject_invalid_images(url):
    with pytest.raises(ValidationError):
        ImageAttachment(name='x', data_url=url)


def test_analysis_precedes_tools_and_failure_stops_execution():
    class VisionModel:
        def __init__(self, broken):
            self.calls = []
            self.broken = broken

        async def generate(self, messages):
            if isinstance(messages[-1]['content'], str):
                self.calls.append('plan')
                return json.dumps({'mode': 'analysis', 'sections': []})
            self.calls.append('vision')
            assert messages[-1]['content'][-1]['image_url']['url'] == PNG
            if self.broken:
                raise ModelUnavailable('视觉模型不可用')
            return '顶部标题，深蓝背景'

        async def generate_tools(self, messages, tools):
            self.calls.append('tools')
            assert '顶部标题，深蓝背景' in messages[-1]['content']
            assert all(isinstance(m['content'], str) for m in messages)
            return {'text': '图片分析完成', 'tool_calls': []}

    for broken in (False, True):
        model = VisionModel(broken)
        with TestClient(create_app(Settings(_env_file=None), model)) as client:
            response = client.post('/api/agent/edit', json={**PAYLOAD, 'images': [IMAGE]})
            assert response.status_code == (502 if broken else 200)
            assert model.calls == (['vision'] if broken else ['vision', 'plan', 'tools'])
            assert client.post('/api/agent/edit', json={**PAYLOAD, 'images': [IMAGE] * 4}).status_code == 422


@pytest.mark.asyncio
@pytest.mark.parametrize('protocol', ['chat-completions', 'responses'])
async def test_image_protocol_payload(protocol):
    def upstream(request):
        payload = json.loads(request.content)
        assert payload['model'] == 'glm-5.4'
        if protocol == 'responses':
            assert payload['input'][0]['content'][1] == {'type': 'input_image', 'image_url': PNG}
            event = {'type': 'response.completed', 'response': {'status': 'completed', 'output': [
                {'type': 'message', 'content': [{'type': 'output_text', 'text': '分析完成'}]}]}}
            return httpx.Response(200, content=('data: ' + json.dumps(event) + '\n\n').encode())
        assert payload['messages'][-1]['content'][1]['image_url']['url'] == PNG
        return httpx.Response(200, json={'choices': [{'message': {'content': '分析完成'}}]})

    settings = Settings(_env_file=None, model_base_url='http://model.test/v1', model_api_key='test',
                        model_name='glm-5.4', model_protocol=protocol)
    async with httpx.AsyncClient(transport=httpx.MockTransport(upstream)) as client:
        result = await ChatModel(settings, client).generate([{'role': 'user', 'content': [
            {'type': 'text', 'text': '分析'}, {'type': 'image_url', 'image_url': {'url': PNG}}]}])
    assert result == '分析完成'
