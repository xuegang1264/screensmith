import test from 'node:test'
import assert from 'node:assert/strict'
import { createTokenUsage, recordTokenUsage, summarizeTokenUsage, formatTokenUsage } from '../src/utils/chatUsage.js'

const event = (id, input, output, total) => ({ type: 'usage', model_call_id: id, model: 'test', input_tokens: input, output_tokens: output, total_tokens: total })

test('上游用量跨批次累计并去重；后到的缺失事件不覆盖已知用量', () => {
  const usage = createTokenUsage()
  recordTokenUsage(usage, event('a', 100, 20, 120))
  recordTokenUsage(usage, event('a', 100, 20, 120))
  recordTokenUsage(usage, event('a', null, null, null))
  recordTokenUsage(usage, event('b', 200, 30, null))
  assert.deepEqual(summarizeTokenUsage(usage), { calls: 2, complete: 2, input: 300, output: 50, total: 350, reported: true })
  assert.match(formatTokenUsage(usage), /350 Token/)
  assert.match(formatTokenUsage(usage), /2 次调用/)
})

test('缺少 usage 和失败调用不伪装成零 Token，部分已知用量明确标注', () => {
  const usage = createTokenUsage()
  assert.equal(formatTokenUsage(usage), '尚无用量记录')
  recordTokenUsage(usage, event('a', null, null, null))
  assert.match(formatTokenUsage(usage), /未返回 Token 用量/)
  recordTokenUsage(usage, event('b', 10, 2, 12))
  assert.match(formatTokenUsage(usage), /12 Token/)
  assert.match(formatTokenUsage(usage), /部分用量未返回/)
  recordTokenUsage(usage, event('a', -1, '12', NaN))
  assert.equal(summarizeTokenUsage(usage).total, 12)
})
