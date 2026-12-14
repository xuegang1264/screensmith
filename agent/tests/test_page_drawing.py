"""End-to-end graph regressions: plan, failed reads, real browser receipts, and remaining work."""
import copy
import json

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from test_editor_tools import PAYLOAD, tool
from test_vision import IMAGE


def plan_for(*refs):
    return {'mode': 'draw', 'sections': [
        {'name': ref, 'targets': [{'tool_name': 'add_component', 'target_id': ref}]} for ref in refs]}


def payload():
    value = copy.deepcopy(PAYLOAD)
    value['messages'] = [{'role': 'user', 'content': '按参考截图和数据库素材完成画布'}]
    value['images'] = [IMAGE]
    return value


def add(ref):
    return tool('add_component', {'targets': [{'id': ref, 'patch': {
        'componentType': 'text', 'layout': {'x': 1, 'y': 1, 'w': 20, 'h': 10},
    }}]}, 'call-' + ref)


def receipt(client, pending, context, *, failure=None):
    results = []
    for call in pending['tool_calls']:
        items, changed = [], []
        for index, target in enumerate(call['arguments']['targets']):
            item = {'target_index': index, 'target_id': target['id'], 'fields': list(target['patch']),
                    'ok': not failure, 'changed': not failure, 'message': failure or '成功'}
            if failure:
                item.update(code='validation_error', retryable=True)
            else:
                changed.append(target['id'])
                if call['name'] == 'add_component':
                    element_id = 'created-' + target['id']
                    item['created_ids'] = [element_id]
                    context['elements'].append({'instanceId': element_id, 'componentType': 'text',
                                                'layout': target['patch']['layout']})
            items.append(item)
        results.append({'tool_call_id': call['id'], 'ok': not failure, 'message': failure or '成功',
                        'changed_ids': changed, 'items': items})
    response = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={
        'results': results, 'canvas_context': context, 'batch_id': pending['batch_id']})
    assert response.status_code == 200, response.text
    return response.json()


class PageModel:
    def __init__(self, refs, steps):
        self.plan = plan_for(*refs)
        self.steps = iter(steps)
        self.calls = 0

    async def generate(self, messages):
        if isinstance(messages[-1]['content'], list):
            return '深色背景、顶部标题、左右面板及环形图。'
        assert 'JSON' in messages[-1]['content']
        return json.dumps(self.plan)

    async def generate_tools(self, messages, tools):
        self.calls += 1
        assert '真实组件目录' in messages[0]['content']
        assert 'advancedOption' in messages[0]['content']
        step = next(self.steps)
        return step(messages) if callable(step) else step


def test_mixed_capabilities_keep_valid_results_and_report_exact_catalog():
    def check(messages):
        result = json.loads(messages[-1]['content'])
        assert result['ok'] is True
        assert [cap['type'] for cap in result['data']] == ['text']
        assert result['unknown_types'] == ['donut-chart']
        assert result['available_types'] == ['text']
        return add('title')

    model = PageModel(['title'], [tool('get_component_capabilities',
                     {'component_types': ['text', 'donut-chart']}, 'caps'), check])
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        assert pending['batch_mode'] == 'planned'
        done = receipt(client, pending, value['canvas_context'])
        assert done['status'] == 'completed'
        assert '均已执行通过' in done['reply']


def test_three_read_failures_do_not_end_drawing_or_spend_write_repairs():
    steps = [tool('get_component_capabilities', {'component_types': [f'missing-{i}']}, f'read-{i}')
             for i in range(3)]
    steps += [add('background'), add('background')]
    model = PageModel(['background'], steps)
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        assert pending['status'] == 'awaiting_tools'
        pending = receipt(client, pending, value['canvas_context'], failure='颜色配置错误')
        assert pending['batch_mode'] == 'repair'
        done = receipt(client, pending, value['canvas_context'])
        assert '均已执行通过' in done['reply']
        assert model.calls == 5


def test_four_planned_batches_continue_until_all_sections_have_receipts():
    refs = ['background', 'title', 'left-panel', 'right-panel']
    model = PageModel(refs, [add(ref) for ref in refs])
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        for ref in refs:
            assert pending['status'] == 'awaiting_tools'
            assert pending['batch_mode'] == 'planned'
            assert pending['tool_calls'][0]['arguments']['targets'][0]['id'] == ref
            pending = receipt(client, pending, value['canvas_context'])
        assert pending['status'] == 'completed'
        assert '4 个区域目标均已执行通过' in pending['reply']
        assert '尚未进行截图视觉一致性校验' in pending['reply']


def test_text_only_claims_do_not_pass_execution_verification():
    model = PageModel(['background', 'title'], [{'text': '已完成绘制', 'tool_calls': []}] * 3)
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        result = client.post('/api/agent/edit', json=payload())
        assert result.status_code == 200, result.text
        reply = result.json()['reply']
        assert '已应用 0 项修改' in reply
        assert 'background、title' in reply
        assert '均已执行通过' not in reply
        assert model.calls == 3


def test_exhausted_target_does_not_prevent_unattempted_sections():
    model = PageModel(['background', 'title'], [add('background')] * 3 + [add('title')])
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        for index in range(3):
            assert pending['batch_mode'] == ('planned' if index == 0 else 'repair')
            pending = receipt(client, pending, value['canvas_context'], failure='背景配置无法应用')
        assert pending['batch_mode'] == 'planned'
        assert pending['tool_calls'][0]['arguments']['targets'][0]['id'] == 'title'
        done = receipt(client, pending, value['canvas_context'])
        assert done['status'] == 'completed'
        assert '已应用 1 项修改' in done['reply']
        assert '仍未完成的区域：background。' in done['reply']
        assert '背景配置无法应用' in done['reply']


def test_successful_read_loop_stops_before_spending_full_plan_budget():
    steps = [tool('get_canvas_context', {}, f'read-{i}') for i in range(24)]
    model = PageModel(['title'], steps)
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        done = client.post('/api/agent/edit', json=value).json()
        assert model.calls == 8
        assert done['task_status'] == 'blocked'
        assert '连续查询未产生画布进展' in done['reply']
        assert '均已执行通过' not in done['reply']


def test_plan_can_use_twenty_four_rounds_when_writes_make_progress():
    refs = [f'part-{i}' for i in range(6)]
    steps = [step for ref in refs for step in [
        tool('get_canvas_context', {}, f'read-{ref}-{i}') for i in range(3)] + [add(ref)]]
    model = PageModel(refs, steps)
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        for _ in refs:
            pending = receipt(client, pending, value['canvas_context'])
        assert model.calls == 24
        assert pending['task_status'] == 'applied'
        assert '均已执行通过' in pending['reply']


def test_stale_canvas_stops_plan_without_executing_next_section():
    model = PageModel(['background', 'title'], [add('background')])
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        call = pending['tool_calls'][0]
        response = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={
            'batch_id': pending['batch_id'], 'results': [{'tool_call_id': call['id'], 'ok': False,
                'message': '画布已变化', 'items': [{'target_index': 0, 'target_id': 'background',
                    'fields': list(call['arguments']['targets'][0]['patch']), 'ok': False, 'changed': False,
                    'code': 'stale_context', 'message': '画布已变化'}]}]})
        assert response.status_code == 200, response.text
        assert response.json()['status'] == 'completed'
        assert model.calls == 1


def test_text_task_can_register_plan_and_cannot_shrink_it():
    value = payload()
    value['images'] = []
    plan = plan_for('title')

    class TextPlanModel(PageModel):
        async def generate_tools(self, messages, tools):
            self.calls += 1
            if self.calls == 1:
                return tool('plan_canvas', plan, 'plan')
            if self.calls == 2:
                return tool('plan_canvas', {'mode': 'analysis', 'sections': []}, 'shrink')
            assert '不能替换或缩减' in messages[-1]['content']
            return add('title')

    model = TextPlanModel([], [])
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        assert pending['batch_mode'] == 'planned'
        done = receipt(client, pending, value['canvas_context'])
        assert '1 个区域目标均已执行通过' in done['reply']


def test_reads_during_write_repair_do_not_consume_second_repair_attempt():
    model = PageModel(['title'], [add('title'),
        tool('get_component_capabilities', {'component_types': ['not-a-type']}, 'bad-read'), add('title'), add('title')])
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        pending = receipt(client, pending, value['canvas_context'], failure='第一次错误')
        assert pending['batch_mode'] == 'repair'
        pending = receipt(client, pending, value['canvas_context'], failure='第二次错误')
        assert pending['batch_mode'] == 'repair'
        done = receipt(client, pending, value['canvas_context'])
        assert '均已执行通过' in done['reply']
        assert model.calls == 4


def test_planner_invalid_output_fails_without_any_write():
    class BadPlanModel(PageModel):
        async def generate(self, messages):
            return '视觉描述' if isinstance(messages[-1]['content'], list) else '不是JSON'

        async def generate_tools(self, messages, tools):
            raise AssertionError('invalid plan must not reach write tools')

    with TestClient(create_app(Settings(_env_file=None), BadPlanModel([], []))) as client:
        result = client.post('/api/agent/edit', json=payload())
        assert result.status_code == 502
        assert '本轮未修改画布' in result.json()['detail']


def test_long_active_plan_refreshes_idle_ttl_but_idle_sessions_still_expire(monkeypatch):
    import app.editor_service as editor_service
    clock = [0]
    monkeypatch.setattr(editor_service, 'monotonic', lambda: clock[0])

    def slow_step(messages):
        clock[0] = 700
        return add('background')

    model = PageModel(['background', 'title'], [slow_step, add('title')])
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        clock[0] = 701
        pending = receipt(client, pending, value['canvas_context'])
        assert pending['status'] == 'awaiting_tools'
        clock[0] = 1302
        response = client.post(f"/api/agent/edit/{pending['session_id']}/resume", json={'results': [{'tool_call_id': 'call-title', 'ok': False, 'message': '过期测试'}]})
        assert response.status_code == 404


def test_legacy_add_refs_remain_identical_across_plan_execution_and_repair():
    from app.editor_tools import canonical_add_ref
    ref = 'add:顶部标题'
    normalized = canonical_add_ref(ref)
    model = PageModel([ref], [add(ref), add(ref)])
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        assert pending['tool_calls'][0]['arguments']['targets'][0]['id'] == normalized
        assert pending['tool_calls'][0]['validation_errors'] == []
        pending = receipt(client, pending, value['canvas_context'], failure='修正文字颜色')
        assert pending['batch_mode'] == 'repair'
        assert pending['tool_calls'][0]['arguments']['targets'][0]['id'] == normalized
        assert pending['tool_calls'][0]['validation_errors'] == []
        done = receipt(client, pending, value['canvas_context'])
        assert '均已执行通过' in done['reply']


def test_drawing_keeps_reference_and_compacts_complete_tool_exchanges():
    def check(messages):
        assert any(isinstance(message.get('content'), list) and
                   any(part['type'] == 'image_url' for part in message['content']) for message in messages)
        assert len(json.dumps(messages, ensure_ascii=False)) < 60000
        calls = {call['id'] for message in messages for call in message.get('tool_calls', [])}
        assert all(message['tool_call_id'] in calls for message in messages if message['role'] == 'tool')
        assert any('remaining' in str(message['content']) for message in messages)
        return add('title')
    first = tool('get_canvas_context', {}, 'read')
    first['text'] = '重复过程文字' * 15000
    model = PageModel(['title'], [first, check])
    value = payload()
    with TestClient(create_app(Settings(_env_file=None), model)) as client:
        pending = client.post('/api/agent/edit', json=value).json()
        assert pending['status'] == 'awaiting_tools'
