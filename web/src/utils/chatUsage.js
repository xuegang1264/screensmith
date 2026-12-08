// 每次模型调用只记一份上游用量，重复 SSE 事件不会重复累加。
export const createTokenUsage = () => ({ calls: [] })
const tokenCount = value => Number.isSafeInteger(value) && value >= 0 ? value : null

export function recordTokenUsage(usage, event) {
  if (event?.type !== 'usage' || typeof event.model_call_id !== 'string' || !/^[\w-]{1,200}$/.test(event.model_call_id)) return
  const call = {
    id: event.model_call_id,
    model: typeof event.model === 'string' ? event.model : '',
    input: tokenCount(event.input_tokens), output: tokenCount(event.output_tokens), total: tokenCount(event.total_tokens),
  }
  if (call.total === null && call.input !== null && call.output !== null) call.total = call.input + call.output
  const index = usage.calls.findIndex(item => item.id === call.id)
  if (index < 0) usage.calls.push(call)
  else {
    const previous = usage.calls[index]
    usage.calls[index] = { ...call, input: call.input ?? previous.input, output: call.output ?? previous.output, total: call.total ?? previous.total }
  }
}

export function summarizeTokenUsage(usage) {
  const calls = usage.calls
  const complete = calls.filter(call => call.input !== null && call.output !== null && call.total !== null).length
  return {
    calls: calls.length, complete,
    input: calls.reduce((n, call) => n + (call.input ?? 0), 0),
    output: calls.reduce((n, call) => n + (call.output ?? 0), 0),
    total: calls.reduce((n, call) => n + (call.total ?? 0), 0),
    reported: calls.some(call => call.total !== null),
  }
}

export function formatTokenUsage(usage) {
  const totals = summarizeTokenUsage(usage)
  if (!totals.calls) return '尚无用量记录'
  if (!totals.reported) return `未返回 Token 用量（${totals.calls} 次调用）`
  const number = value => value.toLocaleString('zh-CN')
  const input = usage.calls.some(call => call.input !== null) ? number(totals.input) : '未知'
  const output = usage.calls.some(call => call.output !== null) ? number(totals.output) : '未知'
  return `${number(totals.total)} Token · 输入 ${input} · 输出 ${output} · ${totals.calls} 次调用${totals.complete < totals.calls ? '（部分用量未返回）' : ''}`
}
