import { createTokenUsage, recordTokenUsage } from './chatUsage.js'

const storageKey = 'ai-editor-chat-conversation-v1'
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value)

export function createConversationId() {
  return globalThis.crypto?.randomUUID?.() || `chat_${Date.now()}_${Math.random().toString(36).slice(2)}`
}

function restoreUsage(value) {
  const usage = createTokenUsage()
  for (const call of Array.isArray(value?.calls) ? value.calls : []) {
    if (!call || typeof call !== 'object') continue
    recordTokenUsage(usage, { type: 'usage', model_call_id: call.id, model: call.model,
      input_tokens: call.input, output_tokens: call.output, total_tokens: call.total })
  }
  return usage
}

export function loadChatConversation(storage) {
  const fresh = () => ({ conversationId: createConversationId(), messages: [], tokenUsage: { calls: [] }, selectedModel: '', draft: '' })
  try {
    const data = JSON.parse((storage ?? globalThis.sessionStorage)?.getItem(storageKey) || 'null')
    if (!data || data.version !== 1 || !validId(data.conversationId) || !Array.isArray(data.messages)) return fresh()
    const messages = data.messages.filter(message => ['user', 'assistant'].includes(message?.role) && typeof message.content === 'string')
    if (!messages.length) return { ...fresh(), selectedModel: typeof data.selectedModel === 'string' ? data.selectedModel : '',
      draft: typeof data.draft === 'string' ? data.draft : '' }
    const interrupted = messages.some(message => message.inProgress || message.awaitingUser)
    return {
      conversationId: data.conversationId,
      messages: messages.map(message => ({ role: message.role, content: message.content,
        model: typeof message.model === 'string' ? message.model : '', turnId: validId(message.turnId) ? message.turnId : '',
        status: typeof message.status === 'string' ? message.status : '',
        steps: Array.isArray(message.steps) ? message.steps.filter(step => typeof step === 'string') : [],
        notices: Array.isArray(message.notices) ? message.notices.filter(notice => typeof notice === 'string') : [],
        ...(message.role === 'assistant' ? { usage: restoreUsage(message.usage) } : {}),
        inProgress: false, awaitingUser: false,
        ...(message.inProgress || message.awaitingUser ? { status: '刷新前的任务未自动续跑，请先检查画布再继续。' } : {}) })),
      tokenUsage: restoreUsage(data.tokenUsage),
      selectedModel: typeof data.selectedModel === 'string' ? data.selectedModel : '',
      draft: typeof data.draft === 'string' ? data.draft : '',
      interrupted, imagesOmitted: data.imagesOmitted === true,
      taskContext: validId(data.taskContext?.id) && typeof data.taskContext.pageId === 'string' && typeof data.taskContext.projectId === 'string'
        ? { id: data.taskContext.id, pageId: data.taskContext.pageId, projectId: data.taskContext.projectId } : null,
    }
  } catch {
    return fresh()
  }
}

export function saveChatConversation(state, storage) {
  try {
    const target = storage ?? globalThis.sessionStorage
    if (!target) return false
    const messages = state.messages.map(({ images, ...message }) => message)
    target.setItem(storageKey, JSON.stringify({ ...state, version: 1, messages,
      imagesOmitted: state.imagesOmitted || state.messages.some(message => message.images?.length) }))
    return true
  } catch {
    return false
  }
}

export function getReferenceTaskRequest(task, context, text, hasImages = false) {
  if (hasImages || !task?.id || task.pageId !== context.pageId || task.projectId !== context.projectId) return {}
  if (!/原图|参考图|上图|这张图|上一张|继续|接着/.test(text)) return {}
  const continuing = /^(?:请(?:你)?|麻烦(?:你)?)?(?:继续|接着)/.test(text.trim())
    && !/分析|解释|为什么|怎么|能否|是否|不要|停止/.test(text)
  return { task_id: task.id, continue_task: continuing }
}

export function removeSavedChatConversation(storage) {
  try { (storage ?? globalThis.sessionStorage)?.removeItem(storageKey) } catch {}
}
