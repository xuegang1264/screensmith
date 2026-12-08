import { compositionPartPattern, normalizeComposition, normalizeCompositionLayout, safeCompositionKey } from './compositionSchema.js'
// 逻辑组合不改变 DOM 层级或组件的绝对坐标；成员只能属于一个组合。
export const createGroupId = () => globalThis.crypto?.randomUUID?.() ?? `group-${Date.now()}-${Math.random().toString(36).slice(2)}`
export const groupRoles = [
  { value: 'background', label: '背景' }, { value: 'title', label: '标题' },
  { value: 'content', label: '内容' }, { value: 'decoration', label: '装饰' },
]
export function inferGroupRole(module) {
  if (module.componentType === 'region' || module.componentType === 'rectangle') return 'background'
  if (module.componentType === 'text') return 'title'
  if (['line', 'circle'].includes(module.componentType)) return 'decoration'
  return 'content'
}
const viewportSize = viewport => ({ width: viewport?.width > 0 ? viewport.width : 1200, height: viewport?.height > 0 ? viewport.height : 800 })
export function layoutCorners(layout, viewport) {
  const size = viewportSize(viewport)
  const x = layout.x / 60 * size.width, y = layout.y / 100 * size.height
  const w = layout.w / 60 * size.width, h = layout.h / 100 * size.height
  const angle = (layout.rotation || 0) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle)
  return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
    .map(([dx, dy]) => ({ x: (x + w / 2 + dx * cos - dy * sin) / size.width * 60,
      y: (y + h / 2 + dx * sin + dy * cos) / size.height * 100 }))
}
export function pointInLayout(point, layout, viewport) {
  const size = viewportSize(viewport)
  const dx = (point.x - layout.x - layout.w / 2) / 60 * size.width
  const dy = (point.y - layout.y - layout.h / 2) / 100 * size.height
  const angle = -(layout.rotation || 0) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle)
  return Math.abs(dx * cos - dy * sin) <= layout.w / 60 * size.width / 2 + 1e-8
    && Math.abs(dx * sin + dy * cos) <= layout.h / 100 * size.height / 2 + 1e-8
}
export function boundsOf(modules, viewport) {
  if (!modules.length) return null
  const corners = modules.flatMap(module => layoutCorners(module.layout, viewport))
  const left = Math.min(...corners.map(p => p.x)), top = Math.min(...corners.map(p => p.y))
  return { x: left, y: top, w: Math.max(...corners.map(p => p.x)) - left, h: Math.max(...corners.map(p => p.y)) - top }
}
export function normalizeGroups(groups, modules, migrate = false) {
  const byId = new Map(modules.map(module => [module.instanceId, module]))
  const used = new Set()
  const ids = new Set()
  const result = []
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!group || typeof group.id !== 'string' || !group.id.trim() || ids.has(group.id)) continue
    const members = []
    for (const member of Array.isArray(group.members) ? group.members : []) {
      const module = byId.get(member?.elementId)
      if (!module || used.has(member.elementId) || module.semanticRole === 'page-background') continue
      used.add(member.elementId)
      members.push({ ...((typeof member.part === 'string' && (['background', 'icon', 'value', 'unit', 'title', 'note'].includes(member.part) || compositionPartPattern.test(member.part))) ? { part: member.part } : {}), ...(safeCompositionKey(member.slot) ? { slot: member.slot } : {}), elementId: member.elementId, role: groupRoles.some(r => r.value === member.role) ? member.role : inferGroupRole(module) })
    }
    ids.add(group.id)
    result.push({ ...(safeCompositionKey(group.slot) ? { slot: group.slot } : {}), ...(normalizeComposition(group.composition) ? { composition: normalizeComposition(group.composition) } : {}),
      ...(group.autoLayout && normalizeCompositionLayout(group.autoLayout) ? { autoLayout: normalizeCompositionLayout(group.autoLayout) } : {}), id: group.id, name: typeof group.name === 'string' && group.name.trim() ? group.name.trim().slice(0, 80) : '模块',
      ...(group.hiddenOpacities && typeof group.hiddenOpacities === 'object' ? { hiddenOpacities: Object.fromEntries(Object.entries(group.hiddenOpacities).filter(([key, value]) => ['icon', 'title', 'note'].includes(key) && typeof value === 'number' && value >= 0 && value <= 1)) } : {}),
      anchorId: members.some(m => m.elementId === group.anchorId) ? group.anchorId : null, members,
      ...Object.fromEntries(['description', 'semanticRole', 'layoutId', 'templateKey']
        .filter(key => typeof group[key] === 'string').map(key => [key, group[key].slice(0, key === 'description' ? 500 : 120)])),
      ...(typeof group.parentId === 'string' ? { parentId: group.parentId } : {}) })
  }
  for (const group of result) {
    if (group.semanticRole !== 'metric-composition') continue
    const expected = { background: 'rectangle', icon: 'image', value: 'text', unit: 'text', title: 'text', note: 'text' }
    if (group.members.length !== 6 || Object.entries(expected).some(([part, type]) =>
      group.members.filter(member => member.part === part && byId.get(member.elementId)?.componentType === type).length !== 1)) {
      // 删除或移出内部元素之后，安全降级成普通组合。
      delete group.semanticRole
      delete group.templateKey
      delete group.hiddenOpacities
    }
  }
  for (const group of result) {
    if (!group.composition) { if (group.semanticRole === 'data-composition') delete group.semanticRole; continue }
    const { type, settings } = group.composition
    const expected = { background: 'rectangle' }
    if (type === 'user-info') Object.assign(expected, { avatar: 'image', name: 'text' })
    if (type === 'progress-gauge') Object.assign(expected, { title: 'text', percentage: 'text', track: 'rectangle', fill: 'rectangle', detail: 'text' })
    if (type === 'ranking-list') {
      expected.title = 'text'
      settings.items.forEach(item => (group.composition.version === 2 ? ['rank', 'label', 'value', 'progress'] : ['rank', 'label', 'value', 'track', 'fill']).forEach(part => { expected[`row:${item.id}:${part}`] = part === 'progress' ? 'progress-gauge' : ['track', 'fill'].includes(part) ? 'rectangle' : 'text' }))
    }
    if (['tabs', 'carousel'].includes(type)) {
      expected.viewport = 'rectangle'
      settings.pages.forEach(page => ['button', 'text', 'image', 'description'].forEach(part => { expected[`page:${page.id}:${part}`] = part === 'button' ? 'button' : part === 'image' ? 'image' : 'text' }))
    }
    if (Object.entries(expected).some(([part, type]) => group.members.filter(m => m.part === part && byId.get(m.elementId)?.componentType === type).length !== 1)
      || group.members.find(m => m.part === 'background')?.elementId !== group.anchorId) {
      delete group.composition
      delete group.semanticRole
      group.members.forEach(member => { delete member.slot })
    } else group.semanticRole = 'data-composition'
  }
  const byGroupId = new Map(result.map(group => [group.id, group]))
  // 损坏的父引用与循环不会传入选择和递归几何计算。
  for (const group of result) {
    let parent = byGroupId.get(group.parentId)
    const seen = new Set([group.id])
    while (parent && !seen.has(parent.id)) { seen.add(parent.id); parent = byGroupId.get(parent.parentId) }
    if (!byGroupId.has(group.parentId) || parent) delete group.parentId
  }
  for (const group of result) {
    const parent = byGroupId.get(group.parentId)
    if (!parent?.composition?.settings.pages?.some(page => page.id === group.slot)) delete group.slot
    for (const member of group.members) {
      const pages = group.composition?.settings.pages
      const partSlot = member.part?.match(/^page:([^:]+):(text|image|description)$/)?.[1]
      if (partSlot && pages?.some(page => page.id === partSlot)) member.slot = partSlot
      else if (!pages?.some(page => page.id === member.slot)) delete member.slot
    }
  }
  // 保留只有子组合的父节点，删除没有任何内容的节点，并清理其父链。
  let changed = true
  while (changed) {
    changed = false
    for (let index = result.length - 1; index >= 0; index--) {
      const group = result[index]
      if (!group.members.length && !result.some(child => child.parentId === group.id)) {
        result.splice(index, 1); changed = true
      }
    }
  }
  for (const group of result) if (!result.some(parent => parent.id === group.parentId)) delete group.parentId
  if (migrate) {
    for (const frame of modules.filter(module => module.componentType === 'region' && module.semanticRole !== 'page-background')) {
      const members = [frame, ...modules.filter(module => module.layoutSectionId === frame.instanceId)].filter(module => !used.has(module.instanceId))
      if (!members.length) continue
      members.forEach(module => used.add(module.instanceId))
      result.push({ id: createGroupId(), name: frame.name || '模块', anchorId: frame.instanceId,
        members: members.map(module => ({ elementId: module.instanceId, role: inferGroupRole(module) })) })
    }
  }
  return result
}
