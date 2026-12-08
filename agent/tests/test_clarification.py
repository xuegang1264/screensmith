import json

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from test_editor_tools import EditorModel, PAYLOAD, tool


class ClarifyModel(EditorModel):
    async def generate_tools(self, messages, tools):
        self.calls += 1
        assert any(t['function']['name'] == 'ask_user' for t in tools)
        if self.calls == 1:
            return {'text': '需要明确范围', 'tool_calls': [
                {'id': 'question', 'name': 'ask_user', 'arguments': {
                    'question': '你希望修改哪些组件？', 'reason': '目前没有明确范围',
                    'options': ['当前选中组件', '整个页面'],
                }},
                {'id': 'premature', 'name': 'update_component_style', 'arguments': {
                    'targets': [{'id': 'title-1', 'patch': {'color': '#112233'}}],
                }},
            ]}
        replies = {m['tool_call_id']: json.loads(m['content']) for m in messages if m['role'] == 'tool'}
        assert replies['premature']['ok'] is False
        assert replies['question']['answer'] == '整个页面'
        return tool('update_component_style', {'targets': [{'id': 'title-1', 'patch': {'color': '#112233'}}]}, 'after-answer')


def test_question_interrupt_answer_resume_and_replay_guard():
    model = ClarifyModel()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=PAYLOAD).json()
        assert pending['status'] == 'awaiting_user'
        assert not pending['tool_calls']
        assert pending['clarification']['options'] == ['当前选中组件', '整个页面']
        assert model.calls == 1
        path = f"/api/agent/edit/{pending['session_id']}/answer"
        body = {'clarification_id': pending['clarification_id'], 'answer': '整个页面', 'canvas_context': PAYLOAD['canvas_context']}
        assert client.post(path, json={**body, 'answer': '  '}).status_code == 422
        assert client.post(path, json={**body, 'clarification_id': 'old-question'}).status_code == 409
        assert client.post(path, json={**body, 'canvas_context': {}}).status_code == 409
        result = client.post(path, json=body)
        assert result.status_code == 200, result.text
        data = result.json()
        assert data['status'] == 'awaiting_tools'
        assert data['tool_calls'][0]['id'] == 'after-answer'
        assert client.post(path, json=body).status_code == 409
        done = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={
            'batch_id': data['batch_id'], 'results': [{'tool_call_id': 'after-answer', 'ok': True, 'message': '成功', 'changed_ids': ['title-1']}],
        })
        assert done.json()['status'] == 'completed'


def test_stream_question_and_free_text_answer():
    class FreeTextModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('ask_user', {'question': '请输入准确的标题文字'}, 'ask')
            assert json.loads(messages[-1]['content'])['answer'] == '运维中心'
            return {'text': '已收到标题要求', 'tool_calls': []}

    with TestClient(create_app(Settings(_env_file=None), FreeTextModel())) as client:
        response = client.post('/api/agent/edit/stream', json=PAYLOAD)
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith('data: ')]
        pending = next(event['data'] for event in events if event['type'] == 'result')
        assert pending['status'] == 'awaiting_user'
        answer = client.post(f"/api/agent/edit/{pending['session_id']}/answer/stream", json={
            'clarification_id': pending['clarification_id'], 'answer': '运维中心', 'canvas_context': PAYLOAD['canvas_context'],
        })
        assert '已收到标题要求' in answer.text
        assert '"status": "completed"' in answer.text


def test_clarification_limit_does_not_loop_forever():
    class QuestionsModel(EditorModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 5:
                return {'text': '仍缺少信息，暂不修改', 'tool_calls': []}
            return tool('ask_user', {'question': '你需要什么颜色？'}, f'ask-{self.calls}')

    with TestClient(create_app(Settings(_env_file=None), QuestionsModel())) as client:
        data = client.post('/api/agent/edit', json=PAYLOAD).json()
        for _ in range(3):
            assert data['status'] == 'awaiting_user'
            result = client.post(f"/api/agent/edit/{data['session_id']}/answer", json={
                'clarification_id': data['clarification_id'], 'answer': '蓝色', 'canvas_context': PAYLOAD['canvas_context'],
            })
            assert result.status_code == 200, result.text
            data = result.json()
        assert data['status'] == 'completed'
