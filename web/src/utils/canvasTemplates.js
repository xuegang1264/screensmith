import { componentCatalog, createComponentModule } from '../components/widgets/catalog.js'
import { getWidgetFields, normalizeWidgetSettings } from './widgetSettings.js'
import { isBasicKind, normalizeBasicAppearance } from './basicAppearance.js'
import { validWidgetValue } from '../components/widgets/custom/elementPlusCatalog.js'
import { normalizeGroups } from './canvasGroups.js'

const copy = value => JSON.parse(JSON.stringify(value))
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
function assertSafe(value, depth = 0) {
  if (depth > 40) throw new Error('模板数据嵌套过深')
  if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('模板包含不安全的字段')
    assertSafe(child, depth + 1)
  }
}

// 将服务端 JSON 转成当前版本支持的组件；禁止把任意 renderer/DOM 样式带入画布。
export function validateTemplateDocument(input) {
  const raw = typeof input === 'string' ? input : JSON.stringify(input)
  if (!raw || new TextEncoder().encode(raw).length > 8 * 1024 * 1024) throw new Error('模板 JSON 最大 8MB')
  const doc = JSON.parse(raw)
  assertSafe(doc)
  if (doc?.version !== 1 || !Array.isArray(doc.modules) || doc.modules.length > 1000 || !Array.isArray(doc.groups) || doc.groups.length > 1000) throw new Error('模板格式无效')
  const ids = new Set()
  const modules = doc.modules.map(source => {
    const definition = componentCatalog.find(item => item.type === source.componentType)
    const l = source.layout
    if (!definition || typeof source.instanceId !== 'string' || !source.instanceId || ids.has(source.instanceId) || !l ||
      !['x', 'y', 'w', 'h'].every(k => Number.isFinite(l[k])) || l.x < 0 || l.y < 0 || l.w < .1 || l.h < .1 || l.x + l.w > 60.001 || l.y + l.h > 100.001 ||
      (l.rotation !== undefined && !Number.isFinite(l.rotation)) || source.children?.length !== 1) throw new Error('模板包含不支持的组件或无效坐标')
    ids.add(source.instanceId)
    const module = createComponentModule(source.componentType, { x: l.x, y: l.y }, 1)
    if (source.children[0].stableKey !== module.children[0].stableKey) throw new Error('模板组件渲染器不匹配')
    const props = source.children[0].props
    if (!props || typeof props !== 'object' || Array.isArray(props)) throw new Error('模板组件属性无效')
    let nextProps
    if (isBasicKind(source.componentType)) {
      if (props.kind !== source.componentType || (props.text !== undefined && typeof props.text !== 'string')) throw new Error('基础组件内容无效')
      const patch = { ...props }; delete patch.kind; delete patch.text
      // 工厂为所有基础组件保存默认字号；无文字的图形保留这个无害旧字段。
      if (!['text', 'button', 'region'].includes(source.componentType)) delete patch.fontSize
      const normalized = normalizeBasicAppearance(source.componentType, patch)
      if (!normalized) throw new Error('基础组件样式校验失败')
      nextProps = { ...module.children[0].props, ...normalized, text: props.text ?? '' }
    } else {
      const current = { ...definition.defaultProps, ...props }
      const fieldList = [...getWidgetFields(source.componentType, { ...current, chartType: 'line' }), ...getWidgetFields(source.componentType, { ...current, chartType: 'bar' })]
      const fields = new Set(fieldList.map(f => f.key))
      const numericText = {}
      const patch = {}
      for (const [key, value] of Object.entries(props)) {
        if (fields.has(key)) {
          const field = fieldList.find(f => f.key === key)
          if (field.type === 'text' && typeof value === 'number' && Number.isFinite(value)) { patch[key] = String(value); numericText[key] = value }
          else patch[key] = value
        }
        else if (!['labels', 'values', 'modelValue'].includes(key)) throw new Error(`模板属性不受支持：${key}`)
      }
      if (['trend-chart', 'bar-chart'].includes(source.componentType)) {
        if (!Array.isArray(props.labels) || !Array.isArray(props.values) || props.labels.length !== props.values.length) throw new Error('图表数据无效')
        patch.dataPoints = props.labels.map((label, i) => ({ label, value: props.values[i] }))
      }
      const normalized = normalizeWidgetSettings(source.componentType, current, patch)
      if (!normalized) throw new Error(`组件配置校验失败：${source.name || source.componentType}`)
      nextProps = { ...definition.defaultProps, ...normalized, ...numericText }
      if (props.modelValue !== undefined) {
        if (!validWidgetValue(source.componentType, props.modelValue, nextProps)) throw new Error('控件当前值无效')
        nextProps.modelValue = props.modelValue
      }
    }
    module.instanceId = source.instanceId
    module.name = typeof source.name === 'string' ? source.name.slice(0, 80) : module.name
    module.layout = { x: l.x, y: l.y, w: l.w, h: l.h, rotation: l.rotation ?? 0, draggable: l.draggable !== false, resizable: l.resizable !== false }
    for (const key of ['semanticRole', 'layoutSectionId']) if (typeof source[key] === 'string') module[key] = source[key].slice(0, 200)
    module.children[0].instanceId = `${module.instanceId}-content`
    module.children[0].parentInstanceId = module.instanceId
    module.children[0].props = nextProps
    return module
  })
  return { version: 1, modules, groups: normalizeGroups(doc.groups, modules),
    viewport: doc.viewport && Number.isFinite(doc.viewport.width) && Number.isFinite(doc.viewport.height) ? copy(doc.viewport) : undefined }
}

export function instantiateTemplate(input) {
  const doc = validateTemplateDocument(input)
  const moduleIds = new Map(doc.modules.map(m => [m.instanceId, newId()]))
  const groupIds = new Map(doc.groups.map(g => [g.id, newId()]))
  for (const module of doc.modules) {
    module.instanceId = moduleIds.get(module.instanceId)
    if (module.layoutSectionId) module.layoutSectionId = moduleIds.get(module.layoutSectionId)
    module.children[0].instanceId = `${module.instanceId}-content`
    module.children[0].parentInstanceId = module.instanceId
  }
  for (const group of doc.groups) {
    group.id = groupIds.get(group.id)
    group.anchorId = moduleIds.get(group.anchorId) || null
    if (group.parentId) group.parentId = groupIds.get(group.parentId)
    group.members.forEach(member => { member.elementId = moduleIds.get(member.elementId) })
  }
  return doc
}
