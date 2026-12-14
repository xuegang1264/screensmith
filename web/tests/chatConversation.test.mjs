import test from 'node:test'
import assert from 'node:assert/strict'
import { createConversationId, getReferenceTaskRequest } from '../src/utils/chatConversation.js'

test('对话轮次 ID 只使用接口允许的字符', () => {
  assert.match(createConversationId(), /^[\w-]{1,100}$/)
})

test('参考任务引用随文字恢复，继续原任务和只分析原图分开，新图和换页不复用', () => {
  const task = { id: 'reference-task', pageId: 'page-1', projectId: 'project-1' }
  const context = { pageId: 'page-1', projectId: 'project-1' }
  assert.deepEqual(getReferenceTaskRequest(task, context, '请你继续'), { task_id: task.id, continue_task: true })
  assert.deepEqual(getReferenceTaskRequest(task, context, '继续分析原图'), { task_id: task.id, continue_task: false })
  assert.deepEqual(getReferenceTaskRequest(task, context, '请按原图还原'), { task_id: task.id, continue_task: false })
  assert.deepEqual(getReferenceTaskRequest(task, context, '你好'), {})
  assert.deepEqual(getReferenceTaskRequest(task, context, '继续', true), {})
  assert.deepEqual(getReferenceTaskRequest(task, { ...context, pageId: 'other-page' }, '继续'), {})
  assert.deepEqual(getReferenceTaskRequest(task, { ...context, projectId: 'other-project' }, '继续'), {})
})
