export function createConversationId() {
  return globalThis.crypto?.randomUUID?.() || `chat_${Date.now()}_${Math.random().toString(36).slice(2)}`
}

export function getReferenceTaskRequest(task, context, text, hasImages = false) {
  if (hasImages || !task?.id || task.pageId !== context.pageId || task.projectId !== context.projectId) return {}
  if (!/原图|参考图|上图|这张图|上一张|继续|接着/.test(text)) return {}
  const continuing = /^(?:请(?:你)?|麻烦(?:你)?)?(?:继续|接着)/.test(text.trim())
    && !/分析|解释|为什么|怎么|能否|是否|不要|停止/.test(text)
  return { task_id: task.id, continue_task: continuing }
}
