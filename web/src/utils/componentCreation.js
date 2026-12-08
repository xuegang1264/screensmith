import { componentCatalog, createComponentModule, editableTextTypes } from '../components/widgets/catalog.js'
import { isBasicKind, normalizeBasicAppearance } from './basicAppearance.js'
import { normalizeWidgetSettings } from './widgetSettings.js'
import { createComposition } from './compositions.js'
import { createMetricComposition } from './metricComposition.js'
import { validateTemplateDocument } from './canvasTemplates.js'

const object = value => value && Object.getPrototypeOf(value) === Object.prototype
// 纯预检：不修改画布，所有属性继续复用 Web 的白名单和模板校验。
export function prepareComponentAddition(patch, viewport) {
  if (!object(patch) || Object.keys(patch).some(key => !['componentType', 'layout', 'name', 'style', 'settings'].includes(key))) throw new Error('新增组件参数无效')
  const { componentType: type, layout, style = {}, settings = {} } = patch
  const definition = componentCatalog.find(item => item.type === type)
  if (!definition || !object(layout) || !object(style) || !object(settings)) throw new Error('组件类型、布局或属性无效')
  if (Object.keys(layout).some(key => !['x', 'y', 'w', 'h'].includes(key)) || !['x', 'y', 'w', 'h'].every(key => Number.isFinite(layout[key])) || layout.x < 0 || layout.y < 0 || layout.w < .1 || layout.h < .1 || layout.x + layout.w > 60 || layout.y + layout.h > 100) throw new Error('新增组件必须位于 60×100 画布范围内')
  if (patch.name !== undefined && (typeof patch.name !== 'string' || !patch.name.trim() || patch.name.length > 80)) throw new Error('组件名称须为1–80字')
  const frame = { ...layout, draggable: true, resizable: true }
  let source, content
  if (isBasicKind(type)) {
    const normalized = normalizeBasicAppearance(type, style)
    if (!normalized || Object.keys(settings).some(key => key !== 'text') || (Object.keys(settings).length && (!editableTextTypes.includes(type) || typeof settings.text !== 'string' || settings.text.length > 10000))) throw new Error('新增基础组件样式或文字无效，请按组件能力设置')
    const module = createComponentModule(type, layout, 1, viewport)
    module.layout = frame
    Object.assign(module.children[0].props, normalized, settings)
    content = { modules: [module], groups: [] }
  } else {
    source = normalizeWidgetSettings(type, definition.defaultProps, { ...settings, ...style })
    if (!source) throw new Error('新增组件属性不符合能力定义')
    source = { ...definition.defaultProps, ...source }
    if (type === 'metric-card') {
      if (layout.w < 1 || layout.h < 1) throw new Error('组合组件宽高至少为1')
      const composed = createMetricComposition(frame, source, viewport)
      if (!composed) throw new Error('指标卡组合生成失败')
      content = { modules: composed.modules, groups: [composed.group] }
    } else if (['composition', 'interactive-container'].includes(definition.creationMode)) {
      const composed = createComposition(type, frame, source, viewport)
      if (!composed) throw new Error('组合组件生成失败，请增大宽高')
      content = { modules: composed.modules, groups: [composed.group] }
    } else {
      const module = createComponentModule(type, layout, 1, viewport)
      module.layout = frame
      Object.assign(module.children[0].props, source)
      content = { modules: [module], groups: [] }
    }
  }
  content.modules[0].name = patch.name || definition.label
  if (content.groups.length) content.groups[0].name = patch.name || definition.label
  if (type === 'region') content.groups.push({ id: globalThis.crypto.randomUUID(), name: content.modules[0].name, anchorId: content.modules[0].instanceId, members: [{ elementId: content.modules[0].instanceId, role: 'background' }] })
  return validateTemplateDocument({ version: 1, ...content })
}
