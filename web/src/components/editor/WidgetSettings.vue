<script setup>
import { computed, watch, onBeforeUnmount } from 'vue'
import { ElMessage } from 'element-plus'
import { useGridStore } from '../../stores/gridStore.js'
import { useProjectStore } from '../../stores/projectStore.js'
import { componentCatalog } from '../widgets/catalog.js'
import { getWidgetFields, getWidgetSections, getWidgetSettingValue } from '../../utils/widgetSettings.js'
import { isRankingProgressMember } from '../../utils/compositionSchema.js'
import ComponentCssEditor from './ComponentCssEditor.vue'
import ChartOptionEditor from './ChartOptionEditor.vue'
import WidgetSettingField from './WidgetSettingField.vue'
import BackgroundSettings from './BackgroundSettings.vue'
import { getElementStyleParts } from '../../utils/elementStyle.js'
import { widgetBackgroundDefaults } from '../../utils/widgetBackground.js'

const props = defineProps({ module: { type: Object, required: true } })
const grid = useGridStore()
const projects = useProjectStore()
const values = computed(() => ({ ...componentCatalog.find(item => item.type === props.module.componentType)?.defaultProps, ...props.module.children[0].props }))
const hasBackground = computed(() => getWidgetFields(props.module.componentType, values.value).some(field => field.key === 'backgroundColor'))
const backgroundValues = computed(() => ({ ...widgetBackgroundDefaults, ...values.value, fill: values.value.backgroundColor ?? 'transparent' }))
const rankingProgress = computed(() => {
  const owner = grid.getElementGroup(props.module.instanceId)
  return isRankingProgressMember(owner, owner?.members.find(member => member.elementId === props.module.instanceId))
})
const sections = computed(() => getWidgetSections(props.module.componentType, values.value).map(section => ({ ...section, fields: section.fields.filter(field => !Object.hasOwn(widgetBackgroundDefaults, field.key) && !(rankingProgress.value && ['value', 'total', 'unit'].includes(field.key))) })))
const styleParts = computed(() => getElementStyleParts(props.module.componentType))
const chartHeadings = { chartColor: '图表外观', showLabels: '标签、图例与提示', showXAxis: '坐标轴', gridLeft: '绘图区与交互' }
const rows = field => getWidgetSettingValue(values.value, field.key) || []
let revision = 0
watch(() => [props.module.instanceId, props.module.children[0].props], () => { revision++ }, { deep: true, flush: 'sync' })
watch(() => [grid.selectedId, grid.selectedIds.length, projects.activePage.id], () => { revision++ }, { flush: 'sync' })
onBeforeUnmount(() => { revision++ })
function apply(key, value, event, previous) {
  const success = grid.updateWidgetSettings(props.module.instanceId, { [key]: value })
  if (!success) {
    ElMessage.warning(key === 'customCss' ? 'CSS 未应用：请使用普通规则和允许的视觉属性；不支持全局规则、URL、嵌套及外框定位。' : '设置无效：请检查数值范围、图片地址，以及选项值或标识是否重复')
    if (event?.target) {
      event.target.value = previous ?? ''
      event.target.checked = !!previous
    }
  }
  return success
}
function editRow(field, index, key, value, event) {
  const next = rows(field).map(row => ({ ...row }))
  const previous = next[index][key]
  // 保持表格数值单元格的数字类型。
  next[index][key] = field.key === 'rows' && typeof previous === 'number' && String(value).trim() && Number.isFinite(Number(value)) ? Number(value) : value
  return apply(field.key, next, event, previous)
}
function addRow(field) {
  const initial = { ...field.initial }
  const uniqueKey = { options: 'value', panes: 'name', columns: 'prop' }[field.key]
  if (uniqueKey) {
    let number = 1
    while (rows(field).some(row => row[uniqueKey] === `${initial[uniqueKey]}_${number}`)) number++
    initial[uniqueKey] = `${initial[uniqueKey]}_${number}`
  }
  apply(field.key, [...rows(field), initial])
}
function removeRow(field, index) { apply(field.key, rows(field).filter((_, i) => i !== index)) }
function moveRow(field, index, direction) {
  const next = [...rows(field)]
  const other = index + direction
  if (other < 0 || other >= next.length) return
  ;[next[index], next[other]] = [next[other], next[index]]
  apply(field.key, next)
}
async function uploadImage(field, index, key, event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 2 * 1024 * 1024) {
    ElMessage.warning('请选择不超过 2MB 的 PNG、JPEG、WebP 或 GIF 图片')
    return
  }
  const request = ++revision
  const id = props.module.instanceId
  const page = projects.activePage.id
  try {
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
    if (revision !== request || grid.selectedIds.length !== 1 || grid.selectedId !== id || projects.activePage.id !== page || props.module.instanceId !== id) return
    if (index === null) apply(field.key, source)
    else editRow(field, index, key, source)
  } catch { ElMessage.error('图片读取失败，请重新选择') }
}
</script>
<template>
  <div class="widget-settings" aria-label="组件内容设置">
    <p class="hint">修改后同步到画布并自动保存，支持撤销重做。</p>
    <p v-if="rankingProgress" class="hint">进度由排行榜数据自动计算；此处可独立调整进度条样式。</p>
    <section v-for="section in sections" :key="section.key" class="settings-section" :aria-label="`${section.label}设置`">
      <h2>{{ section.label }}</h2>
      <p v-if="section.key === 'data'" class="hint">编辑当前组件的静态数据，支持撤销。</p>
      <p v-if="section.key === 'behavior'" class="hint">配置当前组件自身的交互行为。</p>
      <BackgroundSettings v-if="section.key === 'appearance' && hasBackground" :values="backgroundValues" :identity="module.instanceId" id-prefix="widget-background"
        @change="(key, value) => apply(key === 'fill' ? 'backgroundColor' : key, value)"
        @upload="uploadImage({ key: 'backgroundImage' }, null, null, $event)" />
      <template v-for="field in section.fields" :key="field.key">
        <h3 v-if="field.groupTitle">{{ field.groupTitle }}</h3>
        <h3 v-if="field.key === 'epTextColor'">组件精细样式（留空恢复默认）</h3>
        <p v-if="field.key === 'epControlHeight'" class="hint">输入框高度需配合上方布局高度设置，内容不会自动扩大画布组件。</p>
        <h3 v-if="chartHeadings[field.key]">{{ chartHeadings[field.key] }}</h3>
        <ComponentCssEditor v-if="field.type === 'css'" :model-value="values.customCss || ''" :identity="module.instanceId" :parts="styleParts" @apply="apply('customCss', $event)" />
        <ChartOptionEditor v-else-if="field.type === 'chart-json'" :model-value="values.advancedOption || {}" :chart-props="values" @apply="apply('advancedOption', $event)" />
        <fieldset v-else-if="field.type === 'list'">
          <legend>{{ field.label }}（{{ rows(field).length }}）</legend>
          <div v-for="(row, index) in rows(field)" :key="index" class="setting-row">
            <div class="row-actions"><span>第 {{ index + 1 }} 项</span>
              <button type="button" :disabled="index === 0" :aria-label="`${field.label}第${index + 1}项上移`" @click="moveRow(field, index, -1)">↑</button>
              <button type="button" :disabled="index === rows(field).length - 1" :aria-label="`${field.label}第${index + 1}项下移`" @click="moveRow(field, index, 1)">↓</button>
              <button type="button" :aria-label="`删除${field.label}第${index + 1}项`" @click="removeRow(field, index)">删除</button>
            </div>
            <WidgetSettingField v-for="child in field.fields" :id="`widget-${field.key}-${index}-${child.key}`" :key="child.key" :field="child" :value="row[child.key]"
              @change="(value, event) => editRow(field, index, child.key, value, event)" @upload="uploadImage(field, index, child.key, $event)" />
          </div>
          <p v-if="!rows(field).length" class="hint">暂无内容，点击下方按钮添加。</p>
          <button type="button" :disabled="rows(field).length >= 200 || (field.key === 'rows' && !field.fields.length)" :aria-label="`添加${field.label}`" @click="addRow(field)">+ 添加{{ field.label === '轮播内容' ? '轮播项' : field.label }}</button>
          <p v-if="field.key === 'slides'" class="hint">支持图片地址或本地图片（每张最多 2MB）。无图片时显示标题和说明。</p>
          <p v-if="field.key === 'columns'" class="hint">字段名使用英文字母、数字和下划线，首位不能为数字。删除列会移除对应单元格数据，可撤销。</p>
        </fieldset>
        <WidgetSettingField v-else :id="`widget-${field.key}`" :field="field" :value="values[field.key]"
          @change="(value, event) => apply(field.key, value, event, values[field.key])" @upload="uploadImage(field, null, null, $event)" />
      </template>
    </section>
  </div>
</template>
<style scoped>
h2 { margin: 16px 0 10px; font-size: 13px; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
h3 { margin: 18px 0 8px; font-size: 12px; padding-top: 12px; border-top: 1px solid var(--border); }
.widget-settings { padding-top: 8px; }
fieldset { margin: 16px 0; padding: 0; border: 0; min-width: 0; }
legend { margin-bottom: 8px; font-weight: 600; }
.setting-row { border: 1px solid var(--border); border-radius: 4px; padding: 8px; margin: 10px 0; }
.row-actions { display: flex; align-items: center; gap: 5px; }
.row-actions span { margin-right: auto; color: var(--text-muted); }
button { font: inherit; color: var(--text); border: 1px solid var(--border); background: var(--surface); border-radius: 4px; padding: 5px 7px; cursor: pointer; }
button:hover { border-color: var(--accent); }
button:disabled { opacity: .4; cursor: default; }
.hint { font-size: 11px; line-height: 1.6; color: var(--text-muted); }
</style>
