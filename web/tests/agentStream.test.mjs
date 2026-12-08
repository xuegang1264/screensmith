import test from 'node:test'
import assert from 'node:assert/strict'
import { readAgentStream } from '../src/utils/agentStream.js'

const packet = event => `data: ${JSON.stringify(event)}\r\n\r\n`
function response(text) {
  const bytes = new TextEncoder().encode(text)
  return new Response(new ReadableStream({
    start(controller) {
      // 一字节一个 chunk，覆盖中文 UTF-8、CRLF 与 JSON 跨块。
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
      controller.close()
    },
  }))
}

test('SSE 逐段解码中文、注释、多个事件和 Markdown 原文', async () => {
  const events = []
  const data = { context_token: 'snapshot', reply: '**你好**\n\n- 列表', status: 'completed' }
  const result = await readAgentStream(response(': heartbeat\r\n\r\n' + packet({ type: 'reset' }) + packet({ type: 'delta', text: '**你好**' }) + packet({ type: 'result', data }) + packet({ type: 'done' })), event => events.push(event))
  assert.deepEqual(result, data)
  assert.equal(events[1].text, '**你好**')
})

test('SSE 拒绝截断连接、缺少结果与服务端错误', async () => {
  await assert.rejects(readAgentStream(response(packet({ type: 'delta', text: '部分回复' }))), /提前结束/)
  await assert.rejects(readAgentStream(response(packet({ type: 'done' }))), /提前结束/)
  await assert.rejects(readAgentStream(response(packet({ type: 'error', message: '模型服务不可用' }))), /模型服务不可用/)
})

test('收到增量立即调用回调，不等待最终结果', async () => {
  let controller, sawDelta
  const received = new Promise(resolve => { sawDelta = resolve })
  const stream = new ReadableStream({ start(value) { controller = value } })
  const encode = event => new TextEncoder().encode(packet(event))
  let finished = false
  const pending = readAgentStream(new Response(stream), event => {
    if (event.type === 'delta') sawDelta(event.text)
  }).then(value => { finished = true; return value })
  controller.enqueue(encode({ type: 'delta', text: '你好' }))
  assert.equal(await received, '你好')
  assert.equal(finished, false)
  controller.enqueue(encode({ type: 'result', data: { reply: '你好' } }))
  controller.enqueue(encode({ type: 'done' }))
  controller.close()
  assert.equal((await pending).reply, '你好')
})

test('后续生成失败时，已经到达的用量仍交给界面统计', async () => {
  const events = []
  await assert.rejects(readAgentStream(response(packet({ type: 'usage', model_call_id: 'a', total_tokens: 25 })
    + packet({ type: 'error', message: '后续失败' })), event => events.push(event)), /后续失败/)
  assert.equal(events[0].total_tokens, 25)
})
