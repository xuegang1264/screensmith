import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTurnPayload, conversationUsage, createChatId, restoreUsage, toUiMessage } from '../src/utils/chatHistory.js'
import { summarizeTokenUsage } from '../src/utils/chatUsage.js'

test('页面对话 ID 是 32 位小写十六进制', () => {
  assert.match(createChatId(), /^[a-f0-9]{32}$/)
})

test('服务端消息映射为界面消息，图片地址保留，任务上下文可恢复', () => {
  const message = toUiMessage({
    id: 'message-1', turn_id: 'turn-1', role: 'assistant', content: '回答', model: 'glm', status: '回复完成',
    task_id: 'task-1', task_status: 'applied', steps: ['步骤'], notices: ['提示'],
    usage: { calls: [{ id: 'call-1', model: 'glm', input: 3, output: 2, total: 5 }] }, duration_ms: 1234,
    images: [{ name: 'ref.png', url: '/api/chat/images/abc.png' }],
  })
  assert.equal(message.role, 'assistant')
  assert.equal(message.turnId, 'turn-1')
  assert.equal(message.taskStatus, 'applied')
  assert.equal(message.durationMs, 1234)
  assert.deepEqual(message.steps, ['步骤'])
  assert.deepEqual(message.images, [{ name: 'ref.png', url: '/api/chat/images/abc.png' }])
  assert.equal(summarizeTokenUsage(message.usage).total, 5)
})

test('按轮次保存时携带原图 base64、助手状态、步骤、通知与用量', () => {
  const usage = restoreUsage({ calls: [{ id: 'call-1', model: 'glm', input: 3, output: 2, total: 5 }] })
  const payload = buildTurnPayload({
    turnId: 'turn-1',
    user: { content: '看图', images: [{ name: 'ref.png', data_url: 'data:image/png;base64,AAAA' }] },
    assistant: { content: '回答', model: 'glm', status: '完成', taskId: 'task-1', taskStatus: 'applied',
      steps: ['步骤'], notices: ['提示'], usage, durationMs: 1234 },
  })
  assert.deepEqual(payload, {
    turn_id: 'turn-1',
    messages: [
      { role: 'user', content: '看图', images: [{ name: 'ref.png', data_url: 'data:image/png;base64,AAAA' }] },
      { role: 'assistant', content: '回答', model: 'glm', status: '完成', task_id: 'task-1', task_status: 'applied',
        steps: ['步骤'], notices: ['提示'], usage, duration_ms: 1234 },
    ],
  })
})

test('对话累计用量按助手消息汇总，忽略损坏数据', () => {
  const usage = conversationUsage([
    { role: 'user', content: '问题' },
    { role: 'assistant', usage: { calls: [{ id: 'a', model: 'glm', input: 3, output: 2, total: 5 }] } },
    { role: 'assistant', usage: { calls: [null, { id: 'b', model: 'glm', input: 1, output: 1, total: 2 }] } },
  ])
  assert.equal(summarizeTokenUsage(usage).total, 7)
  assert.equal(summarizeTokenUsage(usage).calls, 2)
})
