import { gradientDescription, validBackgroundGradient } from './backgroundGradient.js'
import { metricStyleFields } from './metricStyle.js'
import { getElementStyleFields, validElementStyleField } from './elementStyle.js'
import { elementPlusComponents } from '../components/widgets/custom/elementPlusCatalog.js'
import { customComponents } from '../components/widgets/custom/catalog.js'
import { validChartJson } from './chartOptions.js'
import { validImageSource, validColor } from './basicAppearance.js'

const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label, min = -1e12, max = 1e12) => ({ key, label, type: 'number', min, max })
const toggle = (key, label) => ({ key, label, type: 'checkbox' })
const choice = (key, label, options) => ({ key, label, type: 'select', options: options.map(([value, label]) => ({ value, label })) })
const list = (key, label, fields, initial) => ({ key, label, type: 'list', fields, initial })
const title = text('title', '标题')
const unit = text('unit', '单位')
const size = choice('size', '控件尺寸', [['small', '小'], ['default', '默认'], ['large', '大']])
const chartFields = [title, text('seriesName', '系列名称'), choice('chartType', '图表类型', [['line', '折线'], ['bar', '柱状']]),
  list('dataPoints', '图表数据', [text('label', '分类'), number('value', '数值')], { label: '新分类', value: 0 }),
  { key: 'chartColor', label: '系列颜色', type: 'color' },
  toggle('smooth', '平滑曲线'), number('lineWidth', '线条粗细（px）', 0, 20), choice('lineStyle', '线型', [['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线']]),
  toggle('showSymbol', '显示数据点'), number('symbolSize', '数据点大小（px）', 0, 40),
  toggle('areaFill', '面积填充'), number('areaOpacity', '填充不透明度（0～1）', 0, 1), number('barWidth', '柱宽上限（px）', 1, 200),
  toggle('showLabels', '显示数值标签'), choice('labelPosition', '数值标签位置', [['top', '顶部'], ['inside', '内部'], ['bottom', '底部']]),
  toggle('showLegend', '显示图例'), choice('legendPosition', '图例位置', [['top', '顶部'], ['bottom', '底部']]), toggle('showTooltip', '显示悬浮提示'),
  toggle('showXAxis', '显示 X 轴'), text('xAxisName', 'X 轴名称'), toggle('showYAxis', '显示 Y 轴'), text('yAxisName', 'Y 轴名称'),
  { key: 'axisLabelColor', label: '坐标文字颜色', type: 'color' }, number('axisFontSize', '坐标文字字号', 8, 40), number('xLabelRotate', 'X 轴标签旋转（度）', -90, 90),
  toggle('showSplitLine', '显示网格线'), { key: 'yMin', label: 'Y 轴最小值（留空自动）', type: 'optional-number' }, { key: 'yMax', label: 'Y 轴最大值（留空自动）', type: 'optional-number' },
  number('gridLeft', '绘图区左边距（px）', 0, 300), number('gridRight', '绘图区右边距（px）', 0, 300), number('gridTop', '绘图区上边距（px）', 0, 300), number('gridBottom', '绘图区下边距（px）', 0, 300),
  toggle('animation', '启用动画'), toggle('showDataZoom', '显示数据缩放条'), { key: 'advancedOption', label: '高级 Option JSON', type: 'chart-json' },
]

// 面板与 store 共用设置定义；只允许声明过的 JSON 属性进入页面。
export const widgetSettings = {
  'live-clock': [title,
    { key: 'iconSource', label: '时钟图标', type: 'image', description: '支持资源图片地址或本地上传，留空显示默认时钟图标。' },
    number('iconSize', '图标大小（px）', 8, 128), { key: 'iconColor', label: '默认图标颜色', type: 'color', alpha: true },
    number('contentGap', '图标与时间间距（px）', 0, 64), number('fontSize', '时间字号（px）', 8, 200),
    { key: 'textColor', label: '时间文字颜色', type: 'color', alpha: true },
    choice('clockFontWeight', '时间文字粗细', [['300', '细体'], ['400', '常规'], ['500', '中等'], ['600', '半粗'], ['700', '粗体'], ['800', '特粗'], ['900', '极粗']]),
    number('clockLetterSpacing', '时间字间距（px）', -5, 30)],
  carousel: [title, toggle('autoplay', '自动播放'), number('interval', '轮播间隔（毫秒）', 300, 600000),
    toggle('loop', '循环播放'), toggle('pauseOnHover', '悬停暂停'),
    choice('arrow', '切换箭头', [['always', '始终显示'], ['hover', '悬停显示'], ['never', '隐藏']]),
    choice('indicatorPosition', '指示器', [['', '内部'], ['outside', '外部'], ['none', '隐藏']]),
    choice('imageFit', '图片显示', [['cover', '填满裁剪'], ['contain', '完整显示'], ['fill', '拉伸']]),
    list('slides', '轮播内容', [text('title', '标题'), text('description', '说明'), { key: 'image', label: '图片', type: 'image' }], { title: '新内容', description: '', image: '' })],
  select: [title, text('placeholder', '占位文字'), toggle('clearable', '允许清空'), toggle('filterable', '允许搜索'), toggle('disabled', '禁用'), size,
    list('options', '下拉选项', [text('label', '显示文字'), text('value', '选项值'), toggle('disabled', '禁用此项')], { label: '新选项', value: 'option', disabled: false })],
  'date-picker': [title, text('placeholder', '占位文字'), toggle('clearable', '允许清空'), toggle('editable', '允许手动输入'), toggle('disabled', '禁用'), size,
    choice('format', '显示格式', [['YYYY-MM-DD', '2026-12-01'], ['YYYY/MM/DD', '2026/12/01'], ['YYYY年MM月DD日', '2026年12月01日']])],
  'data-table': [title, toggle('stripe', '斑马纹'), toggle('border', '表格边框'), toggle('showHeader', '显示表头'), toggle('sortable', '允许排序'), size,
    list('columns', '表格列', [text('prop', '字段名'), text('label', '列标题'), number('minWidth', '最小宽度（px）', 40, 1000)], { prop: 'field', label: '新列', minWidth: 90 }),
    // 行字段随列定义动态生成。
    list('rows', '表格数据', [], {})],
  tabs: [title, choice('type', '标签样式', [['', '默认'], ['card', '卡片'], ['border-card', '边框卡片']]),
    choice('tabPosition', '标签位置', [['top', '顶部'], ['bottom', '底部'], ['left', '左侧'], ['right', '右侧']]), toggle('stretch', '标签等宽'),
    list('panes', '标签内容', [text('name', '标识'), text('label', '标签文字'), { key: 'content', label: '内容', type: 'textarea' }, toggle('disabled', '禁用')], { name: 'tab', label: '新标签', content: '', disabled: false })],
  'user-info': [title, text('username', '用户名'), { key: 'avatarSource', label: '头像图片', type: 'image' },
    number('avatarSize', '头像大小（px）', 16, 128), choice('avatarShape', '头像形状', [['circle', '圆形'], ['rounded', '圆角方形']]),
    number('fontSize', '用户名字号（px）', 8, 60), { key: 'textColor', label: '用户名颜色', type: 'color' }],
  'metric-card': [title, text('value', '指标值'), unit, text('note', '说明（经典排列）'),
    { ...choice('metricLayout', '排列结构', [['classic', '经典：数值 + 说明'], ['stacked', '上下：数值 + 指标名称'], ['icon-left', '左图标 · 右数值与名称'], ['icon-right', '右图标 · 左数值与名称'], ['icon-top', '上图标 · 下数值与名称']]),
      description: '经典排列保留原说明；其他排列的数值和单位在上、指标名称在下。图标可使用图片菜单复制的资源地址。' },
    { key: 'iconSource', label: '指标图标', type: 'image', description: '图标排列中生效；支持图片地址和本地上传，未设置时显示默认图标。' },
    number('iconSize', '图标大小（px）', 16, 128), number('contentGap', '图标与内容间距（px）', 0, 64), ...metricStyleFields],
  'trend-chart': chartFields,
  'bar-chart': chartFields,
  'ranking-list': [title, unit, list('items', '排名数据', [text('label', '名称'), number('value', '数值')], { label: '新项目', value: 0 })],
  'progress-gauge': [title, number('value', '当前进度', 0), number('total', '目标总量', 0.000001), unit,
    choice('progressType', '进度形式', [['line', '线形'], ['circle', '环形'], ['dashboard', '仪表盘']]),
    number('strokeWidth', '轨道粗细（px）', 1, 100), number('progressWidth', '环形／仪表盘直径（px）', 16, 1000),
    { key: 'progressColor', label: '进度颜色', type: 'color', alpha: true }, { key: 'trackColor', label: '轨道颜色', type: 'color', alpha: true },
    toggle('compact', '紧凑外框（去除内边距）'), toggle('showText', '显示百分比／状态'), toggle('textInside', '百分比显示在线条内'), toggle('showDetail', '显示当前值与目标说明'),
    choice('strokeLinecap', '端点形状', [['round', '圆头'], ['butt', '平头'], ['square', '方头']]),
    choice('status', '状态', [['', '默认'], ['success', '成功'], ['warning', '警告'], ['exception', '异常']]),
    toggle('striped', '条纹'), toggle('stripedFlow', '条纹流动'), toggle('indeterminate', '不确定进度动画'), number('duration', '动画周期（秒）', .1, 60)],
}

// 所有非基础组件共用背景设置、校验和 AI 属性能力。
for (const { type } of [...customComponents, ...elementPlusComponents]) {
  widgetSettings[type] = [
    { key: 'backgroundColor', label: '背景色', type: 'color', clearable: true, alpha: true },
    { key: 'backgroundGradient', label: '渐变背景', type: 'gradient', description: gradientDescription },
    { key: 'backgroundImage', label: '背景图片', type: 'image' },
    choice('backgroundSize', '背景图片显示', [['cover', '填满（裁剪）'], ['contain', '完整显示'], ['auto', '原始尺寸'], ['fill', '拉伸填满（100% × 100%）']]),
    number('backgroundOpacity', '背景不透明度', 0, 1),
    choice('backgroundPosition', '图片位置', [['center', '居中'], ['top', '顶部'], ['bottom', '底部'], ['left', '左侧'], ['right', '右侧']]),
    choice('backgroundRepeat', '图片平铺', [['no-repeat', '不平铺'], ['repeat', '平铺'], ['repeat-x', '横向平铺'], ['repeat-y', '纵向平铺']]),
    ...getElementStyleFields(type),
    ...widgetSettings[type],
  ]
}

export function getWidgetFields(type, props) {
  return (widgetSettings[type] || []).map(field => field.key === 'rows'
    ? { ...field, fields: (props.columns || []).map(column => text(column.prop, column.label)), initial: Object.fromEntries((props.columns || []).map(column => [column.prop, ''])) }
    : field).filter(field => {
      if (!['trend-chart', 'bar-chart'].includes(type)) return true
      const lineFields = ['smooth', 'lineWidth', 'lineStyle', 'showSymbol', 'symbolSize', 'areaFill', 'areaOpacity']
      return props.chartType === 'bar' ? !lineFields.includes(field.key) : field.key !== 'barWidth'
    })
}

export function getWidgetSettingValue(props, key) {
  return key === 'dataPoints' ? (props.labels || []).map((label, index) => ({ label, value: props.values?.[index] ?? 0 })) : props[key]
}

const safeKey = key => typeof key === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) && !['__proto__', 'prototype', 'constructor'].includes(key)
function validField(field, value) {
  if (field.style) return validElementStyleField(field, value)
  if (field.type === 'gradient') return validBackgroundGradient(value)
  if (field.type === 'chart-json') return validChartJson(value)
  if (field.type === 'color' && field.alpha) return validColor(value)
  if (field.type === 'color') return (field.clearable && value === 'transparent') || (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value))
  if (field.type === 'optional-number') return typeof value === 'string' && (value === '' || (value.trim() !== '' && Number.isFinite(Number(value))))
  if (field.type === 'number') return typeof value === 'number' && Number.isFinite(value) && value >= field.min && value <= field.max
  if (field.type === 'checkbox') return typeof value === 'boolean'
  if (field.type === 'select') return field.options.some(option => option.value === value)
  if (field.type === 'image') return validImageSource(value)
  return typeof value === 'string' && value.length <= 10000
}

export function normalizeWidgetSettings(type, current, patch) {
  if (!widgetSettings[type] || !patch || typeof patch !== 'object' || Array.isArray(patch)) return null
  if (Object.hasOwn(patch, 'columns') && (!Array.isArray(patch.columns) || !patch.columns.every(column => column && safeKey(column.prop)))) return null
  const result = {}
  const fields = ['trend-chart', 'bar-chart'].includes(type) ? widgetSettings[type] : getWidgetFields(type, { ...current, ...patch })
  for (const [key, value] of Object.entries(patch)) {
    const field = fields.find(item => item.key === key)
    if (!field) return null
    if (field.type !== 'list') {
      if (!validField(field, value)) return null
      result[key] = field.type === 'chart-json' ? JSON.parse(JSON.stringify(value)) : value
      continue
    }
    if (!Array.isArray(value) || value.length > 200) return null
    if (!value.every(row => row && typeof row === 'object' && !Array.isArray(row) && Object.entries(row).every(([key, value]) => {
      const child = field.fields.find(item => item.key === key)
      // 表格单元格允许数字，避免编辑后破坏数值排序。
      return child && (field.key === 'rows' && typeof value === 'number' ? Number.isFinite(value) : validField(child, value))
    }) && field.fields.every(child => row[child.key] !== undefined || child.type === 'checkbox' || child.key === 'minWidth'))) return null
    const copy = JSON.parse(JSON.stringify(value))
    if (key === 'dataPoints') { result.labels = copy.map(row => row.label); result.values = copy.map(row => row.value) }
    else result[key] = copy
  }
  const next = { ...current, ...result }
  if (['trend-chart', 'bar-chart'].includes(type) && next.yMin !== '' && next.yMax !== '' && Number(next.yMin) >= Number(next.yMax)) return null
  if (type === 'select' && result.options) {
    if (next.options.some(option => !option.value.trim()) || new Set(next.options.map(option => option.value)).size !== next.options.length) return null
    if (!next.options.some(option => option.value === next.modelValue && !option.disabled)) result.modelValue = ''
  }
  if (type === 'tabs' && result.panes) {
    if (next.panes.some(pane => !pane.name.trim()) || new Set(next.panes.map(pane => pane.name)).size !== next.panes.length) return null
    if (!next.panes.some(pane => pane.name === next.modelValue && !pane.disabled)) result.modelValue = next.panes.find(pane => !pane.disabled)?.name || ''
  }
  if (type === 'carousel' && result.slides) result.modelValue = Math.max(0, Math.min(next.modelValue || 0, next.slides.length - 1))
  if (type === 'data-table' && result.columns) {
    if (next.columns.some(column => !safeKey(column.prop)) || new Set(next.columns.map(column => column.prop)).size !== next.columns.length) return null
    result.rows = next.rows.map(row => Object.fromEntries(next.columns.map(column => [column.prop, row[column.prop] ?? ''])))
  }
  return result
}

// 用户界面与能力描述共用的分区，不展示尚未实现的接口绑定或事件编排入口。
const dataFields = new Set(['options', 'rows', 'columns', 'slides', 'panes', 'dataPoints', 'items'])
const behaviorFields = new Set(['autoplay', 'interval', 'loop', 'pauseOnHover', 'clearable', 'filterable', 'disabled', 'editable', 'sortable'])
const appearanceFields = new Set(['iconColor', 'clockFontWeight', 'clockLetterSpacing', 'compact', 'progressType', 'strokeWidth', 'progressWidth', 'progressColor', 'trackColor', 'showText', 'textInside', 'showDetail', 'strokeLinecap', 'status', 'striped', 'stripedFlow', 'indeterminate', 'duration', ...metricStyleFields.map(field => field.key), 'size', 'stripe', 'border', 'showHeader', 'type', 'tabPosition', 'stretch', 'arrow', 'indicatorPosition', 'imageFit', 'format',
  'metricLayout', 'iconSource', 'iconSize', 'contentGap', 'avatarSize', 'avatarShape', 'avatarSource', 'fontSize', 'textColor', 'chartColor', 'seriesName', 'chartType', 'smooth', 'lineWidth', 'lineStyle', 'showSymbol', 'symbolSize', 'areaFill', 'areaOpacity', 'barWidth',
  'showLabels', 'labelPosition', 'showLegend', 'legendPosition', 'showTooltip', 'showXAxis', 'xAxisName', 'showYAxis', 'yAxisName', 'axisLabelColor', 'axisFontSize', 'xLabelRotate', 'showSplitLine', 'yMin', 'yMax', 'gridLeft', 'gridRight', 'gridTop', 'gridBottom', 'animation', 'showDataZoom'])
export function getWidgetFieldSection(field) {
  if (['css', 'chart-json'].includes(field.type)) return 'advanced'
  if (dataFields.has(field.key)) return 'data'
  if (behaviorFields.has(field.key)) return 'behavior'
  if (field.style || field.key.startsWith('background') || appearanceFields.has(field.key)) return 'appearance'
  return 'content'
}
export function getWidgetSections(type, props) {
  const fields = getWidgetFields(type, props)
  return [
    { key: 'content', label: '内容' }, { key: 'appearance', label: '外观' },
    { key: 'data', label: '静态数据' }, { key: 'behavior', label: '交互行为' }, { key: 'advanced', label: '高级' },
  ].map(section => ({ ...section, fields: fields.filter(field => getWidgetFieldSection(field) === section.key) })).filter(section => section.fields.length)
}
