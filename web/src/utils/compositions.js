import { createComponentModule } from '../components/widgets/catalog.js'
import { createGroupId, boundsOf } from './canvasGroups.js'
import { compositionDefaults, normalizeComposition, normalizeCompositionSettings } from './compositionSchema.js'

const copy = value => JSON.parse(JSON.stringify(value))
const size = viewport => ({ width: viewport?.width || 1200, height: viewport?.height || 800 })
// 将相对框映射至已旋转的逻辑坐标，数据刷新不破坏整体旋转。
export function relativeLayout(frame, box, viewport) {
  const v = size(viewport), angle = (frame.rotation || 0) * Math.PI / 180
  const dx = (box.x + box.w / 2 - .5) * frame.w / 60 * v.width
  const dy = (box.y + box.h / 2 - .5) * frame.h / 100 * v.height
  const w = Math.max(.1, frame.w * box.w), h = Math.max(.1, frame.h * box.h)
  return { x: frame.x + frame.w / 2 + (dx * Math.cos(angle) - dy * Math.sin(angle)) / v.width * 60 - w / 2,
    y: frame.y + frame.h / 2 + (dx * Math.sin(angle) + dy * Math.cos(angle)) / v.height * 100 - h / 2,
    w, h, rotation: frame.rotation || 0 }
}
export function compositionSource(type, source = {}) {
  const defaults = copy(compositionDefaults[type])
  for (const key of Object.keys(defaults)) if (source[key] !== undefined) defaults[key] = copy(source[key])
  if (type === 'ranking-list') defaults.items = (source.items ?? defaults.items).map((item, i) => ({ id: item.id || `item-${i + 1}`, label: item.label, value: Math.max(0, item.value) }))
  if (type === 'tabs' && source.panes) defaults.pages = source.panes.map((item, i) => ({ id: `page-${i + 1}`, label: item.label, content: item.content || '', image: '' }))
  if (type === 'carousel' && source.slides) defaults.pages = source.slides.map((item, i) => ({ id: `page-${i + 1}`, label: item.title || `内容 ${i + 1}`, content: item.description || '', image: item.image || '' }))
  if (defaults.pages) defaults.activeId = defaults.pages[type === 'carousel' ? source.modelValue || 0 : source.panes?.findIndex(p => p.name === source.modelValue) || 0]?.id || defaults.pages[0]?.id
  return normalizeCompositionSettings(type, {}, defaults)
}

export function createComposition(type, frame, source = {}, viewport) {
  const settings = compositionSource(type, source)
  if (!settings) return null
  const background = createComponentModule('rectangle', frame, 1, viewport)
  background.layout = { ...frame }
  background.name = `${settings.title || '组合'}背景`
  Object.assign(background.children[0].props, { fill: source.backgroundColor || 'transparent', borderRadius: 6,
    backgroundGradient: source.backgroundGradient || '', backgroundImage: source.backgroundImage || '', backgroundOpacity: source.backgroundOpacity ?? 1, backgroundSize: source.backgroundSize || 'cover',
    backgroundPosition: source.backgroundPosition || 'center', backgroundRepeat: source.backgroundRepeat || 'no-repeat' })
  const group = { id: createGroupId(), name: settings.title || '基础组合', semanticRole: 'data-composition', anchorId: background.instanceId,
    composition: { version: type === 'ranking-list' ? 2 : 1, type, settings, layout: { mode: 'auto', direction: type === 'user-info' ? 'row' : 'column', gap: 6, padding: 6, align: 'stretch' } },
    members: [{ elementId: background.instanceId, role: 'background', part: 'background' }] }
  const modules = [background]
  if (!syncComposition(group, modules, null, viewport, true)) return null
  if (type === 'user-info') {
    const avatar = modules.find(m => m.instanceId === group.members.find(m => m.part === 'avatar').elementId)
    const name = modules.find(m => m.instanceId === group.members.find(m => m.part === 'name').elementId)
    if (source.fontSize) name.children[0].props.fontSize = source.fontSize
    if (source.textColor) name.children[0].props.color = source.textColor
    avatar.children[0].props.imageAlt = settings.username
  }
  return { modules, group }
}

// 以成员职责重用实例：排序或增删数据时保留原 ID、样式和手工修改。
export function syncComposition(group, modules, previous, viewport, reflow = false) {
  const descriptor = normalizeComposition(group.composition)
  if (!descriptor) return false
  group.composition = descriptor
  const { type, settings: p, layout: flow } = descriptor
  const frame = modules.find(m => m.instanceId === group.anchorId)?.layout
  if (!frame || frame.w < 1 || frame.h < 1) return false
  const owned = new Map(group.members.map(member => [member.part, member]))
  const expected = new Set(['background'])
  const changed = (...keys) => !previous || keys.some(key => JSON.stringify(previous[key]) !== JSON.stringify(p[key]))
  const arrange = reflow || (flow.mode === 'auto' && (!previous || changed('items', 'pages', 'visibleCount')))
  const v = size(viewport)
  const gx = Math.min(.15, flow.padding / (frame.w / 60 * v.width)), gy = Math.min(.15, flow.padding / (frame.h / 100 * v.height))
  const gapX = Math.min(.1, flow.gap / (frame.w / 60 * v.width)), gapY = Math.min(.1, flow.gap / (frame.h / 100 * v.height))
  function node(part, kind, label, box, defaults = {}, bound = {}, slot) {
    expected.add(part)
    let member = owned.get(part), module = member && modules.find(m => m.instanceId === member.elementId)
    const fresh = !module
    if (fresh) {
      module = createComponentModule(kind, { x: frame.x, y: frame.y }, 1, viewport)
      module.name = label
      module.semanticRole = `composition-${part.split(':').at(-1)}`
      // 新的重复项继承第一项同职责的视觉样式，绑定内容仍来自当前数据。
      const peer = part.startsWith('row:') && group.members.find(m => m.part?.startsWith('row:') && m.part.split(':').at(-1) === part.split(':').at(-1))
      const prototype = peer && modules.find(m => m.instanceId === peer.elementId)
      Object.assign(module.children[0].props, defaults, prototype ? copy(prototype.children[0].props) : {}, bound)
      member = { elementId: module.instanceId, role: kind === 'rectangle' ? 'decoration' : 'content', part }
      group.members.push(member); modules.push(module)
    } else Object.assign(module.children[0].props, bound)
    if (slot) member.slot = slot
    if (arrange || fresh) Object.assign(module.layout, relativeLayout(frame, box, viewport))
    return module
  }
  const text = (part, label, box, content, update, defaults = {}, slot) => {
    const current = owned.get(part)
    return node(part, 'text', label, box, { padding: 0, fontSize: 14, lineHeight: 1.1, color: '#64748b', text: content, ...defaults }, update || !current ? { text: content } : {}, slot)
  }
  if (type === 'user-info') {
    const horizontal = flow.direction === 'row'
    const pixelsW = frame.w / 60 * v.width, pixelsH = frame.h / 100 * v.height
    const edge = horizontal ? Math.min(pixelsW * .22, pixelsH * (1 - 2 * gy)) : Math.min(pixelsW * .36, pixelsH * (.5 - gy))
    const avatarBox = horizontal ? { x: gx, y: (1 - edge / pixelsH) / 2, w: edge / pixelsW, h: edge / pixelsH } : { x: (1 - edge / pixelsW) / 2, y: gy, w: edge / pixelsW, h: edge / pixelsH }
    node('avatar', 'image', '头像', avatarBox, { imageFit: 'cover', fill: '#ecf5ff', color: '#409eff' }, {
      ...(changed('avatarSource') ? { imageSource: p.avatarSource } : {}), ...(changed('username') ? { imageAlt: p.username, imagePlaceholder: [...p.username.trim()][0]?.toUpperCase() || '用户' } : {}),
      ...(changed('avatarShape') ? { borderRadius: p.avatarShape === 'circle' ? 500 : p.avatarShape === 'rounded' ? 6 : 0 } : {}),
    })
    text('name', '用户名', horizontal ? { x: gx + .22 + gapX, y: gy, w: 1 - 2 * gx - .22 - gapX, h: 1 - 2 * gy } : { x: gx, y: .5 + gapY, w: 1 - 2 * gx, h: .5 - gy - gapY }, p.username, changed('username'))
  }
  if (type === 'progress-gauge') {
    const ratio = Math.max(0, Math.min(1, p.value / p.total)), percentage = Math.round(ratio * 100)
    text('title', '进度名称', { x: gx, y: gy, w: .56, h: .25 }, p.title, changed('title'))
    text('percentage', '进度百分比', { x: .64, y: gy, w: .36 - gx, h: .25 }, `${percentage}%`, changed('value', 'total'), { color: '#22b8cf', fontSize: 22, fontWeight: '600', textAlign: 'right' })
    const track = node('track', 'rectangle', '进度轨道', { x: gx, y: .45, w: 1 - 2 * gx, h: .12 }, { fill: '#e2e8f0', borderRadius: 20 })
    const fill = node('fill', 'rectangle', '进度填充', { x: gx, y: .45, w: (1 - 2 * gx) * Math.max(.001, ratio), h: .12 }, { fill: '#22b8cf', borderRadius: 20 })
    // 自由布局下也以真实轨道为参考更新比例，保留轨道的位置、尺寸与旋转。
    if (changed('value', 'total') || arrange) Object.assign(fill.layout, relativeLayout(track.layout, { x: 0, y: 0, w: Math.max(.001, ratio), h: 1 }, viewport))
    text('detail', '进度说明', { x: gx, y: .7, w: 1 - 2 * gx, h: .3 - gy }, `${p.value} / ${p.total} ${p.unit}`, changed('value', 'total', 'unit'))
  }
  if (type === 'ranking-list') {
    text('title', '排行榜标题', { x: gx, y: gy, w: 1 - 2 * gx, h: .1 }, p.title, changed('title'))
    const rows = [...p.items].sort((a, b) => b.value - a.value), max = Math.max(1, ...rows.map(item => item.value))
    const n = Math.max(1, Math.min(rows.length, p.visibleCount)), gap = Math.min(gapY, .2 / n), h = (.78 - gy - gap * Math.max(0, n - 1)) / n
    rows.forEach((item, i) => {
      const position = Math.min(i, n - 1)
      const y = .18 + position * (h + gap), prefix = `row:${item.id}:`
      const horizontal = flow.direction === 'row'
      const columnGap = Math.min(gapX, .2 / n), columnW = (1 - 2 * gx - columnGap * (n - 1)) / n
      const rowBox = (x, yy, w, hh) => horizontal
        ? { x: gx + position * (columnW + columnGap) + x * columnW, y: .18 + yy * (.78 - gy), w: w * columnW, h: hh * (.78 - gy) }
        : { x, y: y + yy * h, w, h: hh * h }
      text(`${prefix}rank`, '排名序号', rowBox(horizontal ? 0 : gx, 0, horizontal ? 1 : .1, horizontal ? .2 : .7), String(i + 1).padStart(2, '0'), changed('items'), { color: '#22b8cf' })
      text(`${prefix}label`, '排名名称', rowBox(horizontal ? 0 : gx + .12, horizontal ? .25 : 0, horizontal ? 1 : .4, horizontal ? .25 : .7), item.label, changed('items'))
      text(`${prefix}value`, '排名数值', rowBox(horizontal ? 0 : .65, horizontal ? .55 : 0, horizontal ? 1 : .35 - gx, horizontal ? .25 : .7), `${item.value.toLocaleString('zh-CN')} ${p.unit}`, changed('items', 'unit'), { textAlign: 'right' })
      if (descriptor.version === 2) {
        const box = rowBox(horizontal ? 0 : gx + .12, horizontal ? .9 : .8, horizontal ? 1 : .88 - 2 * gx, .1)
        box.h = Math.min(1 - gy - box.y, Math.max(box.h, 8 / (frame.h / 100 * v.height)))
        const oldTrack = modules.find(m => m.instanceId === owned.get(`${prefix}track`)?.elementId)
        const oldFill = modules.find(m => m.instanceId === owned.get(`${prefix}fill`)?.elementId)
        const migration = oldTrack && oldFill && !owned.has(`${prefix}progress`)
        const legacyStyle = migration ? {
          trackColor: oldTrack.children[0].props.fill || '#e2e8f0', progressColor: oldFill.children[0].props.fill || '#22b8cf',
          strokeWidth: Math.max(1, Math.min(100, oldTrack.layout.h / 100 * v.height)),
          epBorderRadius: Math.min(200, oldTrack.children[0].props.borderRadius ?? 6),
        } : {}
        const progress = node(`${prefix}progress`, 'progress-gauge', '排名进度条', box,
          { compact: true, strokeWidth: 4, showText: false, showDetail: false },
          { value: max > 1e12 ? item.value / max * 100 : item.value, total: max > 1e12 ? 100 : max, unit: max > 1e12 ? '%' : p.unit, title: `${item.label}进度`, ...legacyStyle })
        if (migration && !arrange) Object.assign(progress.layout, copy(oldTrack.layout))
      } else {
        const track = node(`${prefix}track`, 'rectangle', '排名轨道', rowBox(horizontal ? 0 : gx + .12, horizontal ? .9 : .8, horizontal ? 1 : .88 - 2 * gx, .1), { fill: '#e2e8f0', borderRadius: 6 })
        const fill = node(`${prefix}fill`, 'rectangle', '排名填充', rowBox(horizontal ? 0 : gx + .12, horizontal ? .9 : .8, (horizontal ? 1 : .88 - 2 * gx) * Math.max(.001, item.value / max), .1), { fill: '#22b8cf', borderRadius: 6 })
        if (changed('items') || arrange) Object.assign(fill.layout, relativeLayout(track.layout, { x: 0, y: 0, w: Math.max(.001, item.value / max), h: 1 }, viewport))
      }
    })
  }
  if (type === 'tabs' || type === 'carousel') {
    const tabs = type === 'tabs', n = p.pages.length
    node('viewport', 'rectangle', '内容底板', { x: gx, y: tabs ? .24 : gy, w: 1 - 2 * gx, h: tabs ? .76 - gy : .76 }, { fill: 'transparent', borderRadius: 0 })
    p.pages.forEach((page, i) => {
      const prefix = `page:${page.id}:`
      node(`${prefix}button`, 'button', tabs ? page.label : `切换至${page.label}`, { x: gx + i * (1 - 2 * gx) / n, y: tabs ? gy : .85, w: (1 - 2 * gx) / n, h: tabs ? .18 : .12 }, { fill: '#e2e8f0', borderRadius: 4, fontSize: 12 }, changed('pages') ? { text: tabs ? page.label : String(i + 1) } : {})
      text(`${prefix}text`, '内容标题', { x: gx + .03, y: tabs ? .28 : .15, w: .94 - 2 * gx, h: .18 }, page.label, changed('pages'), { fontSize: 20, color: '#22b8cf' }, page.id)
      node(`${prefix}image`, 'image', '内容图片', { x: gx, y: tabs ? .24 : gy, w: 1 - 2 * gx, h: tabs ? .76 - gy : .76 }, { imageFit: 'cover' }, changed('pages') ? { imageSource: page.image, imageAlt: page.label } : {}, page.id)
      text(`${prefix}description`, '内容说明', { x: gx + .03, y: .52, w: .94 - 2 * gx, h: .22 }, page.content, changed('pages'), {}, page.id)
    })
  }
  // 仅删除生成的旧成员；用户放入分区的任意组件仍然保留。
  const obsolete = new Set(group.members.filter(m => m.part && !expected.has(m.part)).map(m => m.elementId))
  for (let i = modules.length - 1; i >= 0; i--) if (obsolete.has(modules[i].instanceId)) modules.splice(i, 1)
  group.members = group.members.filter(m => !obsolete.has(m.elementId))
  if (p.pages) for (const member of group.members) if (member.slot && !p.pages.some(page => page.id === member.slot)) delete member.slot
  return true
}

export function compositionMemberVisible(group, member, activeId) {
  if (!group?.composition || !member) return true
  const { type, settings } = group.composition
  if (member.slot && member.slot !== (activeId || settings.activeId)) return false
  if (type === 'progress-gauge' && member.part === 'fill' && settings.value === 0) return false
  if (type === 'ranking-list' && member.part?.startsWith('row:')) {
    const id = member.part.split(':')[1], rows = [...settings.items].sort((a, b) => b.value - a.value)
    const index = rows.findIndex(item => item.id === id)
    if (index < 0 || index >= settings.visibleCount) return false
    if (member.part.endsWith(':fill')) return rows[index].value > 0
  }
  if (['tabs', 'carousel'].includes(type) && member.slot) {
    const page = settings.pages.find(page => page.id === member.slot)
    if (member.part?.endsWith(':image')) return !!page?.image
    if (page?.image && (member.part?.endsWith(':text') || member.part?.endsWith(':description'))) return false
  }
  return true
}

// 普通组合也可使用的行/列布局；不监听画布尺寸，不在窗口变化时改写存档。
export function autoLayoutGroup(group, modules, options, viewport) {
  const frame = modules.find(m => m.instanceId === group.anchorId)?.layout || boundsOf(group.members.map(member => modules.find(m => m.instanceId === member.elementId)).filter(Boolean), viewport)
  if (!frame || frame.rotation) return false
  const children = group.members.filter(m => m.elementId !== group.anchorId).map(m => modules.find(el => el.instanceId === m.elementId)).filter(Boolean)
  if (!children.length) return false
  const v = size(viewport), column = options.direction === 'column'
  const px = options.padding / v.width * 60, py = options.padding / v.height * 100
  const gap = options.gap / (column ? v.height : v.width) * (column ? 100 : 60)
  const total = children.reduce((sum, m) => sum + (column ? m.layout.h : m.layout.w), 0) + gap * (children.length - 1)
  const available = column ? frame.h - py * 2 : frame.w - px * 2
  if (total > available) return false
  let cursor = column ? frame.y + py : frame.x + px
  for (const child of children) {
    const cross = column ? frame.w - px * 2 : frame.h - py * 2
    const length = column ? child.layout.w : child.layout.h
    if (options.align !== 'stretch' && length > cross) return false
    const offset = options.align === 'center' ? (cross - length) / 2 : options.align === 'end' ? cross - length : 0
    if (column) Object.assign(child.layout, { x: frame.x + px + offset, y: cursor, ...(options.align === 'stretch' ? { w: cross } : {}) })
    else Object.assign(child.layout, { x: cursor, y: frame.y + py + offset, ...(options.align === 'stretch' ? { h: cross } : {}) })
    cursor += (column ? child.layout.h : child.layout.w) + gap
  }
  return true
}

export function compositionTextPatch(group, member, value) {
  if (!group?.composition || !member?.part) return { handled: false }
  const { type, settings } = group.composition, part = member.part
  if (type === 'user-info' && part === 'name') return { handled: true, patch: { username: value } }
  if (part === 'title') return { handled: true, patch: { title: value } }
  if (type === 'progress-gauge' && ['percentage', 'detail'].includes(part)) return { handled: true, patch: null }
  if (type === 'ranking-list' && part.startsWith('row:')) {
    const [, id, field] = part.split(':')
    if (!['label', 'value'].includes(field)) return { handled: true, patch: null }
    const number = Number(value.replaceAll(',', '').trim())
    if (field === 'value' && (!value.trim() || !Number.isFinite(number) || number < 0)) return { handled: true, patch: null }
    return { handled: true, patch: { items: settings.items.map(item => item.id === id ? { ...item, [field]: field === 'value' ? number : value } : item) } }
  }
  if (['tabs', 'carousel'].includes(type) && part.startsWith('page:')) {
    const [, id, field] = part.split(':')
    if (!['button', 'text', 'description'].includes(field)) return { handled: false }
    return { handled: true, patch: { pages: settings.pages.map(page => page.id === id ? { ...page, [field === 'description' ? 'content' : 'label']: value } : page) } }
  }
  return { handled: false }
}
