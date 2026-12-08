import test from 'node:test'
import assert from 'node:assert/strict'
import * as echarts from 'echarts'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { buildChartOption, validChartJson } from '../src/utils/chartOptions.js'
import { useGridStore } from '../src/stores/gridStore.js'
import { getWidgetFields } from '../src/utils/widgetSettings.js'

test('常用设置生成实际 ECharts Option，区分折线与柱状配置', () => {
  const line = buildChartOption({ chartType: 'line', values: [5, 9], labels: ['a', 'b'], chartColor: '#ff0000', smooth: false,
    lineWidth: 4, lineStyle: 'dashed', showSymbol: false, areaFill: true, areaOpacity: 0.4, showLabels: true,
    showLegend: true, legendPosition: 'bottom', showDataZoom: true, yMin: '0', yMax: '100', xLabelRotate: 30 })
  assert.deepEqual(line.series[0].lineStyle, { color: '#ff0000', width: 4, type: 'dashed' })
  assert.deepEqual(line.series[0].areaStyle, { color: '#ff0000', opacity: 0.4 })
  assert.equal(line.series[0].smooth, false)
  assert.equal(line.series[0].showSymbol, false)
  assert.equal(line.series[0].label.show, true)
  assert.equal(line.yAxis.min, 0)
  assert.equal(line.yAxis.max, 100)
  assert.equal(line.xAxis.axisLabel.rotate, 30)
  assert.equal(line.legend.bottom, 0)
  assert.equal(line.dataZoom.length, 2)
  assert.equal(line.grid.bottom, 68)
  const bar = buildChartOption({ chartType: 'bar', barWidth: 42 })
  assert.equal(bar.series[0].barMaxWidth, 42)
  assert.equal(bar.series[0].lineStyle, undefined)
  assert.equal(bar.xAxis.boundaryGap, true)
  assert.equal(bar.yAxis.min, undefined)
  assert.equal(getWidgetFields('bar-chart', { chartType: 'bar' }).some(field => field.key === 'smooth'), false)
})

test('高级对象递归合并，数组替换，清除后恢复常用项，输入不被修改', () => {
  const advanced = { xAxis: { axisLabel: { color: '#00ff00' } }, series: [{ type: 'bar', data: [1, 2] }] }
  const option = buildChartOption({ chartColor: '#ff0000', labels: ['a', 'b'], advancedOption: advanced })
  assert.equal(option.xAxis.axisLabel.color, '#00ff00')
  assert.equal(option.xAxis.axisLabel.hideOverlap, true)
  assert.deepEqual(option.xAxis.data, ['a', 'b'])
  assert.deepEqual(option.series, advanced.series)
  option.series[0].data[0] = 999
  assert.equal(advanced.series[0].data[0], 1)
  assert.equal(buildChartOption({ advancedOption: {} }).series[0].type, 'line')
  for (const invalid of [null, [], 'text', { series: 'wrong' }, { series: [null] }, { xAxis: false }, { value: NaN },
    { formatter() {} }, JSON.parse('{"__proto__":{"bad":true}}')]) assert.equal(validChartJson(invalid), false)
})

test('实际 ECharts SVG 渲染常用与高级配置，不依赖浏览器 DOM', () => {
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 320, height: 200 })
  try {
    chart.setOption(buildChartOption({ labels: ['A', 'B'], values: [3, 8], chartColor: '#ff0000', animation: false,
      areaFill: true, advancedOption: { title: { text: '高级图表' } } }))
    const svg = chart.renderToSVGString()
    assert.ok(svg.includes('高级图表'))
    assert.ok(svg.includes('#ff0000'))
    chart.setOption(buildChartOption({ chartType: 'bar', labels: ['A', 'B'], values: [1, 2], animation: false }), true)
    assert.ok(chart.renderToSVGString().includes('<svg'))
  } finally { chart.dispose() }
})

test('图表设置校验原子提交，共享撤销、AI 上下文与刷新持久化', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  let saved
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => saved, setItem: (_, value) => { saved = value } } })
  try {
    setActivePinia(createPinia())
    const grid = useGridStore()
    const id = grid.addComponent('trend-chart')
    const inputOption = { tooltip: { show: false } }
    assert.equal(grid.updateWidgetSettings(id, { lineWidth: 5, chartColor: '#112233', advancedOption: inputOption }), true)
    inputOption.tooltip.show = true
    assert.equal(grid.getModuleById(id).children[0].props.advancedOption.tooltip.show, false)
    assert.equal(grid.getCanvasContext().elements[0].children[0].props.lineWidth, 5)
    grid.undo()
    assert.equal(grid.getModuleById(id).children[0].props.lineWidth, 2)
    grid.redo()
    for (const patch of [{ lineWidth: -1 }, { areaOpacity: 2 }, { advancedOption: [] }, { chartColor: 'bad' }, { yMin: '9', yMax: '5' }]) {
      assert.equal(grid.updateWidgetSettings(id, patch), false)
    }
    assert.equal(grid.getModuleById(id).children[0].props.lineWidth, 5)
    await nextTick()
    setActivePinia(createPinia())
    const restored = useGridStore().getModuleById(id).children[0].props
    assert.equal(restored.chartColor, '#112233')
    assert.deepEqual(restored.advancedOption, { tooltip: { show: false } })
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
})

test('AI新增环形图经过真实校验和store，ECharts渲染多色扇区并支持撤销', async () => {
  const { captureAgentContext, executeAgentTools } = await import('../src/utils/agentTools.js')
  setActivePinia(createPinia())
  const grid = useGridStore()
  const advancedOption = {
    xAxis: [], yAxis: [], grid: [], color: ['#22ccaa', '#ff8800'],
    legend: { show: true, data: ['农机', '设备'] },
    series: [{ type: 'pie', radius: ['45%', '70%'], label: { show: false },
      data: [{ name: '农机', value: 3 }, { name: '设备', value: 7 }] }],
  }
  const results = executeAgentTools(grid, [{ id: 'ring-add', name: 'add_component', arguments: { targets: [{
    id: 'ring-ref', patch: { componentType: 'bar-chart', layout: { x: 0, y: 0, w: 20, h: 30 },
      settings: { animation: false, advancedOption } },
  }] } }], captureAgentContext(grid).fingerprint)
  assert.equal(results[0].ok, true, results[0].message)
  const id = results[0].items[0].created_ids[0]
  const props = grid.getModuleById(id).children[0].props
  assert.deepEqual(props.advancedOption, advancedOption)
  const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 320, height: 240 })
  try {
    chart.setOption(buildChartOption(props))
    const svg = chart.renderToSVGString()
    assert.ok(svg.includes('#22ccaa'))
    assert.ok(svg.includes('#ff8800'))
    assert.ok(svg.includes('农机'))
    assert.deepEqual(chart.getOption().xAxis, [])
  } finally { chart.dispose() }
  grid.undo()
  assert.equal(grid.getModuleById(id), undefined)
})
