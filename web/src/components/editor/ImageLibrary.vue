<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ElDialog, ElMessage } from 'element-plus'
import { filterImageAssets } from '../../utils/imageAssets.js'
import { authState } from '../../utils/auth.js'

const collectionSlug = ref('')
const options = ref([])
const packs = computed(() => options.value.filter(item => item.kind === 'collection'))
const categories = computed(() => options.value.filter(item => item.kind === 'category'))
const editorMode = ref('')
const dialogTitle = computed(() => ({ collection: '新建套装', category: '新建用途分类', upload: '上传图片' })[editorMode.value])
const optionName = ref('')
const uploadCollection = ref('')
const uploadCategory = ref('')
const name = ref('')
const description = ref('')
const fileInput = ref(null)
const busy = ref(false)
const formError = ref('')
const category = ref('')
const query = ref('')
const collections = ref({})
const errors = ref([])
const loading = ref(false)
const preview = ref(null)
const previewOpen = ref(false)
const failedImages = ref(new Set())
let controller
const baseUrl = import.meta.env.BASE_URL
const current = computed(() => collections.value[collectionSlug.value])
const assets = computed(() => current.value?.assets || [])
const filtered = computed(() => filterImageAssets(assets.value, category.value, query.value))
const imageUrl = asset => asset.url
const previewUrl = computed(() => preview.value ? preview.value.url : '')

function validImageUrl(value) {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password } catch { return false }
}

const api = `${baseUrl.replace(/\/?$/, '/')}api/`
async function request(path, init = {}) {
  const response = await fetch(api + path, init)
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error || `请求失败（${response.status}）`)
  return data
}
async function loadCollections(refreshOptions = true) {
  controller?.abort()
  const pending = new AbortController()
  controller = pending
  loading.value = true
  errors.value = []
  try {
    if (refreshOptions) {
      const catalog = await request('collections/catalog', { signal: pending.signal })
      if (pending.signal.aborted) return
      if (!Array.isArray(catalog.options)) throw new Error('素材选项格式无效')
      options.value = catalog.options
      if (!packs.value.some(item => item.code === collectionSlug.value)) collectionSlug.value = packs.value[0]?.code || ''
    }
    const slug = collectionSlug.value
    if (!slug) return
    const data = await request(`collections/${slug}/images`, { signal: pending.signal })
    if (!Array.isArray(data.assets) || data.assets.some(asset => !validImageUrl(asset.url))) throw new Error('素材目录格式无效')
    if (!pending.signal.aborted) collections.value[slug] = data
  } catch (error) {
    if (!pending.signal.aborted) errors.value.push(error.message)
  } finally { if (!pending.signal.aborted) loading.value = false }
}
function switchCollection() { category.value = ''; failedImages.value = new Set(); loadCollections(false) }
function openEditor(mode) {
  optionName.value = ''; name.value = ''; description.value = ''; formError.value = ''
  uploadCollection.value = collectionSlug.value
  uploadCategory.value = category.value
  editorMode.value = mode
}
function closeEditor() { if (!busy.value) editorMode.value = '' }
async function submit(action) {
  if (busy.value) return
  busy.value = true
  formError.value = ''
  try {
    if (!authState.token) throw new Error('请先登录再添加共享素材')
    await action({ Authorization: `Bearer ${authState.token}` })
  } catch (error) { formError.value = error.message || '提交失败，请重试' }
  finally { busy.value = false }
}
function saveOption() {
  return submit(async headers => {
    if (!optionName.value.trim()) throw new Error('请输入名称')
    const option = await request('collections/catalog', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: editorMode.value, name: optionName.value.trim() }) })
    options.value.push(option)
    if (option.kind === 'collection') { collectionSlug.value = option.code; switchCollection() }
    else category.value = option.code
    editorMode.value = ''
  })
}
function upload() {
  return submit(async headers => {
    const file = fileInput.value?.files?.[0]
    if (!uploadCollection.value || !uploadCategory.value || !name.value.trim() || !description.value.trim() || !file) throw new Error('请选择套装、用途分类和图片，并填写名称和用途描述')
    if (file.size <= 0 || file.size > 8 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('请选择不超过 8 MB 的 PNG、JPEG 或 WebP 图片')
    const body = new FormData()
    for (const [key, value] of Object.entries({ category: uploadCategory.value, name: name.value.trim(), description: description.value.trim(), file })) body.append(key, value)
    await request(`collections/${uploadCollection.value}/images`, { method: 'POST', headers, body })
    collectionSlug.value = uploadCollection.value; category.value = uploadCategory.value; query.value = ''
    editorMode.value = ''
    ElMessage.success('图片已加入共享素材库')
    await loadCollections(false)
  })
}
function showPreview(asset) { preview.value = asset; previewOpen.value = true }
async function copyUrl() {
  try {
    await navigator.clipboard.writeText(previewUrl.value)
    previewOpen.value = false
    ElMessage.success('图片地址已复制，可粘贴到背景图片或轮播图片地址中')
  } catch { ElMessage.warning('复制失败，请手动复制下方的图片地址') }
}
onMounted(loadCollections)
onUnmounted(() => controller?.abort())
</script>

<template>
  <div class="image-library">
    <p class="hint">选择素材套装，点击图片查看大图和用途。</p>
    <div class="field"><label for="image-collection">素材套装</label>
      <div class="select-row">
        <select id="image-collection" v-model="collectionSlug" :disabled="busy || loading" @change="switchCollection">
          <option v-for="item in packs" :key="item.code" :value="item.code">{{ item.name }}</option>
        </select>
        <button class="add-option" type="button" title="新建套装" aria-label="新建套装" aria-haspopup="dialog" :disabled="busy || loading" @click="openEditor('collection')">+</button>
      </div>
    </div>
    <label class="field" for="image-search">搜索图片
      <input id="image-search" v-model="query" type="search" placeholder="名称、描述或关键词">
    </label>
    <div class="field"><label for="image-category">用途分类</label>
      <div class="select-row">
        <select id="image-category" v-model="category" :disabled="busy">
          <option value="">全部分类</option>
          <option v-for="item in categories" :key="item.code" :value="item.code">{{ item.name }}</option>
        </select>
        <button class="add-option" type="button" title="新建用途分类" aria-label="新建用途分类" aria-haspopup="dialog" :disabled="busy || loading" @click="openEditor('category')">+</button>
      </div>
    </div>
    <button class="upload-trigger" type="button" aria-haspopup="dialog" :disabled="busy || loading" @click="openEditor('upload')">上传图片</button>
    <ElDialog :model-value="!!editorMode" :title="dialogTitle" :width="editorMode === 'upload' ? '460px' : '340px'" append-to-body destroy-on-close class="asset-editor-dialog"
      :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" @update:model-value="!$event && closeEditor()">
      <form v-if="editorMode" @submit.prevent="editorMode === 'upload' ? upload() : saveOption()">
        <template v-if="editorMode === 'upload'">
          <label class="field">素材套装（必填）<select v-model="uploadCollection" required :disabled="busy"><option disabled value="">请选择套装</option><option v-for="item in packs" :key="item.code" :value="item.code">{{ item.name }}</option></select></label>
          <label class="field">用途分类（必填）<select v-model="uploadCategory" required :disabled="busy"><option disabled value="">请选择用途分类</option><option v-for="item in categories" :key="item.code" :value="item.code">{{ item.name }}</option></select></label>
          <label class="field">图片名称（必填）<input v-model.trim="name" required maxlength="120" :disabled="busy"></label>
          <label class="field">用途描述（必填）<textarea v-model.trim="description" required maxlength="500" :disabled="busy" placeholder="例如：浅色大屏标题底图，中间留白可叠加文字"></textarea></label>
          <label class="field">图片文件（必填）<input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" required :disabled="busy"></label>
          <p class="hint">支持 PNG、JPEG、WebP，最多 8 MB、2000 万像素。上传后其他用户也可使用。</p>
        </template>
        <label v-else class="field">{{ editorMode === 'collection' ? '套装名称' : '用途分类名称' }}（必填）<input v-model.trim="optionName" required maxlength="80" :disabled="busy"></label>
        <p v-if="formError" class="load-error" role="alert">{{ formError }}</p>
        <div class="dialog-actions">
          <button type="button" :disabled="busy" @click="closeEditor">取消</button>
          <button class="confirm" type="submit" :disabled="busy">{{ editorMode === 'upload' ? (busy ? '正在上传…' : '确认上传') : (busy ? '正在保存…' : '保存') }}</button>
        </div>
      </form>
    </ElDialog>
    <p v-if="loading" class="hint" role="status">正在加载素材目录…</p>
    <div v-if="errors.length" class="load-error" role="alert">
      <p>{{ errors.join('、') }}</p><button type="button" :disabled="loading || busy" @click="loadCollections()">重新加载</button>
    </div>
    <template v-if="current">
      <p class="hint" role="status">{{ filtered.length }} / {{ assets.length }} 张素材</p>
      <div v-if="filtered.length" class="image-grid">
        <button v-for="asset in filtered" :key="asset.id" type="button" class="asset-card"
          :title="asset.description" :aria-label="`预览${asset.name}`" @click="showPreview(asset)">
          <span class="thumbnail checkerboard">
            <span v-if="failedImages.has(asset.id)" class="hint">图片加载失败</span>
            <img v-else :src="imageUrl(asset)" alt="" loading="lazy" decoding="async" :draggable="false" @error="failedImages.add(asset.id)">
          </span>
          <span class="asset-name">{{ asset.name }}</span>
          <span class="dimensions">{{ asset.width }} × {{ asset.height }}</span>
        </button>
      </div>
      <p v-else class="hint empty">{{ assets.length ? '没有匹配的图片，试试其他分类或关键词。' : '套装中还没有图片，可上传第一张素材。' }}</p>
    </template>
    <ElDialog v-model="previewOpen" :title="preview?.name || '图片预览'" width="720px" append-to-body class="asset-preview-dialog">
      <template v-if="preview">
        <div class="large-preview checkerboard"><img :src="imageUrl(preview)" :alt="preview.name"></div>
        <p>{{ preview.description }}</p>
        <p class="hint">原图尺寸：{{ preview.width }} × {{ preview.height }} px</p>
        <p v-if="preview.hasEmbeddedText" class="hint">图片内已包含文字或符号：{{ preview.embeddedText }}</p>
        <label class="field" for="asset-preview-url">图片地址<input id="asset-preview-url" readonly :value="previewUrl" @focus="$event.target.select()"></label>
        <p class="hint">可将图片地址用于组件背景、轮播图等图片配置。</p>
      </template>
      <template #footer><button class="copy-button" type="button" @click="copyUrl">复制图片地址</button></template>
    </ElDialog>
  </div>
</template>

<style scoped>
.image-library { padding: 0 4px; }
.hint { color: var(--text-muted); font-size: 12px; line-height: 1.6; }
.field { display: flex; flex-direction: column; gap: 6px; margin: 12px 0; font-size: 12px; color: var(--text); }
input, select, textarea { width: 100%; min-width: 0; box-sizing: border-box; padding: 8px; border: 1px solid var(--border); border-radius: 5px; background: var(--surface); color: var(--text); font: inherit; }
.select-row { display: flex; align-items: center; gap: 6px; }
.select-row select { flex: 1; }
.add-option, .upload-trigger, .dialog-actions button { border: 1px solid var(--border); background: var(--surface); }
button.add-option { display: grid; place-items: center; flex: 0 0 24px; height: 24px; padding: 0; border-radius: 50%; font-size: 16px; line-height: 1; }
button.upload-trigger { padding: 3px 16px; border-radius: 5px; font-size: 12px; line-height: 18px; }
.add-option:hover:not(:disabled), .upload-trigger:hover:not(:disabled), .dialog-actions .confirm { color: var(--accent); border-color: var(--accent); background: var(--accent-bg); }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.dialog-actions button { border-radius: 5px; padding: 5px 12px; }
:global(.asset-editor-dialog) { max-width: calc(100vw - 32px); max-height: 85vh; overflow-y: auto; }
.image-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
button { font: inherit; color: var(--text); cursor: pointer; }
button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.asset-card { min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 6px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); text-align: left; }
.asset-card:hover { border-color: var(--accent); }
.checkerboard { background-color: #e2e6ec; background-image: conic-gradient(#b8c1cd 25%, transparent 0 50%, #b8c1cd 0 75%, transparent 0); background-size: 16px 16px; }
.thumbnail { display: grid; place-items: center; width: 100%; height: 78px; overflow: hidden; border-radius: 3px; }
.thumbnail img { width: 100%; height: 100%; object-fit: contain; }
.asset-name { font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
.dimensions { color: var(--text-muted); font-size: 10px; }
.empty { padding: 24px 0; text-align: center; }
.load-error { font-size: 12px; color: var(--el-color-danger); }
.large-preview { display: grid; place-items: center; height: min(48vh, 400px); }
.large-preview img { display: block; max-width: 100%; max-height: min(48vh, 400px); object-fit: contain; }
.copy-button { padding: 8px 14px; background: var(--accent-bg); color: var(--accent); border: 1px solid var(--accent); border-radius: 5px; }
:global(.asset-preview-dialog) { max-width: calc(100vw - 32px); }
</style>
