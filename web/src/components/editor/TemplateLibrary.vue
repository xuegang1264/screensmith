<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { listTemplates, getTemplate, templatesRevision } from '../../utils/templates.js'
import { useProjectStore } from '../../stores/projectStore.js'
import { useGridStore } from '../../stores/gridStore.js'
const emit = defineEmits(['applied'])
const projects = useProjectStore(), grid = useGridStore()
const items = ref([]), loading = ref(false), applying = ref(''), error = ref('')
let controller, detailController, mounted = true
async function load() {
  controller?.abort(); const request = new AbortController(); controller = request
  loading.value = true; error.value = ''
  try { const data = await listTemplates(request.signal); if (!request.signal.aborted) items.value = data }
  catch (e) { if (!request.signal.aborted) error.value = e.message }
  finally { if (!request.signal.aborted) loading.value = false }
}
async function apply(item) {
  if (applying.value) return
  const projectId = projects.activeProjectId, pageId = projects.activePage.id
  detailController = new AbortController(); applying.value = item.id
  try {
    const template = await getTemplate(item.id, detailController.signal)
    if (!mounted) return
    if (projects.activeProjectId !== projectId || projects.activePage.id !== pageId) throw new Error('当前项目或页面已切换，请重新选择模板')
    grid.createPageFromTemplate(template.name, template.canvas_json, projectId)
    ElMessage.success('已从模板创建新页面'); emit('applied')
  } catch (e) { if (mounted) ElMessage.error(e.message) }
  finally { applying.value = '' }
}
onMounted(load)
watch(templatesRevision, load)
onUnmounted(() => { mounted = false; controller?.abort(); detailController?.abort() })
</script>
<template>
  <div class="template-library">
    <p class="hint">当前账号的模板。点击后在当前项目创建新页面，保留原页面。</p>
    <button type="button" :disabled="loading" @click="load">刷新模板</button>
    <p v-if="loading" role="status">正在加载模板…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!loading && !items.length" class="hint">暂无模板。预览画布后，点击顶部“保存为模板”。</p>
    <div class="template-grid">
      <button v-for="item in items" :key="item.id" type="button" class="template-card" :disabled="!!applying" :aria-label="`使用模板${item.name}`" @click="apply(item)">
        <img :src="item.thumbnail_url" :alt="`${item.name}缩略图`" loading="lazy">
        <strong>{{ item.name }}</strong><span>{{ item.description }}</span>
        <small>{{ item.tags?.join(' · ') }}</small><small v-if="applying === item.id">正在创建页面…</small>
      </button>
    </div>
  </div>
</template>
<style scoped>
.template-library { padding: 0 4px; font-size: 12px; }
.hint { color: var(--text-muted); line-height: 1.6; }
.template-grid { display: grid; gap: 12px; margin-top: 12px; }
button { cursor: pointer; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 8px; font: inherit; }
button:disabled { opacity: .6; cursor: wait; }
.template-card { display: flex; flex-direction: column; gap: 6px; text-align: left; overflow-wrap: anywhere; }
.template-card:hover { border-color: var(--accent); }
img { width: 100%; aspect-ratio: 16/9; object-fit: contain; background: #eef0f4; }
small { color: var(--text-muted); }
</style>
