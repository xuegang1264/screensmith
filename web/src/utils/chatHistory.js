import { authState } from './auth.js'
import { createTokenUsage, recordTokenUsage } from './chatUsage.js'

const idPattern = /^[A-Za-z0-9_-]{1,100}$/

export function createChatId() {
  const bytes = new Uint8Array(16)
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes)
  else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256)
  return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
}

async function request(path, { method = 'GET', body, signal } = {}) {
  const token = authState.token
  if (!token) throw new Error('请先登录')
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) controller.abort()
  const timer = setTimeout(abort, 60000)
  try {
    const response = await fetch(`/api/chat${path}`, {
      method, signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const data = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) throw new Error(data?.error || `对话服务请求失败（${response.status}）`)
    if (token !== authState.token) throw new Error('登录账号已变化，请重试')
    return data
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('对话请求已取消或超时')
    throw error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export function restoreUsage(value) {
  const usage = createTokenUsage()
  for (const call of Array.isArray(value?.calls) ? value.calls : []) {
    if (!call || typeof call !== 'object') continue
    recordTokenUsage(usage, { type: 'usage', model_call_id: call.id, model: call.model,
      input_tokens: call.input, output_tokens: call.output, total_tokens: call.total })
  }
  return usage
}

export function conversationUsage(messages) {
  const usage = createTokenUsage()
  for (const message of Array.isArray(messages) ? messages : []) {
    for (const call of message?.usage?.calls || []) {
      if (!call || typeof call !== 'object') continue
      recordTokenUsage(usage, { type: 'usage', model_call_id: call.id, model: call.model,
        input_tokens: call.input, output_tokens: call.output, total_tokens: call.total })
    }
  }
  return usage
}

export function toUiMessage(message) {
  const images = Array.isArray(message?.images)
    ? message.images.filter(image => image && typeof image.url === 'string').map(image => ({ name: image.name || '参考图片', url: image.url }))
    : []
  return {
    role: message?.role === 'assistant' ? 'assistant' : 'user',
    content: typeof message?.content === 'string' ? message.content : '',
    model: typeof message?.model === 'string' ? message.model : '',
    turnId: typeof message?.turn_id === 'string' ? message.turn_id : '',
    status: typeof message?.status === 'string' ? message.status : '',
    steps: Array.isArray(message?.steps) ? message.steps.filter(step => typeof step === 'string') : [],
    notices: Array.isArray(message?.notices) ? message.notices.filter(notice => typeof notice === 'string') : [],
    usage: message?.role === 'assistant' ? restoreUsage(message.usage) : undefined,
    images,
    taskStatus: typeof message?.task_status === 'string' ? message.task_status : '',
    durationMs: Number.isSafeInteger(message?.duration_ms) && message.duration_ms >= 0 ? message.duration_ms : 0,
    inProgress: false,
    awaitingUser: false,
  }
}

export function buildTurnPayload({ turnId, user, assistant }) {
  return {
    turn_id: turnId || '',
    messages: [
      {
        role: 'user',
        content: user?.content || '',
        images: (user?.images || []).map(image => ({ name: image?.name || '参考图片', data_url: image?.data_url || '' })),
      },
      {
        role: 'assistant',
        content: assistant?.content || '',
        model: assistant?.model || '',
        status: assistant?.status || '',
        task_id: assistant?.taskId || '',
        task_status: assistant?.taskStatus || '',
        duration_ms: assistant?.durationMs || 0,
        steps: assistant?.steps || [],
        notices: assistant?.notices || [],
        usage: assistant?.usage || null,
      },
    ],
  }
}

export async function ensureChatConversation({ projectId, pageId, title = '', signal } = {}) {
  if (typeof projectId !== 'string' || typeof pageId !== 'string' || !idPattern.test(projectId) || !idPattern.test(pageId)) throw new Error('页面参数无效')
  const data = await request('/conversations/ensure', { method: 'POST', signal, body: { project_id: projectId, page_id: pageId, title } })
  if (!data?.conversation?.id) throw new Error('对话响应格式无效')
  return { conversation: data.conversation, messages: (Array.isArray(data.messages) ? data.messages : []).map(toUiMessage) }
}

export async function appendChatTurn(conversationId, payload) {
  const data = await request(`/conversations/${conversationId}/messages`, { method: 'POST', body: payload })
  return { messages: (Array.isArray(data?.messages) ? data.messages : []).map(toUiMessage) }
}

export async function clearChatConversation(conversationId, nextId = '') {
  const data = await request(`/conversations/${conversationId}/clear`, { method: 'POST', body: nextId ? { next_id: nextId } : undefined })
  if (!data?.conversation?.id) throw new Error('清空对话响应格式无效')
  return { conversation: data.conversation, messages: [] }
}

export async function deleteChatConversationByPage(projectId, pageId) {
  if (typeof projectId !== 'string' || typeof pageId !== 'string' || !idPattern.test(projectId) || !idPattern.test(pageId)) throw new Error('页面参数无效')
  return request(`/page-conversations?project_id=${encodeURIComponent(projectId)}&page_id=${encodeURIComponent(pageId)}`, { method: 'DELETE' })
}
