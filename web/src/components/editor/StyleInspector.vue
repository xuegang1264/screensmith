<script setup>
import { computed, watch } from 'vue'
import { ElColorPicker, ElMessage, ElMessageBox } from 'element-plus'
import { useGridStore } from '../../stores/gridStore.js'
import { useProjectStore } from '../../stores/projectStore.js'
import { editableTextTypes } from '../widgets/catalog.js'
import { editModuleText } from './editModuleText.js'
import ComponentLayoutSettings from './ComponentLayoutSettings.vue'
import WidgetSettings from './WidgetSettings.vue'
import BackgroundSettings from './BackgroundSettings.vue'
import { widgetSettings } from '../../utils/widgetSettings.js'
import { getBasicAppearance, hasTextAppearance, isBasicKind } from '../../utils/basicAppearance.js'

const grid = useGridStore()
const projects = useProjectStore()
const target = computed(() => grid.selectedIds.length === 1 && isBasicKind(grid.selectedModule?.componentType)
  && grid.selectedModule?.children?.[0]?.stableKey === 'BasicElement' ? grid.selectedModule : null)
const widgetTarget = computed(() => grid.selectedIds.length === 1 && widgetSettings[grid.selectedModule?.componentType] ? grid.selectedModule : null)
const selectionTitle = computed(() => grid.selectedIds.length > 1 ? `已选 ${grid.selectedIds.length} 个组件` : grid.selectedModule?.name || '')
const layers = computed(() => grid.modules.filter(module => module.semanticRole !== 'page-background').reverse())
const layerDragType = 'application/x-editor-layer'
const values = computed(() => getBasicAppearance(target.value?.componentType, target.value?.children[0].props))
const isLine = computed(() => target.value?.componentType === 'line')
const hasText = computed(() => hasTextAppearance(target.value?.componentType))
const pageBackground = computed(() => grid.modules.find(module => module.semanticRole === 'page-background'))
const props = defineProps({ visible: { type: Boolean, default: true } })
const emit = defineEmits(['update:visible'])
function closeInspector() { emit('update:visible', false) }
let uploadRequest = 0
watch(() => [target.value?.instanceId, values.value.backgroundImage, values.value.imageSource], () => {
  uploadRequest++
}, { immediate: true })

function update(key, value) {
  if (!target.value) return false
  const success = grid.updateBasicStyle(target.value.instanceId, { [key]: value })
  if (!success) ElMessage.warning('该样式值无效，请检查后重试')
  return success
}
function numberChange(key, event, percent = false) {
  const raw = event.target.value.trim()
  if (!raw || !update(key, Number(raw) / (percent ? 100 : 1))) {
    event.target.value = values.value[key] * (percent ? 100 : 1)
  }
}
function changeText(event) {
  if (!grid.updateText(target.value.instanceId, event.target.value)) {
    ElMessage.warning('此文字由数据计算，无法直接修改')
    event.target.value = target.value.children[0].props.text
  }
}
function colorChange(key, value) { update(key, value || (key === 'color' ? 'inherit' : 'transparent')) }
function pickerValue(value) { return ['inherit', 'transparent'].includes(value) ? null : value }
async function uploadImage(event, key = 'backgroundImage') {
  const input = event.target
  const file = input.files?.[0]
  input.value = ''
  if (!file || !target.value) return
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
    ElMessage.warning('请选择 PNG、JPEG、WebP 或 GIF 图片')
    return
  }
  if (file.size > 2 * 1024 * 1024) { ElMessage.warning('本地图片不能超过 2MB'); return }
  const request = ++uploadRequest
  const pageId = projects.activePage.id
  const moduleId = target.value.instanceId
  try {
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = () => reject(new Error('图片读取失败'))
      reader.readAsDataURL(file)
    })
    // 读取过程中切换了页面、组件或图片时，丢弃旧结果。
    if (request !== uploadRequest || projects.activePage.id !== pageId || target.value?.instanceId !== moduleId) return
    if (!grid.updateBasicStyle(moduleId, { [key]: source })) ElMessage.error('图片格式无效')
  } catch { ElMessage.error('图片读取失败，请重新选择') }
}
</script>

<template>
  <aside v-show="props.visible" id="style-inspector-panel" class="style-inspector" aria-label="组件样式面板" @keydown.stop @keydown.esc.prevent="closeInspector()">
    <header data-floating-handle title="拖动标题栏移动面板，拖动右下角调整宽高"><h2>样式</h2><span v-if="selectionTitle" :title="selectionTitle">{{ selectionTitle }}</span></header>
    <div v-if="grid.selectedIds.length" class="selection-actions" aria-label="选中组件操作">
      <button v-if="grid.selectedIds.length === 1 && editableTextTypes.includes(grid.selectedModule?.componentType)" type="button"
        @click="editModuleText(grid.selectedModule, grid, ElMessageBox)">编辑文字</button>
      <button class="delete-selection" type="button" @click="grid.removeModules(grid.selectedIds)">删除</button>
    </div>
    <details v-if="layers.length" class="module-list">
      <summary>图层（从上到下，拖动排序）</summary>
      <button v-for="layer in layers" :key="layer.instanceId" type="button" draggable="true"
        :aria-pressed="grid.selectedIds.includes(layer.instanceId)" @click="grid.selectCanvasModule(layer.instanceId)"
        @dragstart="$event.dataTransfer.setData(layerDragType, layer.instanceId)"
        @dragover="$event.dataTransfer.types.includes(layerDragType) && $event.preventDefault()"
        @drop.prevent="grid.moveLayerTo($event.dataTransfer.getData(layerDragType), layer.instanceId)">{{ layer.name }}</button>
    </details>
    <button v-if="pageBackground" class="background-button" type="button" @click="grid.selectModule(pageBackground.instanceId)">选择页面背景</button>
    <ComponentLayoutSettings v-if="grid.selectedIds.length === 1 && grid.selectedModule" :module="grid.selectedModule" />
    <WidgetSettings v-if="widgetTarget" :key="widgetTarget.instanceId" :module="widgetTarget" />
    <p v-else-if="!target" class="inspector-empty">{{ grid.selectedIds.length > 1 ? '请单独选中一个组件来设置属性' : grid.selectedModule ? '当前组件尚未定义可编辑设置' : '选中画布中的组件来设置样式和内容' }}</p>
    <div v-else :key="target.instanceId" class="inspector-fields">
      <fieldset>
        <legend>{{ isLine ? '线条' : '边框' }}</legend>
        <div class="field"><label for="style-stroke">颜色</label><ElColorPicker id="style-stroke" :model-value="pickerValue(values.stroke)" show-alpha @change="colorChange('stroke', $event)" /></div>
        <div class="field"><label for="style-border-width">粗细（px）</label><input id="style-border-width" type="number" min="0" max="40" :value="values.borderWidth" @change="numberChange('borderWidth', $event)"></div>
        <div class="field"><label for="style-border-type">线型</label><select id="style-border-type" :value="values.borderStyle" @change="update('borderStyle', $event.target.value)"><option value="solid">实线</option><option value="dashed">虚线</option><option value="dotted">点线</option><option value="none">无</option></select></div>
        <div v-if="!isLine && target.componentType !== 'circle'" class="field"><label for="style-radius">圆角（px）</label><input id="style-radius" type="number" min="0" max="500" :value="values.borderRadius" @change="numberChange('borderRadius', $event)"></div>
      </fieldset>
      <BackgroundSettings :values="values" :identity="target.instanceId" @change="update" @upload="uploadImage" />
      <fieldset v-if="target.componentType === 'image'">
        <legend>图片</legend>
        <label class="stacked">上传图片<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" @change="uploadImage($event, 'imageSource')"></label>
        <div class="field"><label>占位图标颜色</label><ElColorPicker :model-value="pickerValue(values.color)" show-alpha @change="colorChange('color', $event)" /></div>
        <label class="stacked">图片地址<input :value="values.imageSource" placeholder="HTTP(S) 图片地址" @change="update('imageSource', $event.target.value)"></label>
        <label class="stacked">缺图占位文字<input :value="values.imagePlaceholder" @change="update('imagePlaceholder', $event.target.value)"></label>
        <label class="stacked">图片说明<input :value="values.imageAlt" @change="update('imageAlt', $event.target.value)"></label>
        <label class="stacked">图片适配<select :value="values.imageFit" @change="update('imageFit', $event.target.value)"><option value="contain">完整显示</option><option value="cover">填满裁剪</option><option value="fill">拉伸填满</option></select></label>
      </fieldset>
      <fieldset v-if="hasText">
        <legend>文字</legend>
        <label class="stacked">内容<input :value="target.children[0].props.text" @change="changeText"></label>
        <div class="field"><label>字体</label><select :value="values.fontFamily" @change="update('fontFamily', $event.target.value)"><option v-for="font in ['system-ui', 'sans-serif', 'serif', 'monospace', 'Microsoft YaHei', 'PingFang SC']" :key="font" :value="font">{{ font }}</option></select></div>
        <div class="field"><label>字形</label><select :value="values.fontStyle" @change="update('fontStyle', $event.target.value)"><option value="normal">正常</option><option value="italic">斜体</option></select></div>
        <div class="field"><label>行高（倍数）</label><input type="number" min="0.5" max="5" step="0.1" :value="values.lineHeight" @change="numberChange('lineHeight', $event)"></div>
        <div class="field"><label>内边距（px）</label><input type="number" min="0" max="100" :value="values.padding" @change="numberChange('padding', $event)"></div>
        <div class="field"><label for="style-text-color">颜色</label><ElColorPicker id="style-text-color" :model-value="pickerValue(values.color)" show-alpha @change="colorChange('color', $event)" /><button type="button" @click="update('color', 'inherit')">跟随主题</button></div>
        <div class="field"><label for="style-font-size">字号（px）</label><input id="style-font-size" type="number" min="8" max="200" :value="values.fontSize" @change="numberChange('fontSize', $event)"></div>
        <div v-if="target.componentType === 'text'" class="field"><label for="style-letter-spacing">字间距（px）</label><input id="style-letter-spacing" type="number" min="-20" max="100" step="0.5" :value="values.letterSpacing" @change="numberChange('letterSpacing', $event)"></div>
        <div class="field"><label for="style-font-weight">粗细</label><select id="style-font-weight" :value="values.fontWeight" @change="update('fontWeight', $event.target.value)"><option value="300">细体</option><option value="400">常规</option><option value="500">中等</option><option value="600">半粗</option><option value="700">粗体</option><option value="800">特粗</option><option value="900">极粗</option></select></div>
        <div class="field"><label for="style-text-align">对齐</label><select id="style-text-align" :value="values.textAlign" @change="update('textAlign', $event.target.value)"><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select></div>
      </fieldset>
      <fieldset><legend>外观</legend><div class="field"><label for="style-opacity">整体不透明度（%）</label><input id="style-opacity" type="number" min="0" max="100" :value="Math.round(values.opacity * 100)" @change="numberChange('opacity', $event, true)"></div></fieldset>
    </div>
  </aside>
</template>

<style scoped>
.style-inspector { position: relative; width: 280px; max-width: 40vw; height: 100%; min-height: 0; overflow-y: auto; box-sizing: border-box; padding: 16px; border-left: 1px solid var(--border); background: var(--surface); color: var(--text); font-size: 12px; }
header h2 { flex-shrink: 0; }
header { position: sticky; top: -16px; z-index: 1; background: var(--surface); display: flex; align-items: center; gap: 12px; padding-bottom: 16px; border-bottom: 1px solid var(--border-light); }
h2 { font-size: 14px; font-weight: 600; }
.selection-actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 0; border-bottom: 1px solid var(--border-light); }
.delete-selection:hover { color: var(--el-color-danger); }
.background-button { width: 100%; margin-top: 12px; }
.module-list button[aria-pressed="true"] { border-color: var(--accent); }
.module-list { margin-top: 12px; }
.module-list summary { cursor: pointer; margin-bottom: 6px; }
.module-list > button { display: block; width: 100%; text-align: left; margin-top: 5px; overflow-wrap: anywhere; }
header span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); }
.inspector-empty { padding-top: 20px; color: var(--text-muted); line-height: 1.8; }
fieldset { margin: 18px 0 0; padding: 0; border: none; min-width: 0; }
legend { margin-bottom: 12px; padding: 0; font-weight: 600; }
.field { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
.field label { margin-right: auto; }
input, select, button { font: inherit; color: var(--text); border: 1px solid var(--border); background: var(--surface); border-radius: 4px; box-sizing: border-box; }
input, select { padding: 5px 6px; min-width: 0; }
input[type=number] { width: 72px; }
select { max-width: 122px; }
button { padding: 5px 8px; cursor: pointer; }
button:hover { border-color: var(--accent); }
button:disabled { opacity: 0.4; cursor: default; }
.stacked { display: flex; flex-direction: column; gap: 8px; margin: 12px 0; }
.stacked input { width: 100%; }
.image-actions { display: flex; gap: 8px; }
.hint { margin: 8px 0; font-size: 11px; line-height: 1.5; color: var(--text-muted); }
.image-preview { display: block; width: 100%; height: 80px; object-fit: contain; margin: 12px 0; border: 1px dashed #9ca3af; border-radius: 4px; }
</style>
