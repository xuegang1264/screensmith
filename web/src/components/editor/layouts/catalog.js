import { createBasicModule, createComponentModule } from '../../widgets/catalog.js'
import { createGroupId } from '../../../utils/canvasGroups.js'

const header = { name: '大屏标题', label: '头部', role: 'header', x: 0, y: 0, w: 60, h: 10 }
const region = (name, label, x, y, w, h, role = 'content-region') => ({ name, label, role, x, y, w, h })
const side = (name, x) => [12, 42, 72].map((y, index) =>
  ({ ...region(`${name}模块 ${index + 1}`, `${name}${index + 1}`, x, y, 14, 28), content: ['trend', 'bars', 'ranking'][index] }))

// 分割树只保留布局比例；所有相邻边界使用相同的 5px 间距。
const row = (weights, children) => ({ axis: 'x', weights, children })
const column = (weights, children) => ({ axis: 'y', weights, children })
const layoutTrees = {
  'map-three-columns': row([14, 28, 14], [column([1, 1, 1], [1, 2, 3]), 4, column([1, 1, 1], [5, 6, 7])]),
  'left-statistics': row([14, 44], [column([1, 1, 1], [1, 2, 3]), 4]),
  'six-panels': column([1, 1], [row([1, 1, 1], [1, 2, 3]), row([1, 1, 1], [4, 5, 6])]),
  'map-bottom-panels': column([56, 30], [1, row([1, 1, 1], [2, 3, 4])]),
  'business-overview': column([18, 34, 32], [1, row([38, 20], [2, 3]), 4]),
  'analysis-workbench': row([16, 42], [column([46, 40], [1, 2]), column([40, 46], [row([1, 1], [3, 4]), 5])]),
  'operations-monitor': row([42, 16], [column([18, 36, 30], [1, row([1, 1], [2, 3]), 4]), column([52, 34], [5, 6])]),
  'report-presentation': column([54, 32], [row([14, 28, 14], [1, 2, 3]), row([38, 20], [4, 5])]),
}
function spacing(viewport = {}) {
  const width = viewport.width > 0 ? viewport.width : 1200
  const height = viewport.height > 0 ? viewport.height : 800
  return { gx: 5 / width * 60, gy: 5 / height * 100, pxY: pixels => pixels / height * 100 }
}
function resolveLayout(layout, viewport) {
  const gap = spacing(viewport)
  const regions = layout.regions.map(section => ({ ...section }))
  regions[0] = { ...regions[0], x: 0, y: 0, w: 60, h: 10 }
  function split(tree, rect) {
    if (typeof tree === 'number') { Object.assign(regions[tree], rect); return }
    const horizontal = tree.axis === 'x'
    const distance = horizontal ? gap.gx : gap.gy
    const available = (horizontal ? rect.w : rect.h) - distance * (tree.children.length - 1)
    const total = tree.weights.reduce((sum, weight) => sum + weight, 0)
    let cursor = horizontal ? rect.x : rect.y
    tree.children.forEach((child, index) => {
      const length = available * tree.weights[index] / total
      split(child, horizontal ? { ...rect, x: cursor, w: length } : { ...rect, y: cursor, h: length })
      cursor += length + distance
    })
  }
  split(layoutTrees[layout.id], { x: 0, y: 10 + gap.gy, w: 60, h: 90 - gap.gy })
  return { ...layout, regions: regions.map((section, index) => ({ ...section,
    group: { key: index === 0 ? 'header' : `section-${index}`, name: section.name, semanticRole: section.role,
      description: section.role === 'header' ? '大屏头部标题' : `${section.name}的背景、标题及内容` },
    details: createRegionDetails(section, gap) })) }
}

// 简洁布局骨架：缩略图与页面共用坐标，仅生成基础图形、标签和占位元素。
export const screenLayouts = [
  {
    id: 'map-three-columns', name: '经典地图大屏',
    description: '左右分区 · 中央图片占位与底部卡片',
    regions: [header, ...side('左侧', 0),
      region('地图区域（占位）', '地图区', 16, 12, 28, 88, 'map-placeholder'), ...side('右侧', 46)],
  },
  {
    id: 'left-statistics', name: '左侧统计大屏',
    description: '左侧三块 · 右侧主展示区',
    regions: [header, ...side('左侧', 0), { ...region('主展示区域', '主展示区', 16, 12, 44, 88), content: 'overview' }],
  },
  {
    id: 'six-panels', name: '六宫格数据大屏',
    description: '六个均匀排列的基础内容区',
    regions: [header, ...[12, 57].flatMap((y, row) => [0, 21, 42].map((x, column) =>
      ({ ...region(['访问趋势', '分类对比', '区域排行', '目标进度', '核心指标', '运行明细'][row * 3 + column], `模块${row * 3 + column + 1}`, x, y, 18, 43), content: ['trend', 'bars', 'ranking', 'gauge', 'metrics', 'table'][row * 3 + column] })))],
  },
  {
    id: 'map-bottom-panels', name: '地图总览大屏',
    description: '上方图片占位 · 底部三块分区',
    regions: [header, region('地图区域（占位）', '地图区', 0, 12, 60, 56, 'map-placeholder'),
      ...[0, 21, 42].map((x, index) => ({ ...region(`底部模块 ${index + 1}`, `底部${index + 1}`, x, 70, 18, 30), content: ['trend', 'bars', 'ranking'][index] }))],
  },
  {
    id: 'business-overview', name: '经营总览大屏', description: '顶部四张卡片 · 中部双栏 · 底部通栏',
    regions: [header,
      { ...region('核心指标', '指标', 0, 12, 60, 18), content: 'metrics', count: 4 },
      { ...region('业务趋势', '趋势', 0, 32, 38, 34), content: 'trend' },
      { ...region('区域排行', '排行', 40, 32, 20, 34), content: 'ranking' },
      { ...region('业务明细', '明细表格', 0, 68, 60, 32), content: 'table' }],
  },
  {
    id: 'analysis-workbench', name: '数据分析工作台', description: '左侧操作区 · 右侧双栏与底部通栏',
    regions: [header,
      { ...region('查询条件', '筛选', 0, 12, 16, 46), content: 'filters' },
      { ...region('目标完成情况', '进度', 0, 60, 16, 40), content: 'gauge' },
      { ...region('时间趋势', '趋势', 18, 12, 20, 40), content: 'trend' },
      { ...region('类别对比', '柱状', 40, 12, 20, 40), content: 'bars' },
      { ...region('分析结果', '数据表', 18, 54, 42, 46), content: 'table' }],
  },
  {
    id: 'operations-monitor', name: '运维监控大屏', description: '顶部卡片 · 中央双栏 · 右侧上下分区',
    regions: [header,
      { ...region('监控指标', '指标', 0, 12, 42, 18), content: 'metrics', count: 3 },
      { ...region('运行趋势', '趋势', 0, 32, 20, 36), content: 'trend' },
      { ...region('状态分布', '对比', 22, 32, 20, 36), content: 'bars' },
      { ...region('运行状态明细', '状态表', 0, 70, 42, 30), content: 'table' },
      { ...region('告警排行', '排行', 44, 12, 16, 52), content: 'ranking' },
      { ...region('任务处理进度', '进度', 44, 66, 16, 34), content: 'gauge' }],
  },
  {
    id: 'report-presentation', name: '专题汇报大屏', description: '上方三栏 · 底部双栏与切换按钮',
    regions: [header,
      { ...region('专题指标', '指标', 0, 12, 14, 54), content: 'metrics', count: 2, vertical: true },
      { ...region('专题趋势', '主趋势', 16, 12, 28, 54), content: 'trend' },
      { ...region('专题对比', '对比', 46, 12, 14, 54), content: 'bars' },
      { ...region('专题说明', '标签与说明', 0, 68, 38, 32), content: 'tabs' },
      { ...region('专题排名', '排行', 40, 68, 20, 32), content: 'ranking' }],
  },
].map(layout => resolveLayout(layout))

// 布局定义同时描述视觉排版与逻辑关系；标签和内容是否成组由预设明确指定。
function createRegionDetails(section, { gx, gy, pxY }) {
  if (section.role === 'header') return []
  const { x, y, w, h } = section
  const kind = section.content || (section.role === 'map-placeholder' ? 'map' : 'trend')
  const leaf = (type, name, x, y, w, h, props = {}) => {
    // 高级内容只保留占位框，用户可自行放置图表或组合组件。
    const placeholder = !['rectangle', 'line', 'circle', 'button', 'image', 'region', 'text'].includes(type)
    const control = ['select', 'date-picker', 'tabs'].includes(type)
    return { type: placeholder ? (control ? 'button' : 'rectangle') : type, name, x, y, w, h,
      props: placeholder ? (control
        ? { text: type === 'tabs' ? '内容切换' : type === 'select' ? '选择区域' : '选择日期', fill: '#f1f5f9', borderStyle: 'none', fontSize: 14 }
        : { fill: '#f1f5f9', borderStyle: 'none', borderRadius: 6 }) : props, memberRole: 'content' }
  }
  const text = (name, x, y, w, h, fontSize = 14) => leaf('text', name, x, y, w, h,
    { text: name, fontSize, borderStyle: 'none', textAlign: 'left' })
  const grouped = (detail, key, name, semanticRole, memberRole = detail.memberRole) => ({ ...detail, memberRole,
    group: { key, name, semanticRole, description: `${section.name}中的${name}` } })
  const titleHeight = pxY(24)
  const labelHeight = pxY(20)
  const result = [{ ...text(section.name, x + gx, y + gy, w - 2 * gx, titleHeight, 16), memberRole: 'title' }]
  const body = { x: x + gx, y: y + 2 * gy + titleHeight, w: w - 2 * gx, h: h - 3 * gy - titleHeight }
  const widget = (type, name, props = {}) => leaf(type, name, body.x, body.y, body.w, body.h, props)
  if (kind === 'metrics') {
    const count = section.count || 2
    for (let i = 0; i < count; i++) {
      const gap = section.vertical ? gy : gx
      const width = section.vertical ? body.w : (body.w - gap * (count - 1)) / count
      const height = section.vertical ? (body.h - gap * (count - 1)) / count : body.h
      const left = body.x + (section.vertical ? 0 : i * (width + gap))
      const top = body.y + (section.vertical ? i * (height + gap) : 0)
      const name = ['累计访问量', '活跃用户', '完成任务', '在线设备'][i]
      result.push(grouped(text(name, left, top, width, labelHeight), `metric-${i + 1}`, name, 'metric', 'title'))
      result.push(grouped(leaf('metric-card', `指标 ${i + 1}`, left, top + labelHeight + gy, width, height - labelHeight - gy,
        { value: [12860, 3860, 768, 256][i], unit: ['次', '人', '项', '台'][i], note: '' }), `metric-${i + 1}`, name, 'metric'))
    }
  } else if (kind === 'map') {
    const metricHeight = pxY(80)
    result.push(grouped(leaf('image', '主视觉图片占位', body.x, body.y, body.w, body.h - metricHeight - gy, { imageSource: '', imageAlt: '主视觉图片占位', imagePlaceholder: '图片区域', imageFit: 'contain', fill: '#f1f5f9', borderStyle: 'none' }), 'map-display', '地图展示', 'map-placeholder'))
    const width = (body.w - 2 * gx) / 3
    for (let i = 0; i < 3; i++) result.push(grouped(leaf('metric-card', `地图指标 ${i + 1}`, body.x + i * (width + gx), body.y + body.h - metricHeight,
      width, metricHeight, { value: [128, 96, 75][i], unit: '个', note: '' }), 'map-metrics', '地图指标', 'metrics'))
  } else if (kind === 'overview') {
    const half = (body.w - gx) / 2
    const topHeight = (body.h - gy) * 0.45
    const bottomY = body.y + topHeight + gy
    result.push(grouped(text('时间趋势', body.x, body.y, half, labelHeight), 'trend', '时间趋势', 'chart', 'title'))
    result.push(grouped(text('分类对比', body.x + half + gx, body.y, half, labelHeight), 'comparison', '分类对比', 'chart', 'title'))
    result.push(grouped(leaf('trend-chart', '主区趋势图', body.x, body.y + labelHeight + gy, half, topHeight - labelHeight - gy), 'trend', '时间趋势', 'chart'))
    result.push(grouped(leaf('bar-chart', '主区对比图', body.x + half + gx, body.y + labelHeight + gy, half, topHeight - labelHeight - gy), 'comparison', '分类对比', 'chart'))
    result.push(grouped(text('数据明细', body.x, bottomY, body.w, labelHeight), 'details', '数据明细', 'table', 'title'))
    result.push(grouped(leaf('data-table', '主区明细表', body.x, bottomY + labelHeight + gy, body.w, body.h - topHeight - 2 * gy - labelHeight), 'details', '数据明细', 'table'))
  } else if (kind === 'filters') {
    const controlHeight = pxY(42)
    result.push(grouped(text('区域', body.x, body.y, body.w, labelHeight), 'region-filter', '区域筛选', 'filter', 'title'))
    result.push(grouped(leaf('select', '区域选择', body.x, body.y + labelHeight + gy, body.w, controlHeight, { title: '区域选择' }), 'region-filter', '区域筛选', 'filter'))
    const nextY = body.y + labelHeight + controlHeight + 2 * gy
    result.push(grouped(text('日期', body.x, nextY, body.w, labelHeight), 'date-filter', '日期筛选', 'filter', 'title'))
    result.push(grouped(leaf('date-picker', '日期选择', body.x, nextY + labelHeight + gy, body.w, controlHeight, { title: '日期选择' }), 'date-filter', '日期筛选', 'filter'))
  } else {
    const types = { trend: 'trend-chart', bars: 'bar-chart', ranking: 'ranking-list', gauge: 'progress-gauge', table: 'data-table', tabs: 'tabs' }
    result.push(widget(types[kind] || 'trend-chart', `${section.name}内容`, { title: section.name }))
  }
  return result
}

export function getLayoutPreview(layout, viewport) {
  return resolveLayout(layout, viewport).regions.flatMap(section => [
    { ...section, previewKind: 'section' },
    ...section.details.map(detail => ({ ...detail, label: '', role: '', previewKind: detail.type === 'text' ? 'text' : 'widget' })),
  ])
}

export function createLayoutContent(layoutId, viewport) {
  const source = screenLayouts.find((layout) => layout.id === layoutId)
  if (!source) return null
  const definition = resolveLayout(source, viewport)
  const background = createBasicModule('rectangle', { x: 0, y: 0 }, 1)
  background.name = '页面背景'
  background.semanticRole = 'page-background'
  background.children[0].props.borderRadius = 0
  Object.assign(background.layout, { w: 60, h: 100, draggable: false, resizable: false })
  const frames = []
  const details = []
  const groups = []
  const makeGroup = (definition, templateKey, parentId) => ({ id: createGroupId(), name: definition.name,
    description: definition.description, semanticRole: definition.semanticRole, layoutId, templateKey,
    anchorId: null, members: [], ...(parentId ? { parentId } : {}) })
  definition.regions.forEach(({ name, role, x, y, w, h, details: inner, group: groupDefinition }, index) => {
    const module = createBasicModule('region', { x, y }, index + 1)
    module.name = name
    module.semanticRole = role
    Object.assign(module.layout, { w, h })
    module.children[0].props.text = role === 'header' ? definition.name : ''
    if (role === 'header') module.children[0].props.fontSize = 24
    frames.push(module)
    const group = makeGroup(groupDefinition, groupDefinition.key)
    group.anchorId = module.instanceId
    group.members.push({ elementId: module.instanceId, role: role === 'header' ? 'title' : 'background' })
    groups.push(group)
    const subgroups = new Map()
    inner.forEach((detail, detailIndex) => {
      const child = createComponentModule(detail.type, { x: detail.x, y: detail.y }, detailIndex + 1)
      child.name = detail.name
      child.layoutSectionId = module.instanceId
      Object.assign(child.layout, { w: detail.w, h: detail.h })
      Object.assign(child.children[0].props, JSON.parse(JSON.stringify(detail.props)))
      details.push(child)
      let owner = group
      if (detail.group) {
        if (!subgroups.has(detail.group.key)) {
          const subgroup = makeGroup(detail.group, `${groupDefinition.key}/${detail.group.key}`, group.id)
          subgroups.set(detail.group.key, subgroup)
          groups.push(subgroup)
        }
        owner = subgroups.get(detail.group.key)
      }
      owner.members.push({ elementId: child.instanceId, role: detail.memberRole })
    })
  })
  return { modules: [background, ...frames, ...details], groups }
}

// 保持只需要组件数组的预览、导入及既有调用兼容。
export function createLayoutModules(layoutId, viewport) { return createLayoutContent(layoutId, viewport)?.modules ?? null }

// 与预览、页面创建共享分区计算，不生成随机实例 ID。
export function getLayoutPresets(viewport) {
  return screenLayouts.map(source => resolveLayout(source, viewport))
}
