// fetch SSE：TextDecoder 保留跨网络块的 UTF-8 字符，空行作为事件边界。
export async function readAgentStream(response, onEvent = () => {}) {
  if (!response.body) throw new Error('浏览器不支持流式响应')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = '', result, done = false
  const frame = value => {
    const data = value.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
    if (!data) return
    const event = JSON.parse(data)
    if (event.type === 'error') throw new Error(event.message || '智能体生成失败')
    if (event.type === 'result') result = event.data
    if (event.type === 'done') done = true
    onEvent(event)
  }
  try {
    while (!done) {
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done })
      // CRLF 可能跨 chunk，保留结尾的 CR 至下一次读取。
      buffer = buffer.replace(/\r\n/g, '\n')
      let boundary
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        frame(buffer.slice(0, boundary))
        buffer = buffer.slice(boundary + 2)
        if (done) break
      }
      if (chunk.done) break
    }
    if (!done || !result) throw new Error('流式连接提前结束，回复未完成')
    return result
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
