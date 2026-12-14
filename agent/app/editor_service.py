"""In-process session/task lifecycle for the canvas editor."""
import asyncio
import json
from time import monotonic, perf_counter
from uuid import uuid4

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command

from .editor_catalog import TEMPLATE_READS, deletion_ids
from .editor_context import capability_signature, document_signature, resource_receipt
from .editor_graph import build_editor_graph
from .editor_protocol import EditResponse
from .model import selected_model
from .observability import error_fields, log_event, trace_context
from .schemas import ChatMessage


class SessionError(Exception):
    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


class EditorService:
    """单进程短期检查点；线程 ID 是随机能力令牌，十分钟到期，不写磁盘。"""
    def __init__(self, model, asset_tools=None):
        self.saver = InMemorySaver()
        self.graph = build_editor_graph(model, self.saver, asset_tools)
        self.sessions = {}
        self.tasks = {}

    def discard_conversation(self, conversation_id: str) -> None:
        self.tasks = {key: task for key, task in self.tasks.items() if task['conversation_id'] != conversation_id}
        for session_id, item in list(self.sessions.items()):
            if item.get('conversation_id') != conversation_id:
                continue
            if item['lock'].locked():
                item['cleared'] = True
            else:
                self.delete(session_id)

    def delete(self, session_id):
        self.sessions.pop(session_id, None)
        self.saver.delete_thread(session_id)

    def cleanup(self):
        self.tasks = {key: task for key, task in self.tasks.items() if monotonic() - task['created'] <= 1800}
        for key, item in list(self.sessions.items()):
            if monotonic() - item['created'] > 600 and not item['lock'].locked():
                self.delete(key)

    async def cleanup_loop(self, interval: float = 60):
        """Expire idle sessions and reference tasks even when no new request arrives."""
        while True:
            await asyncio.sleep(interval)
            self.cleanup()

    async def start(self, request):
        self.cleanup()
        if request.messages[-1].role != 'user':
            raise SessionError('最后一条消息必须来自用户', 422)
        if len(self.sessions) >= 128:
            raise SessionError('等待执行的任务过多，请稍后重试', 503)
        inherited = {}
        trace = trace_context.get()
        conversation_id = trace.conversation_id if trace else ''
        if request.task_id:
            task = self.tasks.get(request.task_id)
            if not task or task['conversation_id'] != conversation_id:
                raise SessionError('原图任务已过期或服务已重启，请重新上传参考图；未修改画布', 404)
            if any(request.canvas_context.get(key) != task[key] for key in ('projectId', 'pageId')):
                raise SessionError('参考任务属于其他页面，请回到原页或重新上传参考图', 409)
            if request.images:
                raise SessionError('上传新参考图时请开始新任务', 422)
            if request.continue_task and document_signature(request.canvas_context) != task['document_signature']:
                raise SessionError('画布在上次任务后已改变，不能直接续跑旧计划；请说明新的修改要求或重新上传原图', 409)
            request = request.model_copy(update={'images': task['images']}, deep=True)
            inherited = {key: task['state'].get(key) for key in ('visual_analysis', 'read_cache')}
            inherited['read_cache'] = {key: entry for key, entry in inherited['read_cache'].items() if entry['name'] not in TEMPLATE_READS | {'list_image_catalog'}}
            if task['capability_signature'] != capability_signature(request):
                inherited['read_cache'] = {key: entry for key, entry in inherited['read_cache'].items()
                                           if entry['name'] != 'get_component_capabilities'}
            if request.continue_task:
                inherited.update({key: value for key, value in task['state'].items()
                                  if key not in {'read_cache', 'visual_analysis'}})
                old_session = task['session_id']
                if old_session in self.sessions:
                    if self.sessions[old_session]['lock'].locked():
                        raise SessionError('原任务仍在处理中，请先停止或等待完成', 409)
                    self.delete(old_session)
            task['created'] = monotonic()
        elif request.continue_task:
            raise SessionError('缺少可继续的任务，请重新上传参考图或说明完整要求', 422)
        session_id = str(uuid4())
        self.sessions[session_id] = {'created': monotonic(), 'lock': asyncio.Lock(), 'request': request, 'pending': [],
                                     'task_id': request.task_id if request.continue_task else session_id,
                                     'deletion_scope': inherited.get('deletion_scope', list(request.canvas_context.get('selectedElementIds', [])))}
        return await self.run(session_id, {'request': request, 'inherited': inherited})

    async def resume(self, session_id, results, batch_id=None, canvas_context=None):
        self.cleanup()
        item = self.sessions.get(session_id)
        if not item or item.get('cleared'):
            raise SessionError('任务已过期或已完成，不能重复执行', 404)
        pending = item['pending']
        if [r.tool_call_id for r in results] != [c['id'] for c in pending] or not pending:
            raise SessionError('工具结果与待执行任务不匹配', 422)
        if batch_id != item.get('batch_id') and (batch_id is not None or item.get('resumed', 0)):
            raise SessionError('执行批次已过期，不能重复恢复任务', 409)
        deleted_ids = set()
        for result, call in zip(results, pending):
            if call['name'] in TEMPLATE_READS:
                if result.changed_ids or result.items or canvas_context is not None or (result.ok and not isinstance(result.resource, dict)) or len(json.dumps(result.resource, ensure_ascii=False)) > 48000:
                    raise SessionError('模板读取结果格式无效', 422)
                if result.ok and (call['name'] == 'get_template' and (result.resource.get('id') != call['arguments']['id'] or not isinstance(result.resource.get('name'), str)) or call['name'] == 'search_templates' and not isinstance(result.resource.get('templates'), list)):
                    raise SessionError('模板读取结果与请求不符', 422)
                continue
            if result.resource is not None:
                raise SessionError('写操作不能返回资源详情', 422)
            targets = call['arguments']['targets']
            if set(result.changed_ids) - {target['id'] for target in targets}:
                raise SessionError('执行结果包含未知目标', 422)
            if call['name'] in {'add_component', 'apply_layout_preset', 'apply_template'}:
                if not result.items or (any(entry.changed for entry in result.items) and canvas_context is None):
                    raise SessionError('新增组件结果必须包含逐项结果和最新画布', 422)
                old_ids = {m.get('instanceId') for m in item['request'].canvas_context.get('elements', [])}
                new_ids = {m.get('instanceId') for m in (canvas_context or {}).get('elements', [])} - old_ids
                reported = []
                for entry in result.items:
                    if entry.changed != bool(entry.created_ids) or (entry.created_ids and not entry.ok):
                        raise SessionError('新增组件结果与真实实例不一致', 422)
                    reported.extend(entry.created_ids)
                if len(reported) != len(set(reported)) or set(reported) - new_ids:
                    raise SessionError('新增组件ID不属于本批新增画布元素', 422)
            elif any(entry.created_ids for entry in result.items):
                raise SessionError('非新增工具不能返回新增组件ID', 422)
            if call['name'] == 'delete_component':
                if not result.items or (any(entry.changed for entry in result.items) and canvas_context is None):
                    raise SessionError('删除结果必须包含逐项结果和最新画布', 422)
                for entry in result.items:
                    if entry.ok != entry.changed or entry.changed != bool(entry.deleted_ids):
                        raise SessionError('删除结果与实际删除成员不一致', 422)
                    if not entry.changed:
                        continue
                    try:
                        expected = set(deletion_ids(item['request'].canvas_context, entry.target_id, item['deletion_scope']))
                    except (ValueError, KeyError, TypeError) as exc:
                        raise SessionError(str(exc), 422) from exc
                    if (set(entry.deleted_ids) != expected or len(entry.deleted_ids) != len(expected)
                            or deleted_ids & expected):
                        raise SessionError('删除成员与目标组件或组合不一致', 422)
                    deleted_ids.update(expected)
                if canvas_context is not None:
                    old_ids = {m.get('instanceId') for m in item['request'].canvas_context.get('elements', [])}
                    new_ids = {m.get('instanceId') for m in canvas_context.get('elements', [])}
                    if new_ids != old_ids - deleted_ids:
                        raise SessionError('最新画布与删除回执不一致', 422)
            elif any(entry.deleted_ids for entry in result.items):
                raise SessionError('非删除工具不能返回删除组件ID', 422)
            if result.items:
                if len(result.items) != len(targets):
                    raise SessionError('逐项执行结果不完整', 422)
                for index, target_result in enumerate(result.items):
                    target = targets[index]
                    if (target_result.target_index != index or target_result.target_id != target['id']
                            or set(target_result.fields) != set(target.get('patch', {}))):
                        raise SessionError('逐项执行结果与目标不匹配', 422)
                if result.ok != all(target.ok for target in result.items):
                    raise SessionError('执行结果的成功状态不一致', 422)
                if set(result.changed_ids) != {target.target_id for target in result.items if target.changed}:
                    raise SessionError('执行结果的修改目标不一致', 422)
        update = {'has_fresh_context': canvas_context is not None}
        if canvas_context is not None:
            old = item['request'].canvas_context
            expected_selection = ([element_id for element_id in old.get('selectedElementIds', []) if element_id not in deleted_ids]
                                  if deleted_ids else old.get('selectedElementIds'))
            if (canvas_context.get('pageId') != old.get('pageId')
                    or canvas_context.get('projectId') != old.get('projectId')
                    or canvas_context.get('selectedElementIds') != expected_selection):
                raise SessionError('页面或选中状态已变化，停止自动修复', 409)
            update['request'] = item['request'].model_copy(update={'canvas_context': canvas_context}, deep=True)
        if item['lock'].locked():
            raise SessionError('任务正在处理中')
        item['resumed'] = item.get('resumed', 0) + 1
        return await self.run(session_id, Command(resume=[r.model_dump() for r in results], update=update))

    async def answer(self, session_id, payload):
        self.cleanup()
        item = self.sessions.get(session_id)
        if not item or item.get('cleared'):
            raise SessionError('澄清任务已过期或完成，请重新发送要求', 404)
        if not item.get('clarification_id') or payload.clarification_id != item['clarification_id']:
            raise SessionError('问题已回答或不是当前问题', 409)
        if payload.canvas_context != item['request'].canvas_context:
            raise SessionError('画布或选中状态已变化，请重新发送要求', 409)
        if payload.images:
            request = item['request'].model_copy(update={
                'images': payload.images, 'task_id': None, 'continue_task': False,
                'messages': [*item['request'].messages[-39:], ChatMessage(role='user', content=payload.answer.strip())],
            }, deep=True)
            response = await self.start(request)
            self.delete(session_id)
            return response
        return await self.run(session_id, Command(resume=payload.answer.strip()))

    async def run(self, session_id, value):
        item = self.sessions[session_id]
        if item['lock'].locked():
            raise SessionError('任务正在处理中')
        async with item['lock']:
            trace = trace_context.get()
            action = 'start' if isinstance(value, dict) else 'answer' if isinstance(value.resume, str) else 'resume'
            if trace:
                trace.session_id = session_id
                if action == 'start':
                    item['log_generation'] = trace.log_generation
                    item['conversation_generation'] = trace.conversation_generation
                    item['conversation_id'] = trace.conversation_id
                else:
                    trace.log_generation = item.get('log_generation', trace.log_generation)
                if action != 'resume':
                    item['turn_id'] = trace.turn_id
            turn_started = perf_counter()
            log_event('agent.turn.start', action=action, image_count=len(item['request'].images),
                      element_count=len(item['request'].canvas_context.get('elements', [])))
            model_token = selected_model.set(item['request'].model_name)
            try:
                state = await self.graph.ainvoke(value, {'configurable': {'thread_id': session_id}, 'recursion_limit': 192})
                if item.get('cleared'):
                    raise SessionError('对话已清空，本次任务已结束', 409)
                pending = state.get('pending', []) if state.get('__interrupt__') else []
                item['pending'] = pending
                item['batch_id'] = state.get('pending_batch_id') if pending else None
                item['request'] = state['request']
                # TTL measures idle time, not total duration of an actively progressing page task.
                item['created'] = monotonic()
                clarification = state.get('clarification') if state.get('__interrupt__') else None
                item['clarification_id'] = state.get('clarification_id') if clarification else None
                response = EditResponse(session_id=session_id, context_token=item['request'].context_token,
                    task_id=item['task_id'] if item['request'].images or state.get('plan', {}).get('mode') == 'draw' else None,
                    task_status='in_progress' if pending or clarification else state.get('task_status',
                        'reviewed' if state.get('executed') else 'analysis'),
                    batch_mode='repair' if state.get('retry_scope') else ('planned' if state.get('plan', {}).get('mode') == 'draw' else 'initial'),
                    status='awaiting_user' if clarification else ('awaiting_tools' if pending else 'completed'),
                    tool_calls=pending, reply=clarification['question'] if clarification else (state.get('reply') or '') + (resource_receipt(state) if not pending else ''),
                    batch_id=item['batch_id'], clarification=clarification, clarification_id=item['clarification_id'])
                if response.task_id:
                    self.tasks[response.task_id] = {
                        'created': monotonic(), 'conversation_id': item.get('conversation_id', ''),
                        'session_id': session_id, 'images': item['request'].images,
                        'pageId': item['request'].canvas_context.get('pageId'),
                        'projectId': item['request'].canvas_context.get('projectId'),
                        'document_signature': document_signature(item['request'].canvas_context),
                        'capability_signature': capability_signature(item['request']),
                        'state': {key: state[key] for key in ('visual_analysis', 'original_goal', 'plan', 'outcomes',
                                  'completed_fields', 'read_cache', 'content_required', 'deletion_scope') if key in state},
                    }
                    while len(self.tasks) > 32:
                        self.tasks.pop(min(self.tasks, key=lambda key: self.tasks[key]['created']))
                log_event('agent.turn.end', status=response.status, duration_ms=round((perf_counter() - turn_started) * 1000, 2),
                          rounds=state.get('rounds', 0), repairs=state.get('repairs', 0),
                          batch_count=state.get('batch_count', 0), pending_calls=len(pending),
                          plan_sections=len(state.get('plan', {}).get('sections', [])))
                if not pending and not clarification:
                    self.delete(session_id)
                return response
            except BaseException as exc:
                log_event('agent.turn.error', duration_ms=round((perf_counter() - turn_started) * 1000, 2), **error_fields(exc))
                self.delete(session_id)
                raise
            finally:
                selected_model.reset(model_token)
