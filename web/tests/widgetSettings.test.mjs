import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { componentCatalog } from '../src/components/widgets/catalog.js'
import { widgetSettings, normalizeWidgetSettings } from '../src/utils/widgetSettings.js'

const defaults = type => structuredClone(componentCatalog.find(item => item.type === type).defaultProps)

test('所有自定义与 Element Plus 组件有设置定义，设置操作深拷贝并共享撤销和 AI 上下文', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  for (const definition of componentCatalog.filter(item => item.defaultProps)) {
    assert.ok(widgetSettings[definition.type]?.length)
    const id = grid.addComponent(definition.type)
    const other = grid.addComponent(definition.type)
    assert.equal(grid.updateWidgetSettings(id, { title: '新的标题' }), true)
    assert.equal(grid.getModuleById(other).children[0].props.title, definition.defaultProps.title)
    assert.equal(grid.getCanvasContext().elements.find(item => item.instanceId === id).children[0].props.title, '新的标题')
    grid.undo()
    assert.equal(grid.getModuleById(id).children[0].props.title, definition.defaultProps.title)
    grid.redo()
    assert.equal(grid.getModuleById(id).children[0].props.title, '新的标题')
  }
  const id = grid.addComponent('carousel')
  const slides = [{ title: '图片', description: '', image: 'https://example.com/a.png' }]
  assert.equal(grid.updateWidgetSettings(id, { slides }), true)
  slides[0].image = 'changed'
  assert.equal(grid.getModuleById(id).children[0].props.slides[0].image, 'https://example.com/a.png')
})

test('设置校验整体拒绝非法补丁，选项与标签标识必须唯一，表格字段安全且不重复', () => {
  for (const [type, patch] of [
    ['carousel', { title: '不能部分提交', interval: 0 }],
    ['carousel', { slides: [{ title: '', description: '', image: 'javascript:alert(1)' }] }],
    ['carousel', { slides: [null] }],
    ['carousel', { slides: Array(201).fill({ title: '', description: '', image: '' }) }],
    ['select', { options: [{ label: 'a', value: 'same' }, { label: 'b', value: 'same' }] }],
    ['select', { options: [{ label: '空值', value: '' }] }],
    ['tabs', { panes: [{ name: 'x', label: 'a', content: '' }, { name: 'x', label: 'b', content: '' }] }],
    ['data-table', { columns: [{ prop: '__proto__', label: '危险字段' }] }],
    ['data-table', { columns: [{ prop: 'field', label: 'a' }, { prop: 'field', label: 'b' }] }],
    ['data-table', { columns: [null] }],
    ['date-picker', { format: 'unknown' }],
    ['progress-gauge', { total: 0 }],
    ['ranking-list', { items: [{ label: 'a', value: NaN }] }],
    ['metric-card', { unknown: '禁止属性' }],
  ]) assert.equal(normalizeWidgetSettings(type, defaults(type), patch), null, `${type}: ${JSON.stringify(patch)}`)
  setActivePinia(createPinia())
  const grid = useGridStore()
  const id = grid.addComponent('carousel')
  const before = JSON.stringify(grid.modules)
  assert.equal(grid.updateWidgetSettings(id, { title: '不可提交', interval: -1 }), false)
  assert.equal(JSON.stringify(grid.modules), before)
  grid.undo()
  assert.equal(grid.modules.length, 0) // 无效设置没有增加历史。
})

test('修改列表原子修正当前选择、轮播索引及表格数据，图表数据同步分类与数值', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const select = grid.addComponent('select')
  grid.updateWidgetValue(select, 'b')
  grid.updateWidgetSettings(select, { options: [{ label: '新选项', value: 'new' }] })
  assert.equal(grid.getModuleById(select).children[0].props.modelValue, '')
  grid.undo()
  assert.equal(grid.getModuleById(select).children[0].props.modelValue, 'b')
  const tabs = grid.addComponent('tabs')
  grid.updateWidgetSettings(tabs, { panes: [{ label: '新页', name: 'new', content: '' }] })
  assert.equal(grid.getModuleById(tabs).children[0].props.modelValue, 'new')
  const carousel = grid.addComponent('carousel')
  grid.updateWidgetValue(carousel, 2)
  grid.updateWidgetSettings(carousel, { slides: [] })
  assert.equal(grid.getModuleById(carousel).children[0].props.modelValue, 0)
  grid.undo()
  assert.equal(grid.getModuleById(carousel).children[0].props.modelValue, 2)
  const table = grid.addComponent('data-table')
  grid.updateWidgetSettings(table, { columns: [{ prop: 'name', label: '名称' }, { prop: 'newField', label: '新列' }] })
  assert.deepEqual(grid.getModuleById(table).children[0].props.rows[0], { name: '区域 A', newField: '' })
  grid.undo()
  assert.equal(grid.getModuleById(table).children[0].props.rows[0].value, 128)
  const chart = grid.addComponent('trend-chart')
  grid.updateWidgetSettings(chart, { dataPoints: [{ label: '一月', value: 8 }, { label: '二月', value: 12 }] })
  assert.deepEqual(grid.getModuleById(chart).children[0].props.labels, ['一月', '二月'])
  assert.deepEqual(grid.getModuleById(chart).children[0].props.values, [8, 12])
  assert.equal(grid.getModuleById(chart).children[0].props.dataPoints, undefined)
})


test('自定义组件背景共享历史和上下文，非法图片及颜色整体拒绝，支持移除图片和恢复透明', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  for (const type of ['metric-card', 'trend-chart', 'bar-chart', 'ranking-list', 'progress-gauge', 'user-info']) {
    const id = grid.addComponent(type)
    const patch = { backgroundColor: '#123456', backgroundImage: 'https://example.com/bg.png', backgroundSize: 'contain' }
    assert.equal(grid.updateWidgetSettings(id, patch), true)
    const props = () => grid.getModuleById(id).children[0].props
    assert.equal(props().backgroundImage, patch.backgroundImage)
    assert.equal(grid.getCanvasContext().elements.find(item => item.instanceId === id).children[0].props.backgroundColor, '#123456')
    grid.undo()
    assert.equal(props().backgroundColor, 'transparent')
    grid.redo()
    assert.equal(props().backgroundColor, '#123456')
    const previous = JSON.stringify(props())
    assert.equal(grid.updateWidgetSettings(id, { backgroundColor: '#ffffff', backgroundImage: 'javascript:alert(1)' }), false)
    assert.equal(JSON.stringify(props()), previous)
    assert.equal(grid.updateWidgetSettings(id, { backgroundColor: 'url(https://example.com)' }), false)
    assert.equal(grid.updateWidgetSettings(id, { backgroundColor: 'transparent', backgroundImage: '' }), true)
    assert.equal(props().backgroundColor, 'transparent')
    assert.equal(props().backgroundImage, '')
  }
})

test('指标排列和图标通过共用校验，支持撤销、模板保存和重新应用', () => {
  setActivePinia(createPinia())
  const grid = useGridStore(), id = grid.addComponent('metric-card')
  const patch = { metricLayout: 'icon-left', iconSource: 'https://example.com/device.png', iconSize: 48, contentGap: 16 }
  assert.equal(grid.updateWidgetSettings(id, patch), true)
  const props = grid.getModuleById(id).children[0].props
  assert.equal(props.metricLayout, 'icon-left')
  assert.equal(grid.updateWidgetSettings(id, { metricLayout: 'unknown' }), false)
  assert.equal(grid.updateWidgetSettings(id, { iconSource: 'javascript:alert(1)' }), false)
  assert.equal(grid.updateWidgetSettings(id, { iconSize: -1 }), false)
  const doc = grid.exportTemplateDocument()
  grid.undo()
  assert.equal(grid.getModuleById(id).children[0].props.metricLayout, 'classic')
  grid.redo()
  assert.equal(grid.getModuleById(id).children[0].props.iconSource, patch.iconSource)
  grid.createPageFromTemplate('图标指标', doc)
  assert.equal(grid.modules[0].children[0].props.metricLayout, 'icon-left')
  assert.equal(grid.modules[0].children[0].props.iconSource, patch.iconSource)
})


test('指标分部样式校验、撤销与模板往返保留，非法属性原子拒绝', () => {
  setActivePinia(createPinia())
  const grid = useGridStore(), id = grid.addComponent('metric-card')
  const patch = { metricLayout: 'icon-left', valueFontSize: 38, valueColor: 'rgba(0,204,255,0.8)', unitFontSize: 14,
    unitColor: '#ffffff', titleFontWeight: '700', titleFontFamily: 'Microsoft YaHei', titleLetterSpacing: -1,
    noteFontStyle: 'italic', iconOpacity: .5, iconRotation: 30, iconFit: 'cover', nameGap: 10, valueUnitGap: 8, metricTextAlign: 'right' }
  assert.equal(grid.updateWidgetSettings(id, patch), true)
  const changed = JSON.stringify(grid.modules)
  for (const invalid of [{ valueFontSize: 0 }, { valueColor: 'red;position:fixed' }, { titleFontFamily: 'url(https://bad)' }, { iconOpacity: 2 }, { iconRotation: Infinity }]) {
    assert.equal(grid.updateWidgetSettings(id, { unitFontSize: 20, ...invalid }), false)
    assert.equal(JSON.stringify(grid.modules), changed)
  }
  const doc = grid.exportTemplateDocument()
  grid.undo()
  assert.equal(grid.modules[0].children[0].props.valueFontSize, '')
  grid.redo()
  assert.equal(JSON.stringify(grid.modules), changed)
  grid.createPageFromTemplate('样式模板', doc)
  for (const [key, value] of Object.entries(patch)) assert.equal(grid.modules[0].children[0].props[key], value)
  assert.equal(grid.updateWidgetSettings(grid.modules[0].instanceId, { valueFontSize: '', valueColor: '' }), true)
})
