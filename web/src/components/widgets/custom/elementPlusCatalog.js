import { getElementStyleDefaults } from '../../../utils/elementStyle.js'
import { widgetBackgroundDefaults } from '../../../utils/widgetBackground.js'
// 将通用 UI 组件包装成画布元素；保存纯数据，组件实例由 Vue 注册表管理。
export const elementPlusComponents = [
  { type: 'carousel', label: '轮播图', stableKey: 'CarouselWidget', previewText: '◀ 轮播 ▶',
    description: '轮播展示内容，支持预览自动播放', w: 16, h: 22.5, defaultSize: { width: 320, height: 180 }, semanticRole: 'carousel',
    defaultProps: { title: '内容轮播', modelValue: 0, autoplay: false, interval: 4000, loop: true, pauseOnHover: true, arrow: 'always', indicatorPosition: '', imageFit: 'cover', slides: [
      { title: '业务概览', description: '展示关键指标和业务动态', image: '' },
      { title: '运行监控', description: '展示实时状态和重要信息', image: '' },
      { title: '趋势分析', description: '展示数据变化和发展趋势', image: '' },
    ] } },
  { type: 'select', label: '下拉框', stableKey: 'SelectWidget', previewText: '选择区域 ▾',
    description: 'Element Plus 可搜索下拉选择，选择结果随页面保存', w: 10, h: 4, defaultSize: { width: 200, height: 32 }, semanticRole: 'filter',
    defaultProps: { title: '区域筛选', modelValue: '', placeholder: '请选择区域', clearable: true, filterable: true, disabled: false, size: 'default', options: [
      { label: '区域 A', value: 'a' }, { label: '区域 B', value: 'b' }, { label: '区域 C', value: 'c' },
    ] } },
  { type: 'date-picker', label: '日期选择器', stableKey: 'DatePickerWidget', previewText: '选择日期',
    description: 'Element Plus 日期选择，保存为 YYYY-MM-DD', w: 11, h: 4, defaultSize: { width: 220, height: 32 }, semanticRole: 'filter',
    defaultProps: { title: '日期筛选', modelValue: '', placeholder: '请选择日期', clearable: true, editable: true, disabled: false, size: 'default', format: 'YYYY-MM-DD' } },
  { type: 'data-table', label: '数据表格', stableKey: 'DataTableWidget', previewText: '数据列表',
    description: 'Element Plus 表格，支持排序和滚动', w: 18, h: 22.5, defaultSize: { width: 360, height: 180 }, semanticRole: 'table',
    defaultProps: { title: '运行数据', stripe: false, border: false, showHeader: true, sortable: true, size: 'small', columns: [
      { prop: 'name', label: '名称' }, { prop: 'value', label: '数量' }, { prop: 'status', label: '状态' },
    ], rows: [
      { name: '区域 A', value: 128, status: '正常' }, { name: '区域 B', value: 96, status: '正常' },
      { name: '区域 C', value: 75, status: '待处理' }, { name: '区域 D', value: 62, status: '正常' },
    ] } },
  { type: 'tabs', label: '标签页', stableKey: 'TabsWidget', previewText: '概览｜详情',
    description: '按标签展示内容，预览时点击切换', w: 15, h: 17.5, defaultSize: { width: 300, height: 140 }, semanticRole: 'tabs',
    defaultProps: { title: '信息分区', modelValue: 'overview', type: '', tabPosition: 'top', stretch: false, panes: [
      { name: 'overview', label: '概览', content: '在这里展示业务概览内容。' },
      { name: 'details', label: '详情', content: '在这里展示详细数据与说明。' },
      { name: 'notice', label: '公告', content: '在这里展示通知和公告。' },
    ] } },
].map(definition => ({ ...definition, defaultProps: { ...widgetBackgroundDefaults, ...getElementStyleDefaults(definition.type), ...definition.defaultProps } }))

export function validWidgetValue(type, value, props = {}) {
  if (type === 'select') return typeof value === 'string' && (value === '' || Array.isArray(props.options) && props.options.some(option => option.value === value && !option.disabled))
  if (type === 'tabs') return typeof value === 'string' && Array.isArray(props.panes) && props.panes.some(pane => pane.name === value && !pane.disabled)
  if (type === 'carousel') return Number.isInteger(value) && value >= 0 && Array.isArray(props.slides) && value < props.slides.length
  if (type === 'date-picker') {
    if (value === '') return true
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
  }
  return false
}
