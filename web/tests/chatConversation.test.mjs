import test from 'node:test'
import assert from 'node:assert/strict'
import { createConversationId, getReferenceTaskRequest, loadChatConversation, saveChatConversation } from '../src/utils/chatConversation.js'
import { createTokenUsage, recordTokenUsage, summarizeTokenUsage } from '../src/utils/chatUsage.js'

function storage() {
  const data = new Map()
  return { data, getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
}

test('参考任务引用随文字恢复，继续原任务和只分析原图分开，新图和换页不复用', () => {
  const target = storage()
  const task = { id: 'reference-task', pageId: 'page-1', projectId: 'project-1' }
  saveChatConversation({ conversationId: 'conversation-1', messages: [{ role: 'user', content: '按图还原' }], taskContext: task }, target)
  const restored = loadChatConversation(target)
  assert.deepEqual(restored.taskContext, task)
  const context = { pageId: 'page-1', projectId: 'project-1' }
  assert.deepEqual(getReferenceTaskRequest(task, context, '请你继续'), { task_id: task.id, continue_task: true })
  assert.deepEqual(getReferenceTaskRequest(task, context, '继续分析原图'), { task_id: task.id, continue_task: false })
  assert.deepEqual(getReferenceTaskRequest(task, context, '请按原图还原'), { task_id: task.id, continue_task: false })
  assert.deepEqual(getReferenceTaskRequest(task, context, '你好'), {})
  assert.deepEqual(getReferenceTaskRequest(task, context, '继续', true), {})
  assert.deepEqual(getReferenceTaskRequest(task, { ...context, pageId: 'other-page' }, '继续'), {})
  assert.deepEqual(getReferenceTaskRequest(task, { ...context, projectId: 'other-project' }, '继续'), {})
  saveChatConversation({ conversationId: 'conversation-1', messages: [], taskContext: task }, target)
  assert.equal(loadChatConversation(target).taskContext, undefined)
})

test('刷新恢复同一对话ID、文字历史、草稿、模型和用量；不暂存图片正文', () => {
  const target = storage()
  const conversationId = createConversationId()
  const usage = createTokenUsage()
  recordTokenUsage(usage, { type: 'usage', model_call_id: 'a', model: 'chosen', input_tokens: 10, output_tokens: 2, total_tokens: 12 })
  const state = { conversationId, messages: [{ role: 'user', content: '上一条消息', images: [{ data_url: 'private-image-base64' }] },
    { role: 'assistant', content: '回答', usage }], tokenUsage: usage, selectedModel: 'chosen', draft: '继续提问' }
  assert.equal(saveChatConversation(state, target), true)
  assert.equal([...target.data.values()][0].includes('private-image-base64'), false)
  const restored = loadChatConversation(target)
  assert.equal(restored.conversationId, conversationId)
  assert.equal(restored.messages[0].content, '上一条消息')
  assert.equal(restored.messages[1].content, '回答')
  assert.equal(restored.selectedModel, 'chosen')
  assert.equal(restored.draft, '继续提问')
  assert.equal(restored.imagesOmitted, true)
  assert.equal(summarizeTokenUsage(restored.tokenUsage).total, 12)
})

test('存储损坏/不可用时保留可用的新会话，恢复途中任务不自动执行', () => {
  const target = storage()
  const initial = loadChatConversation(target)
  saveChatConversation({ ...initial, messages: [{ role: 'assistant', content: '部分回复', inProgress: true }] }, target)
  const restored = loadChatConversation(target)
  assert.equal(restored.interrupted, true)
  assert.equal(restored.messages[0].inProgress, false)
  assert.match(restored.messages[0].status, /未自动续跑/)
  const failed = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('full') } }
  assert.match(loadChatConversation(failed).conversationId, /^[\w-]+$/)
  assert.equal(saveChatConversation(initial, failed), false)
  const key = [...target.data.keys()][0]
  target.data.set(key, JSON.stringify({ version: 1, conversationId: initial.conversationId, messages: [{ role: 'assistant', content: 'OK', usage: { calls: [null, 'bad'] } }], tokenUsage: { calls: [null, {}] } }))
  assert.equal(summarizeTokenUsage(loadChatConversation(target).tokenUsage).calls, 0)
})

test('暂存没有历史消息时使用新对话 ID，保留草稿和模型并重置旧用量', () => {
  const target = storage()
  const old = { conversationId: 'empty-old-id', messages: [], draft: '尚未发送', selectedModel: 'chosen',
    tokenUsage: { calls: [{ id: 'old-call', input: 10, output: 2, total: 12 }] } }
  saveChatConversation(old, target)
  const fresh = loadChatConversation(target)
  assert.notEqual(fresh.conversationId, old.conversationId)
  assert.deepEqual(fresh.messages, [])
  assert.equal(fresh.draft, old.draft)
  assert.equal(fresh.selectedModel, old.selectedModel)
  assert.equal(summarizeTokenUsage(fresh.tokenUsage).calls, 0)
})
