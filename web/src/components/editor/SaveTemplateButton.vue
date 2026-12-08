<script setup>
import { onUnmounted, ref } from 'vue'
import { ElDialog, ElMessage } from 'element-plus'
import { useGridStore } from '../../stores/gridStore.js'
import { useProjectStore } from '../../stores/projectStore.js'
import { captureCanvas } from '../../utils/captureCanvas.js'
import { saveTemplate } from '../../utils/templates.js'
const props = defineProps({ preview: Boolean })
const grid = useGridStore(), projects = useProjectStore()
const open = ref(false), busy = ref(false), capturing = ref(false)
const name = ref(''), description = ref(''), tags = ref(''), error = ref(''), captureError = ref(''), imageUrl = ref(''), sourceName = ref('')
let documentSnapshot, thumbnail, alive = true
function setThumbnail(blob) {
  if (!alive) return
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
  thumbnail = blob; imageUrl.value = blob ? URL.createObjectURL(blob) : ''
}
async function prepare() {
  if (!props.preview || busy.value || capturing.value) return
  capturing.value = true; error.value = ''; captureError.value = ''
  try {
    const projectId = projects.activeProjectId, pageId = projects.activePage.id
    const fingerprint = JSON.stringify(projects.activePage)
    documentSnapshot = grid.exportTemplateDocument()
    sourceName.value = projects.activePage.name
    name.value = `${sourceName.value} 模板`.slice(0, 80); description.value = ''; tags.value = ''
    setThumbnail(null)
    try { setThumbnail(await captureCanvas(document.querySelector('.canvas-stage'))) }
    catch { captureError.value = '自动截图失败（可能存在跨域图片或浏览器限制），请上传当前预览画布的截图。' }
    if (!alive) return
    if (!props.preview || projects.activeProjectId !== projectId || projects.activePage.id !== pageId || JSON.stringify(projects.activePage) !== fingerprint) throw new Error('截图期间画布已变化，请重新预览并保存')
    open.value = true
  } catch (e) { if (alive) ElMessage.error(e.message) }
  finally { capturing.value = false }
}
function upload(event) {
  const file = event.target.files?.[0]; event.target.value = ''
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) { error.value = '请选择不超过5MB的 PNG/JPEG/WebP 图片'; return }
  setThumbnail(file); error.value = ''
}
async function save() {
  if (busy.value) return
  const labels = [...new Set(tags.value.split(/[,，]/).map(t => t.trim()).filter(Boolean))]
  if (!name.value.trim() || [...name.value.trim()].length > 80 || [...description.value].length > 2000 || labels.length > 10 || labels.some(t => [...t].length > 30) || !thumbnail) {
    error.value = '请填写1–80字名称、最多2000字描述、最多10个标签（每个30字），并提供缩略图'; return
  }
  busy.value = true; error.value = ''
  try {
    await saveTemplate({ name: name.value, description: description.value, tags: labels, document: documentSnapshot, thumbnail })
    if (alive) { open.value = false; ElMessage.success('模板已保存，可在侧边栏模板菜单使用') }
  } catch (e) { if (alive) error.value = e.message }
  finally { busy.value = false }
}
onUnmounted(() => { alive = false; if (imageUrl.value) URL.revokeObjectURL(imageUrl.value) })
</script>
<template>
  <button type="button" class="save-template-button" :disabled="!preview || capturing || busy" :title="preview ? '保存当前预览画布为模板' : '请先预览画布'" @click="prepare">{{ capturing ? '生成缩略图…' : '保存为模板' }}</button>
  <ElDialog v-model="open" title="保存为模板" width="480px" append-to-body :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy">
    <form class="template-form" @submit.prevent="save">
      <p>保存“{{ sourceName }}”的当前快照，不修改原页面。</p>
      <label>模板名称<input v-model="name" maxlength="80" :disabled="busy" required></label>
      <label>描述<textarea v-model="description" maxlength="2000" rows="3" :disabled="busy" /></label>
      <label>标签<input v-model="tags" placeholder="农业，蓝色，监控（最多10个）" :disabled="busy"></label>
      <img v-if="imageUrl" :src="imageUrl" alt="模板缩略图预览">
      <p v-if="captureError" role="status">{{ captureError }}</p>
      <label>替换缩略图<input type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy" @change="upload"></label>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="actions"><button type="button" :disabled="busy" @click="open = false">取消</button><button type="submit" :disabled="busy || !imageUrl">{{ busy ? '正在保存…' : '保存模板' }}</button></div>
    </form>
  </ElDialog>
</template>
<style scoped>
.save-template-button { white-space: nowrap; font: inherit; color: var(--text); border: 1px solid var(--border); border-radius: 4px; background: var(--surface); height: 32px; padding: 0 10px; cursor: pointer; }
.save-template-button:disabled { opacity: .4; cursor: default; }
.template-form { display: grid; gap: 12px; font-size: 13px; }
label { display: grid; gap: 6px; }
input, textarea { padding: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 4px; font: inherit; }
img { width: 100%; max-height: 230px; object-fit: contain; background: #eef0f4; }
.actions { display: flex; justify-content: end; gap: 10px; }
.actions button { padding: 8px 14px; cursor: pointer; }
[role="alert"] { color: var(--el-color-danger); }
</style>
