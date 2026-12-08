import { createComponentModule } from '../components/widgets/catalog.js'
import { createGroupId } from './canvasGroups.js'

export const metricArrangements = ['classic', 'stacked', 'icon-left', 'icon-right', 'icon-top']
export const metricParts = ['background', 'icon', 'value', 'unit', 'title', 'note']
const labels = { background: '背景', icon: '图标', value: '数值', unit: '单位', title: '指标名称', note: '说明' }

// 排列只是基础元素的初始几何，不创建第二套专用渲染器。
export function arrangeMetricElements(group, modules, mode) {
  if (!metricArrangements.includes(mode)) return false
  const parts = Object.fromEntries(group.members.map(m => [m.part, modules.find(el => el.instanceId === m.elementId)]))
  if (metricParts.some(key => !parts[key])) return false
  const frame = parts.background.layout
  // 整组旋转后仍允许自由编辑；重新排列要求先恢复背景角度，避免错误的轴向投影。
  if (frame.rotation || frame.w < 1 || frame.h < 1) return false
  const box = (key, x, y, w, h, visible = true) => {
    const module = parts[key]
    Object.assign(module.layout, { x: frame.x + frame.w * x, y: frame.y + frame.h * y,
      w: Math.max(.1, frame.w * w), h: Math.max(.1, frame.h * h), rotation: key === 'icon' ? module.layout.rotation || 0 : 0 })
    // 隐藏使用透明度而非删除成员，切换排列不会丢失内容或样式。
    module.children[0].props.opacity = visible ? (group.hiddenOpacities?.[key] ?? module.children[0].props.opacity ?? 1) : 0
  }
  group.hiddenOpacities ??= {}
  for (const key of ['icon', 'title', 'note']) if (parts[key].children[0].props.opacity !== 0) group.hiddenOpacities[key] = parts[key].children[0].props.opacity ?? 1
  const icon = mode.startsWith('icon-'), top = mode === 'icon-top', right = mode === 'icon-right'
  const x = icon && !top && !right ? .28 : .06
  const width = icon && !top ? .66 : .88
  box('icon', top ? .4 : right ? .76 : .06, top ? .05 : .25, top ? .2 : .18, top ? .28 : .5, icon)
  box('value', x, top ? .3 : .12, width * .72, .45)
  box('unit', x + width * .74, top ? .42 : .27, width * .24, .3)
  box('title', x, top ? .74 : .62, width, .25, mode !== 'classic')
  box('note', x, .62, width, .25, mode === 'classic')
  group.templateKey = `metric-composition:${mode}`
  return true
}

export function createMetricComposition(layout, props = {}, viewport) {
  const mode = metricArrangements.includes(props.metricLayout) ? props.metricLayout : 'icon-left'
  const modules = metricParts.map((part, index) => {
    const module = createComponentModule(part === 'background' ? 'rectangle' : part === 'icon' ? 'image' : 'text', { x: layout.x, y: layout.y }, index + 1, viewport)
    module.name = labels[part]
    module.semanticRole = `metric-${part}`
    const p = module.children[0].props
    if (part === 'background') Object.assign(p, { fill: props.backgroundColor || 'transparent', borderRadius: 8,
      backgroundGradient: props.backgroundGradient || '', backgroundImage: props.backgroundImage || '', backgroundSize: props.backgroundSize || 'cover', backgroundOpacity: props.backgroundOpacity ?? 1,
      backgroundPosition: props.backgroundPosition || 'center', backgroundRepeat: props.backgroundRepeat || 'no-repeat' })
    else if (part === 'icon') Object.assign(p, { imageSource: props.iconSource || '', imageAlt: `${props.title || '指标'}图标`, imageFit: props.iconFit || 'contain', color: props.iconColor || '#22b8cf', opacity: props.iconOpacity ?? 1 })
    else {
      Object.assign(p, { text: String(props[part] ?? ({ value: '1,280', unit: '个', title: '指标名称', note: '较昨日增长 12%' })[part]),
        color: part === 'value' ? '#22b8cf' : '#64748b', fontSize: part === 'value' ? 32 : 14, fontWeight: part === 'value' ? '600' : '400', lineHeight: part === 'value' ? 1 : 1.4, padding: 0 })
      for (const suffix of ['FontFamily', 'FontSize', 'FontWeight', 'Color', 'LetterSpacing', 'LineHeight', 'FontStyle', 'Opacity']) {
        const value = props[`${part}${suffix}`]
        if (value !== '' && value !== undefined) p[suffix[0].toLowerCase() + suffix.slice(1)] = value
      }
      if (props.metricTextAlign) p.textAlign = props.metricTextAlign
    }
    return module
  })
  Object.assign(modules[0].layout, layout, { rotation: 0 })
  const group = { id: createGroupId(), name: props.title || '组合指标卡', semanticRole: 'metric-composition', anchorId: modules[0].instanceId,
    description: '由基础元素组成；双击进入内部，可分别编辑图标、数值、单位、名称和背景。',
    members: modules.map((module, i) => ({ elementId: module.instanceId, part: metricParts[i], role: i === 0 ? 'background' : metricParts[i] === 'title' ? 'title' : 'content' })) }
  arrangeMetricElements(group, modules, mode)
  modules[1].layout.rotation = props.iconRotation || 0
  return { modules, group }
}
