<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useGridStore } from '../../stores/gridStore.js'
import { useProjectStore } from '../../stores/projectStore.js'
import { runAgentTurn, summarizeAgentExecution, fetchAgentModels, clearAgentConversation, startAgentConversation } from '../../utils/agentTools.js'
import { MAX_CHAT_IMAGES, readChatImage } from '../../utils/chatImages.js'
import { createConversationId } from '../../utils/chatConversation.js'
import { createTokenUsage, recordTokenUsage, formatTokenUsage } from '../../utils/chatUsage.js'
import { renderChatMarkdown } from '../../utils/chatMarkdown.js'
import { appendChatTurn, buildTurnPayload, clearChatConversation, conversationUsage, createChatId, ensureChatConversation } from '../../utils/chatHistory.js'

const props = defineProps({ modelValue: { type: Boolean, default: false } })
const emit = defineEmits(['update:modelValue'])
const grid = useGridStore()
const projectStore = useProjectStore()
const selectedComponents = computed(() => grid.selectedIds.map(id => grid.getModuleById(id)).filter(Boolean))
const conversationId = ref('')
const messages = ref([])
const draft = ref('')
const images = ref([])
const readingImages = ref(false)
const fileRef = ref(null)
let uploadRevision = 0
const sending = ref(false)
const clearing = ref(false)
const error = ref('')
const inputRef = ref(null)
const historyRef = ref(null)
const pendingQuestion = ref(null)
const taskContext = ref(null)
let controller
let modelsController
const startController = new AbortController()
let conversationReady = false
let conversationStarting
const modelStorageKey = 'ai-editor-chat-model'
function readStoredModel() {
  try {
    return globalThis.sessionStorage?.getItem(modelStorageKey) || globalThis.localStorage?.getItem(modelStorageKey) || globalThis.__aiEditorChatModel || ''
  } catch {
    return ''
  }
}
function writeStoredModel(value) {
  globalThis.__aiEditorChatModel = value
  try { globalThis.sessionStorage?.setItem(modelStorageKey, value) } catch {}
  try { globalThis.localStorage?.setItem(modelStorageKey, value) } catch {}
}
const preferredModel = ref(readStoredModel())
watch(preferredModel, value => {
  writeStoredModel(value)
})
const availableModels = ref([])
const defaultModel = ref('')
const selectedModel = computed(() => {
  if (availableModels.value.includes(preferredModel.value)) return preferredModel.value
  if (availableModels.value.includes(defaultModel.value)) return defaultModel.value
  return availableModels.value[0] || ''
})
const modelsLoading = ref(false)
const modelsLoaded = ref(false)
const modelsWarning = ref('')
const tokenUsage = ref(createTokenUsage())
const lastTurnDuration = ref(0)
const liveDuration = ref(0)
const displayedDuration = computed(() => sending.value ? liveDuration.value : lastTurnDuration.value)
const historyWarning = ref('')
let historyController
let pageRevision = 0
let durationTimer
let disposed = false

function applyConversation(data, projectId, pageId) {
  conversationId.value = data.conversation.id
  messages.value = data.messages
  tokenUsage.value = conversationUsage(data.messages)
  const lastTask = [...data.messages].reverse().find(message => message.role === 'assistant' && message.taskId)
  taskContext.value = lastTask ? { id: lastTask.taskId, pageId, projectId } : null
  const lastTimed = [...data.messages].reverse().find(message => message.role === 'assistant' && message.durationMs)
  lastTurnDuration.value = lastTimed?.durationMs || 0
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)} 毫秒`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} 秒`
  return `${Math.floor(seconds / 60)} 分 ${Math.round(seconds % 60)} 秒`
}

async function loadPageConversation() {
  const revision = ++pageRevision
  controller?.abort()
  controller = undefined
  historyController?.abort()
  historyController = new AbortController()
  sending.value = false
  pendingQuestion.value = null
  taskContext.value = null
  messages.value = []
  tokenUsage.value = createTokenUsage()
  draft.value = ''
  images.value = []
  error.value = ''
  historyWarning.value = ''
  conversationId.value = ''
  conversationReady = false
  clearInterval(durationTimer)
  durationTimer = undefined
  liveDuration.value = 0
  const projectId = projectStore.activeProjectId
  const pageId = projectStore.activePage?.id
  if (!projectId || !pageId) return
  try {
    const data = await ensureChatConversation({ projectId, pageId, title: projectStore.activePage.name, signal: historyController.signal })
    if (revision !== pageRevision || conversationId.value) return
    applyConversation(data, projectId, pageId)
    ensureConversationStarted().catch(() => {})
    await scrollToBottom()
  } catch (cause) {
    if (revision !== pageRevision || conversationId.value) return
    historyWarning.value = cause.message || '对话加载失败'
  }
}

watch([() => projectStore.activeProjectId, () => projectStore.activePage?.id], loadPageConversation, { immediate: true })

async function ensureConversationLoaded() {
  if (conversationId.value) return true
  const projectId = projectStore.activeProjectId
  const pageId = projectStore.activePage?.id
  if (!projectId || !pageId) throw new Error('页面尚未就绪')
  const data = await ensureChatConversation({ projectId, pageId, title: projectStore.activePage.name })
  if (pageId !== projectStore.activePage?.id) return false
  applyConversation(data, projectId, pageId)
  return true
}

async function ensureConversationStarted() {
  if (conversationReady) return
  if (!conversationId.value) throw new Error('对话尚未加载完成，请稍后重试')
  if (!conversationStarting) {
    conversationStarting = startAgentConversation(conversationId.value, startController.signal)
      .then(() => { conversationReady = true })
      .finally(() => { conversationStarting = undefined })
  }
  await conversationStarting
}

async function loadModels() {
  if (modelsLoading.value || sending.value || clearing.value || pendingQuestion.value) return
  modelsController = new AbortController()
  modelsLoading.value = true
  modelsWarning.value = ''
  try {
    if (!(await ensureConversationLoaded()) || disposed) return
    await ensureConversationStarted()
    if (disposed) return
    const data = await fetchAgentModels(modelsController.signal, conversationId.value)
    availableModels.value = [...new Set(data.models.map(model => model?.id).filter(id => typeof id === 'string' && id))]
    defaultModel.value = data.default_model || ''
    modelsWarning.value = data.warning || ''
    modelsLoaded.value = true
  } catch (cause) {
    if (cause.name !== 'AbortError') {
      availableModels.value = []
      modelsWarning.value = cause.message
    }
  } finally {
    modelsLoading.value = false
  }
}

async function scrollToBottom() {
  await nextTick()
  if (historyRef.value) historyRef.value.scrollTop = historyRef.value.scrollHeight
}

async function uploadImages(event) {
  const files = [...(event.target.files || [])]
  event.target.value = ''
  if (!files.length || sending.value || clearing.value || readingImages.value) return
  if (files.length + images.value.length > MAX_CHAT_IMAGES) {
    error.value = '每次最多上传 3 张图片'
    return
  }
  const revision = ++uploadRevision
  readingImages.value = true
  error.value = ''
  try {
    const loaded = await Promise.all(files.map(readChatImage))
    if (revision === uploadRevision) images.value.push(...loaded)
  } catch (cause) {
    if (revision === uploadRevision) error.value = cause.message
  } finally {
    if (revision === uploadRevision) readingImages.value = false
  }
}

async function send() {
  const content = draft.value.trim() || (images.value.length ? pendingQuestion.value ? '已补充参考图，请继续完成原任务。' : '请分析这些参考图片。' : '')
  if (!content || sending.value || clearing.value || readingImages.value) return
  if (selectedModel.value && /\s/.test(selectedModel.value)) { error.value = '模型 ID 不能包含空白字符'; return }
  const attachments = [...images.value]
  error.value = ''
  sending.value = true
  const pageId = projectStore.activePage?.id
  try {
    if (!(await ensureConversationLoaded())) { sending.value = false; return }
    await ensureConversationStarted()
    if (disposed || pageId !== projectStore.activePage?.id) { sending.value = false; return }
  } catch (cause) {
    error.value = cause.message || '对话初始化失败，请稍后重试'
    sending.value = false
    return
  }
  const revision = pageRevision
  const startedAt = performance.now()
  liveDuration.value = 0
  clearInterval(durationTimer)
  durationTimer = setInterval(() => { liveDuration.value = Math.round(performance.now() - startedAt) }, 1000)
  const turnId = createConversationId()
  const userMessage = { role: 'user', content, images: attachments, turnId }
  messages.value.push(userMessage)
  images.value = []
  draft.value = ''
  await scrollToBottom()
  controller = new AbortController()
  let execution = null
  let partial = ''
  const history = messages.value.map(({ role, content }) => ({ role, content }))
  const assistant = ref({ role: 'assistant', content: '', steps: [], notices: [], status: '正在生成方案，尚未执行本轮画布修改', model: pendingQuestion.value?.modelName || selectedModel.value || '默认模型', usage: createTokenUsage(), turnId, inProgress: true })
  const continuation = pendingQuestion.value
  messages.value.push(assistant.value)
  try {
    const reply = await runAgentTurn({
      grid, messages: history, images: attachments, modelName: selectedModel.value, conversationId: conversationId.value, turnId, signal: controller.signal, continuation, answer: content,
      taskContext: taskContext.value,
      onTaskState: task => {
        if (task.id) taskContext.value = { id: task.id, pageId: task.pageId, projectId: task.projectId }
        if (task.id) assistant.value.taskId = task.id
        assistant.value.taskStatus = task.status
      },
      onClarification: question => { pendingQuestion.value = question; assistant.value.awaitingUser = true },
      onEvent: event => {
        if (event.type === 'usage') {
          recordTokenUsage(tokenUsage.value, event)
          recordTokenUsage(assistant.value.usage, event)
          if (event.model) assistant.value.model = event.model
        }
        if (event.type === 'phase') assistant.value.status = event.message
        if (event.type === 'reset') {
          // 工具读取、修改与总结可能分别生成文本，保留已输出的每个阶段。
          if (partial.trim()) assistant.value.steps.push(partial)
          partial = ''
        }
        if (event.type === 'notice' && event.message) assistant.value.notices.push(event.message)
        if (event.type === 'delta') partial += event.text
        if (event.type === 'result' && event.data?.reply?.trim()) partial = event.data.reply
        assistant.value.content = partial
        scrollToBottom()
      },
      onExecuted: results => {
        execution = [...(execution || []), ...results]
        const applied = results.reduce((count, result) => count + result.changed_ids.length, 0)
        assistant.value.status = `本批已应用 ${applied} 项修改，正在等待后续结果`
        if (applied) assistant.value.notices.push(`本批已应用 ${applied} 项修改，可单独撤销。`)
        for (const result of results) {
          const skipped = result.items?.filter(item => !item.ok) || []
          for (const item of skipped) assistant.value.notices.push(`已跳过：${item.message}`)
          if (!result.ok && !skipped.length) assistant.value.notices.push(`已跳过：${result.message}`)
        }
        scrollToBottom()
      },
    })
    const feedback = execution ? `执行结果：${summarizeAgentExecution(execution, assistant.value.taskStatus)}\n\n` : ''
    assistant.value.content = feedback + reply
    if (continuation) for (const message of messages.value) if (message !== assistant.value) message.awaitingUser = false
    if (pendingQuestion.value === continuation) pendingQuestion.value = null
    assistant.value.status = pendingQuestion.value ? '等待你补充信息'
      : assistant.value.taskStatus === 'partial' ? '部分内容已应用，任务尚未完成'
        : assistant.value.taskStatus === 'blocked' ? '任务尚未完成，请查看停止原因'
          : execution ? summarizeAgentExecution(execution) : '回复完成，本次未执行画布修改'
  } catch (cause) {
    assistant.value.status = execution ? `${summarizeAgentExecution(execution)}后续处理已停止。` : '处理已停止，本次未执行画布修改'
    if (execution) {
      assistant.value.content = `${summarizeAgentExecution(execution)}后续回复已停止或生成失败。`
      if (partial) assistant.value.content += `\n\n${partial}\n\n（回复未完成）`
    } else {
      // 模型返回前失败或停止，不修改画布，输入可重试。
      if (partial || assistant.value.steps.length || assistant.value.notices.length || assistant.value.usage.calls.length) {
        assistant.value.content = `${partial}\n\n（回复未完成）`
      } else {
        messages.value.splice(-2)
        draft.value = content
        images.value = attachments
      }
    }
    error.value = execution?.some(item => item.changed_ids.length)
      ? `部分或全部修改已应用，后续处理失败：${cause.message || '回复未完成'}。请先检查画布，避免重复操作。`
      : cause.name === 'AbortError' ? '请求已取消，可重新发送' : (cause.message || '连接失败，请检查智能体服务')
  } finally {
    controller = undefined
    if (revision === pageRevision) {
      clearInterval(durationTimer)
      durationTimer = undefined
      assistant.value.inProgress = false
      sending.value = false
      if (messages.value.includes(userMessage) && messages.value.includes(assistant.value)) {
        const durationMs = Math.round(performance.now() - startedAt)
        assistant.value.durationMs = durationMs
        lastTurnDuration.value = durationMs
        await persistTurn({ turnId, user: userMessage, assistant: assistant.value })
      }
      await scrollToBottom()
      if (props.modelValue) inputRef.value?.focus()
    }
  }
}

async function persistTurn({ turnId, user, assistant }) {
  if (!conversationId.value) return
  try {
    await appendChatTurn(conversationId.value, buildTurnPayload({
      turnId,
      user: { content: user.content, images: user.images || [] },
      assistant: {
        content: assistant.content, model: assistant.model, status: assistant.status,
        steps: assistant.steps, notices: assistant.notices, usage: assistant.usage,
        taskId: assistant.taskId || taskContext.value?.id || '', taskStatus: assistant.taskStatus || '',
      },
    }))
  } catch (cause) {
    historyWarning.value = `对话保存失败：${cause.message || '请检查 Go 后端'}`
  }
}

function cancelQuestion() {
  pendingQuestion.value = null
  for (const message of messages.value) message.awaitingUser = false
  draft.value = ''
  error.value = ''
}

async function clearHistory() {
  if (sending.value || clearing.value) return
  clearing.value = true
  const oldId = conversationId.value
  try {
    if (!oldId) {
      messages.value = []
      tokenUsage.value = createTokenUsage()
      taskContext.value = null
      pendingQuestion.value = null
      draft.value = ''
      return
    }
    const nextId = createChatId()
    await clearAgentConversation(oldId, nextId)
    conversationReady = false
    const result = await clearChatConversation(oldId, nextId)
    uploadRevision++
    readingImages.value = false
    images.value = []
    messages.value = []
    taskContext.value = null
    draft.value = ''
    tokenUsage.value = createTokenUsage()
    pendingQuestion.value = null
    conversationId.value = result.conversation.id
    error.value = ''
  } catch (cause) {
    error.value = cause.message || '清空对话失败'
  } finally {
    clearing.value = false
  }
}

watch(() => props.modelValue, async visible => {
  if (visible) {
    if (!modelsLoaded.value) loadModels()
    await nextTick()
    inputRef.value?.focus()
    await scrollToBottom()
  }
}, { immediate: true })
onBeforeUnmount(() => {
  disposed = true
  pageRevision++
  historyController?.abort()
  clearInterval(durationTimer)
  durationTimer = undefined
  uploadRevision++; controller?.abort(); modelsController?.abort(); startController.abort()
})
</script>

<template>
  <section v-show="modelValue" id="ai-chat-panel" class="ai-chat-panel" role="dialog"
    aria-modal="false" aria-labelledby="ai-chat-title" @keydown.stop
    @keydown.esc.prevent="emit('update:modelValue', false)">
    <header class="chat-header" data-floating-handle title="拖动标题栏移动面板，拖动右下角调整宽高">
      <h2 id="ai-chat-title">AI 助手</h2>
      <button type="button" class="close-chat" aria-label="关闭 AI 助手" title="关闭" @click="emit('update:modelValue', false)">×</button>
    </header>
    <div class="chat-body">
      <section class="chat-model-settings" aria-label="模型选择">
        <div class="chat-model-row">
          <label for="ai-chat-model">模型</label>
          <select id="ai-chat-model" :value="selectedModel" :disabled="modelsLoading || !availableModels.length || sending || clearing || !!pendingQuestion"
            @change="preferredModel = $event.target.value">
            <option v-if="!availableModels.length" value="" disabled>{{ modelsLoading ? '加载中…' : '无可选模型' }}</option>
            <option v-for="id in availableModels" :key="id" :value="id">{{ id }}</option>
          </select>
          <button type="button" :disabled="modelsLoading || sending || clearing || !!pendingQuestion" @click="loadModels">{{ modelsLoading ? '加载中…' : '刷新模型' }}</button>
        </div>
        <p v-if="modelsWarning" class="chat-model-warning" role="status">{{ modelsWarning }}</p>
      </section>
      <section class="chat-selection" aria-label="当前画布选中组件" aria-live="polite">
        <span class="chat-selection-label">{{ selectedComponents.length ? `当前选中 ${selectedComponents.length} 个组件` : '当前未选中组件' }}</span>
        <ul v-if="selectedComponents.length" class="chat-selection-list">
          <li v-for="component in selectedComponents" :key="component.instanceId" :title="component.instanceId">
            <span class="chat-selection-name">{{ component.name || '未命名组件' }}</span>
            <span class="chat-selection-type">{{ component.componentType }}</span>
          </li>
        </ul>
        <span v-else class="chat-selection-type">选中组件后，可直接说“修改这个组件”。</span>
      </section>
      <div ref="historyRef" class="chat-history" role="log" aria-label="AI 对话记录" aria-live="polite" :aria-busy="sending">
        <p v-if="!messages.length" class="chat-empty">当前页面还没有对话。可以选中画布组件，让我修改背景、文字、内容配置或位置尺寸。</p>
        <article v-for="(message, index) in messages" :key="index" class="chat-message" :class="message.role">
          <span class="chat-role" :title="message.turnId ? `消息轮次 ID：${message.turnId}` : undefined">{{ message.role === 'user' ? '你' : `AI 助手 · ${message.model || '默认模型'}${message.durationMs ? ` · ${formatDuration(message.durationMs)}` : ''}` }}</span>
          <template v-if="message.role === 'assistant'">
            <span v-if="message.usage" class="chat-token-detail">本条回复：{{ formatTokenUsage(message.usage) }}</span>
            <p v-if="message.status" class="chat-execution-status" role="status">{{ message.status }}</p>
            <ul v-if="message.notices?.length" class="chat-notices" aria-label="画布执行进度">
              <li v-for="(notice, noticeIndex) in message.notices" :key="noticeIndex" role="status">{{ notice }}</li>
            </ul>
            <section v-if="message.steps?.length" class="chat-steps" aria-label="AI 处理过程">
              <span class="chat-step-label">模型过程文字（不代表修改已执行，以执行状态为准）</span>
              <div v-for="(step, stepIndex) in message.steps" :key="stepIndex" class="chat-markdown" v-html="renderChatMarkdown(step)" />
            </section>
            <div v-if="message.content" class="chat-markdown" v-html="renderChatMarkdown(message.content)" />
          </template>
          <template v-else>
            <div v-if="message.images?.length" class="chat-images">
              <img v-for="(image, imageIndex) in message.images" :key="imageIndex" :src="image.url || image.data_url" :alt="image.name" :title="image.name" />
            </div>
            <p>{{ message.content }}</p>
          </template>
        </article>
        <p v-if="sending" class="chat-pending" role="status">{{ messages[messages.length - 1]?.content ? 'AI 正在回复…' : 'AI 正在思考…' }}</p>
      </div>
      <section v-if="pendingQuestion && !sending" class="chat-clarification" aria-label="等待你补充信息">
        <strong>需要你补充</strong>
        <p>{{ pendingQuestion.clarification.question }}</p>
        <p v-if="pendingQuestion.clarification.reason" class="chat-hint">{{ pendingQuestion.clarification.reason }}</p>
        <div class="clarification-options">
          <button v-for="(option, index) in pendingQuestion.clarification.options" :key="index" type="button" @click="draft = option">{{ option }}</button>
          <button type="button" @click="cancelQuestion">取消本次任务</button>
        </div>
        <span class="chat-hint">可选择建议填入输入框，也可自行回答，点击发送后继续。</span>
      </section>
      <p v-if="historyWarning" class="chat-hint" role="status">{{ historyWarning }}</p>
      <p v-if="error" class="chat-error" role="alert">{{ error }}</p>
      <form @submit.prevent="send">
        <div class="chat-input-label">
          <label class="input-label" for="ai-chat-input">{{ pendingQuestion ? '回答 AI 的问题' : '发送消息' }}</label>
          <span class="chat-help">
            <button type="button" class="chat-help-button" aria-label="AI 对话使用说明" aria-describedby="ai-chat-help">?</button>
            <span id="ai-chat-help" class="chat-help-tooltip" role="tooltip">可上传最多 3 张 PNG/JPEG/WebP 参考图，每张不超过 2MB；图片随发送交给模型分析。可新增组件或修改已有组件，有效项先应用，错误项跳过并尝试修复；每批修改可单独撤销。生成期间改变页面或选中状态会阻止本次执行。对话按页面长期保存，切换页面会加载该页面的历史和图片；清空对话只影响当前页面。</span>
          </span>
          <span class="chat-token-summary" aria-live="polite" :title="`${displayedDuration ? `本轮耗时 ${formatDuration(displayedDuration)}` : '本轮尚未计时'}；${formatTokenUsage(tokenUsage)}；对话 ID：${conversationId}`">本轮耗时 {{ displayedDuration ? formatDuration(displayedDuration) : '—' }} · 当前对话累计：{{ formatTokenUsage(tokenUsage) }}</span>
        </div>
        <textarea id="ai-chat-input" ref="inputRef" v-model="draft" rows="3" maxlength="10000"
          placeholder="输入你的想法，Enter 发送，Shift + Enter 换行" :disabled="sending || clearing"
          @keydown.enter="if (!$event.shiftKey && !$event.isComposing && $event.keyCode !== 229) { $event.preventDefault(); send() }" />
        <div v-if="images.length" class="chat-images chat-attachments" aria-label="待发送图片">
          <figure v-for="(image, index) in images" :key="index">
            <img :src="image.data_url" :alt="image.name" :title="image.name" />
            <button type="button" :aria-label="`移除图片 ${image.name}`" @click="images.splice(index, 1)">×</button>
          </figure>
        </div>
        <input ref="fileRef" class="chat-file-input" type="file" accept="image/png,image/jpeg,image/webp" multiple :disabled="sending || clearing || readingImages" @change="uploadImages" />
        <div class="chat-actions">
          <button type="button" :disabled="sending || clearing || readingImages || images.length >= MAX_CHAT_IMAGES" @click="fileRef?.click()">{{ readingImages ? '读取中…' : '上传图片' }}</button>
          <button type="button" :disabled="sending || clearing || !messages.length" @click="clearHistory">{{ clearing ? '清空中…' : '清空对话' }}</button>
          <button type="submit" class="send-button" :class="{ stop: sending }"
            :disabled="clearing || readingImages || (!sending && !draft.trim() && !images.length)"
            @click="sending ? controller?.abort() : undefined">{{ sending ? '停止' : '发送' }}</button>
        </div>
      </form>
    </div>
  </section>
</template>

<style scoped>
.ai-chat-panel { display: flex; flex-direction: column; overflow: hidden; box-sizing: border-box; background: var(--surface); color: var(--text); font-size: 13px; }
.chat-header { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid var(--border); }
.chat-header h2 { margin: 0; font-size: 14px; }
.close-chat { border: none; background: transparent; color: var(--text-muted); font-size: 24px; cursor: pointer; }
.chat-body { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; padding: 12px; overflow: hidden; }
.chat-body form { flex-shrink: 0; }
.chat-selection { flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); font-size: 12px; }
.chat-selection-label { color: var(--text-muted); }
.chat-selection-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; max-height: 96px; overflow-y: auto; list-style: none; }
.chat-selection-list li { display: flex; align-items: baseline; flex-wrap: wrap; gap: 5px; max-width: 100%; padding: 4px 7px; border-radius: 4px; background: var(--accent-bg); overflow-wrap: anywhere; }
.chat-selection-name { min-width: 0; }
.chat-selection-type { color: var(--text-muted); font-size: 11px; overflow-wrap: anywhere; }
.chat-clarification { flex-shrink: 0; max-height: 35%; overflow: auto; margin-top: 8px; padding: 10px; border: 1px solid var(--accent); border-radius: 6px; font-size: 12px; }
.chat-clarification p { margin: 6px 0; overflow-wrap: anywhere; }
.clarification-options { display: flex; flex-wrap: wrap; gap: 6px; }
.clarification-options button { border: 1px solid var(--border); border-radius: 5px; background: var(--surface); color: var(--text); padding: 5px 8px; cursor: pointer; font: inherit; }
.chat-history { flex: 1; min-height: 0; min-width: 0; overflow: auto; padding: 12px; background: var(--bg); border: 1px solid var(--border); border-radius: 8px; }
.chat-empty, .chat-pending, .chat-hint { color: var(--text-muted); font-size: 12px; line-height: 1.7; }
.chat-message { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; margin-bottom: 14px; font-size: 13px; }
.chat-message.user { align-items: flex-end; }
.chat-message > .chat-execution-status { margin: 6px 0; padding: 5px 8px; color: var(--text-muted); font-size: 12px; border-left: 2px solid var(--accent); }
.chat-notices { margin: 8px 0; padding-left: 18px; max-width: 100%; box-sizing: border-box; color: var(--text-muted); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.chat-notices li { margin: 5px 0; }
.chat-steps { min-width: 0; max-width: 100%; margin-top: 6px; }
.chat-step-label { color: var(--text-muted); font-size: 11px; }
.chat-role { font-size: 12px; color: var(--text-muted); }
.chat-message > p, .chat-markdown { width: fit-content; margin: 6px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--surface); white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.6; min-width: 0; max-width: 100%; box-sizing: border-box; }
.chat-message.user > p { max-width: 85%; background: var(--accent-bg); text-align: left; }
.chat-markdown { white-space: normal; }
.chat-markdown :deep(p) { margin: 0 0 8px; }
.chat-markdown :deep(h1), .chat-markdown :deep(h2), .chat-markdown :deep(h3), .chat-markdown :deep(h4), .chat-markdown :deep(h5), .chat-markdown :deep(h6) { font-size: 14px; margin: 12px 0 6px; }
.chat-markdown :deep(pre) { overflow-x: auto; padding: 10px; background: var(--bg); border-radius: 5px; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; }
.chat-markdown :deep(code) { font-family: monospace; font-size: 12px; white-space: break-spaces; background: var(--bg); }
.chat-markdown :deep(table) { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; }
.chat-markdown :deep(th), .chat-markdown :deep(td) { border: 1px solid var(--border); padding: 5px 8px; }
.chat-markdown :deep(blockquote) { margin: 8px 0; padding-left: 10px; border-left: 3px solid var(--border); color: var(--text-muted); }
.chat-markdown :deep(ul), .chat-markdown :deep(ol) { padding-left: 22px; }
.chat-markdown :deep(a) { color: var(--accent); }
.chat-error { color: #c0392b; font-size: 13px; overflow-wrap: anywhere; }
.chat-input-label { position: relative; display: flex; align-items: center; gap: 6px; margin: 12px 0 6px; }
.input-label { display: block; flex-shrink: 0; font-size: 12px; }
.chat-help { display: inline-flex; flex-shrink: 0; align-items: center; align-self: stretch; }
.chat-help-button { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 1px solid var(--border); border-radius: 50%; background: var(--surface); color: var(--text-muted); font: inherit; font-size: 11px; cursor: help; }
.chat-help-tooltip { display: none; position: absolute; right: 0; bottom: 100%; z-index: 2; box-sizing: border-box; width: 100%; max-height: min(260px, 50vh); overflow: auto; padding: 10px 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text); box-shadow: 0 4px 16px rgb(0 0 0 / 12%); font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
.chat-help:hover .chat-help-tooltip, .chat-help:focus-within .chat-help-tooltip { display: block; }
textarea { box-sizing: border-box; width: 100%; resize: vertical; max-height: 180px; padding: 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text); font: inherit; }
textarea:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.chat-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 10px; }
.chat-actions button { font-size: 12px; padding: 7px 14px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); color: var(--text); cursor: pointer; }
.chat-actions button:disabled { opacity: .5; cursor: not-allowed; }
.chat-actions .send-button { background: var(--accent); color: white; border-color: var(--accent); }
.chat-actions .send-button.stop { background: #c0392b; border-color: #c0392b; }
.chat-file-input { display: none; }
.chat-images { display: flex; flex-wrap: wrap; gap: 8px; max-width: 100%; margin-top: 8px; }
.chat-images img { display: block; width: 100px; height: 72px; object-fit: contain; background: var(--bg); border: 1px solid var(--border); border-radius: 5px; }
.chat-attachments { max-height: 100px; overflow: auto; }
.chat-attachments figure { position: relative; margin: 0; }
.chat-attachments button { position: absolute; right: 0; top: 0; border: 0; border-radius: 3px; background: var(--surface); color: var(--text); cursor: pointer; }
.chat-actions { flex-wrap: wrap; }
</style>

<style scoped>
.chat-model-settings { flex-shrink: 0; padding-bottom: 8px; }
.chat-model-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.chat-model-row label { font-size: 12px; color: var(--text-muted); }
.chat-model-row select { flex: 1; min-width: 120px; max-width: 100%; padding: 7px 8px; border: 1px solid var(--border); border-radius: 5px; background: var(--bg); color: var(--text); font: inherit; }
.chat-model-row button { padding: 7px 8px; border: 1px solid var(--border); border-radius: 5px; background: var(--surface); color: var(--text); cursor: pointer; }
.chat-model-row :disabled { opacity: .6; cursor: default; }
.chat-token-summary, .chat-token-detail, .chat-model-warning { margin: 6px 0 0; color: var(--text-muted); font-size: 11px; line-height: 1.6; overflow-wrap: anywhere; }
.chat-token-summary { flex: 1; min-width: 0; margin: 0; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
