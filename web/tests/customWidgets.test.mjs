import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createPinia, setActivePinia } from 'pinia'
import { createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { parse, compileScript } from '@vue/compiler-sfc'
import { componentCatalog, createComponentModule, getInitialComponentSize } from '../src/components/widgets/catalog.js'
import { elementPlusComponents, validWidgetValue } from '../src/components/widgets/custom/elementPlusCatalog.js'
import { customComponents } from '../src/components/widgets/custom/catalog.js'
import { useGridStore } from '../src/stores/gridStore.js'

// 编译实际 Vue 源码并用 SSR 验证内容。图表底层替身用于检查传给 ECharts 包装组件的 option。
const widgetDir = fileURLToPath(new URL('../src/components/widgets/custom/', import.meta.url))
function sourceModule(filename) {
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor } = parse(source, { filename })
  const compiled = compileScript(descriptor, { id: filename, inlineTemplate: true }).content
  const code = compiled.replace(/from\s+(['"])([^'"]+)\1/g, (_, quote, name) => {
    if (name === '../Chart.vue') {
      const chart = `import { defineComponent, h } from '${import.meta.resolve('vue')}';
        export default defineComponent({ props: ['option'], setup: p => () => h('div', {
          'data-chart-type': p.option.series[0].type,
          'data-points': JSON.stringify(p.option.series[0].data),
          'data-background': p.option.backgroundColor,
        }) });`
      return `from '${'data:text/javascript;base64,' + Buffer.from(chart).toString('base64')}'`
    }
    const url = name.endsWith('.vue') ? sourceModule(path.resolve(path.dirname(filename), name)) : name.startsWith('.') ? new URL(name, pathToFileURL(filename)).href : import.meta.resolve(name)
    return `from '${url}'`
  })
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
}
async function render(key, props) {
  const { default: component } = await import(sourceModule(path.join(widgetDir, `${key}.vue`)))
  return renderToString(createSSRApp(defineComponent({ setup: () => () => h(component, props) })))
}

test('用户信息渲染用户名与头像，无头像或非法地址时显示默认头像', async () => {
  const fallback = await render('UserInfo', { username: '小明' })
  assert.ok(fallback.includes('小明的默认头像'))
  assert.ok(fallback.includes('>小<'))
  assert.ok((await render('UserInfo', { username: ' ' })).includes('用户的默认头像'))
  const image = await render('UserInfo', { username: '<Admin>', avatarSource: 'https://example.com/avatar.png' })
  assert.ok(image.includes('src="https://example.com/avatar.png"'))
  assert.ok(image.includes('&lt;Admin&gt;'))
  const invalid = await render('UserInfo', { username: 'Alice', avatarSource: 'javascript:alert(1)' })
  assert.ok(invalid.includes('Alice的默认头像'))
  assert.ok(!invalid.includes('<img'))
})

test('自定义目录注册项均对应 Vue 源文件，默认数据独立且可序列化', () => {
  assert.equal(new Set(componentCatalog.map((item) => item.type)).size, componentCatalog.length)
  for (const definition of [...customComponents, ...elementPlusComponents]) {
    assert.ok(fs.existsSync(path.join(widgetDir, `${definition.stableKey}.vue`)))
    const first = createComponentModule(definition.type, { x: 1, y: 2 }, 1)
    const second = createComponentModule(definition.type, { x: 1, y: 2 }, 2)
    assert.equal(first.children[0].stableKey, definition.stableKey)
    assert.equal(first.semanticRole, definition.semanticRole)
    assert.equal(first.layout.w, getInitialComponentSize(definition.type).w)
    assert.notEqual(first.instanceId, second.instanceId)
    first.children[0].props.title = '仅修改第一个实例'
    assert.equal(second.children[0].props.title, definition.defaultProps.title)
    if (first.children[0].props.values) {
      first.children[0].props.values[0] = -999
      assert.notEqual(second.children[0].props.values[0], -999)
      assert.notEqual(definition.defaultProps.values[0], -999)
    }
    assert.deepEqual(JSON.parse(JSON.stringify(second)).children[0].props, definition.defaultProps)
  }
})

test('自定义组件共用拖入、选择、批量变换、撤销与 AI 上下文', () => {
  setActivePinia(createPinia())
  const store = useGridStore()
  for (const definition of [...customComponents, ...elementPlusComponents]) {
    store.startComponentDrag(definition.type)
    assert.equal(store.draggingType, definition.type)
    const id = store.addComponent(definition.type, { x: 20, y: 30 })
    assert.equal(store.selectedId, id)
    const context = store.getCanvasContext()
    const element = context.elements.find((item) => item.instanceId === id)
    assert.equal(element.children[0].stableKey, definition.stableKey)
    store.updateLayout([{ i: id, x: 12.5, rotation: 15 }])
    assert.equal(store.getModuleById(id).layout.x, 12.5)
    store.undo()
    assert.equal(store.getModuleById(id).layout.x, 20)
  }
  store.endComponentDrag()
  assert.equal(store.draggingType, '')
})

test('实际指标卡和排行榜 Vue 组件渲染传入数据，排名不修改原数组', async () => {
  const metric = await render('MetricCard', { title: '测试指标', value: 12860, unit: '次', note: '同比增长' })
  assert.ok(metric.includes('12,860') && metric.includes('测试指标') && metric.includes('同比增长'))
  const items = [{ label: '较低区域', value: 5 }, { label: '较高区域', value: 20 }]
  const ranking = await render('RankingList', { title: '测试排行', items })
  assert.ok(ranking.indexOf('较高区域') < ranking.indexOf('较低区域'))
  assert.equal(items[0].label, '较低区域')
})

test('实际进度组件处理正常、超额和无效目标，图表将类型和数据传给 Chart', async () => {
  assert.ok((await render('ProgressGauge', { value: 76, total: 100 })).includes('76%'))
  assert.ok((await render('ProgressGauge', { value: 120, total: 100 })).includes('100%'))
  assert.ok((await render('ProgressGauge', { value: 10, total: 0 })).includes('暂无有效目标'))
  for (const chartType of ['line', 'bar']) {
    const chart = await render('DashboardChart', { chartType, values: [10, 20], labels: ['A', 'B'] })
    assert.ok(chart.includes(`data-chart-type="${chartType}"`))
    assert.ok(chart.includes('data-points="[10,20]"'))
    assert.ok(chart.includes('data-background="transparent"'))
  }
})


test('交互组件校验选择值，状态进入页面、AI 上下文与撤销重做，实例互不污染', () => {
  setActivePinia(createPinia())
  const store = useGridStore()
  for (const [type, value, invalid] of [
    ['select', 'b', 'missing'], ['tabs', 'details', 'missing'],
    ['carousel', 2, 3], ['date-picker', '2026-12-01', '2026-02-30'],
  ]) {
    const id = store.addComponent(type)
    const other = store.addComponent(type)
    const initial = store.getModuleById(id).children[0].props.modelValue
    assert.equal(store.updateWidgetValue(id, invalid), false)
    assert.equal(store.updateWidgetValue(id, value), true)
    assert.equal(store.getModuleById(other).children[0].props.modelValue, initial)
    assert.equal(store.getCanvasContext().elements.find(item => item.instanceId === id).children[0].props.modelValue, value)
    store.undo()
    assert.equal(store.getModuleById(id).children[0].props.modelValue, initial)
    store.redo()
    assert.equal(store.getModuleById(id).children[0].props.modelValue, value)
  }
  assert.equal(validWidgetValue('select', 'a', {}), false)
  assert.equal(validWidgetValue('tabs', 'a', {}), false)
  assert.equal(validWidgetValue('carousel', 0, {}), false)
  assert.equal(validWidgetValue('date-picker', '2024-02-29'), true)
  assert.equal(validWidgetValue('date-picker', '2025-02-29'), false)
  assert.equal(validWidgetValue('rectangle', 'a'), false)
})


test('全部自定义组件渲染背景色和图片，旧页面默认透明且非法图片不进入背景', async () => {
  for (const definition of customComponents) {
    const html = await render(definition.stableKey, {
      ...definition.defaultProps, backgroundColor: '#123456',
      backgroundImage: 'https://example.com/background.png', backgroundSize: 'contain',
    })
    assert.ok(html.includes('background-color:#123456'), definition.type)
    assert.ok(html.includes('https://example.com/background.png'), definition.type)
    assert.ok(html.includes('background-size:contain'), definition.type)
    const old = { ...definition.defaultProps }
    delete old.backgroundColor
    delete old.backgroundImage
    delete old.backgroundSize
    assert.ok((await render(definition.stableKey, old)).includes('background-color:transparent'), definition.type)
  }
  const invalid = await render('MetricCard', { backgroundImage: 'javascript:alert(1)' })
  assert.ok(invalid.includes('background-image:none'))
  assert.ok(!invalid.includes('javascript:'))
})


test('自定义背景透明度只作用于独立背景层，保留图片位置、平铺及旧拉伸设置', async () => {
  const html = await render('MetricCard', {
    backgroundColor: 'rgba(20, 40, 60, 0.5)', backgroundImage: 'https://example.com/bg.png',
    backgroundOpacity: .35, backgroundPosition: 'bottom', backgroundRepeat: 'repeat-x', backgroundSize: 'fill', value: 123,
  })
  assert.match(html, /class="widget-background"[^>]*opacity:0.35/)
  assert.ok(html.includes('background-position:bottom'))
  assert.ok(html.includes('background-repeat:repeat-x'))
  assert.ok(html.includes('background-size:100% 100%'))
  assert.ok(!/class="widget-content"[^>]*opacity:/.test(html))
})

test('指标卡支持多种排列：图标、数值单位与指标名称，旧样式保持说明', async () => {
  const props = { title: '在线设备', value: 12860, unit: '台', note: '同比增长' }
  for (const metricLayout of ['stacked', 'icon-left', 'icon-right', 'icon-top']) {
    const html = await render('MetricCard', { ...props, metricLayout, iconSource: 'https://example.com/device.png', iconSize: 48, contentGap: 16 })
    assert.ok(html.includes(`metric-${metricLayout}`))
    assert.ok(html.includes('class="metric-title"') && html.includes('>在线设备</p>'))
    assert.ok(html.indexOf('12,860') < html.indexOf('class="metric-title"'))
    assert.equal(html.includes('同比增长'), false)
    assert.equal(html.includes('src="https://example.com/device.png"'), metricLayout !== 'stacked')
    if (metricLayout !== 'stacked') assert.ok(html.includes('width:48px;height:48px'))
  }
  const old = await render('MetricCard', props)
  assert.ok(old.includes('metric-classic') && old.includes('同比增长'))
  assert.ok(!old.includes('class="metric-title"'))
  const fallback = await render('MetricCard', { ...props, metricLayout: 'icon-left', iconSource: 'javascript:alert(1)' })
  assert.ok(fallback.includes('默认指标图标'))
  assert.ok(!fallback.includes('javascript:'))
})


test('指标各部分独立渲染样式，图片颜色保留，旧页面沿用默认字号', async () => {
  const html = await render('MetricCard', { metricLayout: 'icon-left', title: '在线设备', value: 12860, unit: '台',
    iconSize: 48, iconOpacity: .4, iconRotation: 15, iconColor: '#00ccff',
    valueFontFamily: 'monospace', valueFontSize: 36, valueFontWeight: '700', valueColor: '#ffcc00', valueLetterSpacing: 2,
    unitFontSize: 14, unitColor: '#abcdef', unitFontStyle: 'italic', unitOpacity: .6,
    titleFontSize: 18, titleColor: '#ffffff', titleFontWeight: '500', titleLineHeight: 1.8,
    valueUnitGap: 10, nameGap: 12, metricTextAlign: 'right' })
  assert.match(html, /<strong style="[^"]*font-family:monospace;[^"]*font-size:36px;[^"]*color:#ffcc00;[^"]*letter-spacing:2px/)
  assert.match(html, /class="metric-unit" style="[^"]*font-size:14px;[^"]*color:#abcdef;[^"]*font-style:italic;[^"]*opacity:0.6/)
  assert.match(html, /class="metric-title" style="[^"]*font-size:18px;[^"]*color:#ffffff;[^"]*line-height:1.8/)
  assert.ok(html.includes('opacity:0.4') && html.includes('rotate(15deg)') && html.includes('color:#00ccff'))
  assert.ok(html.includes('text-align:right;gap:12px') && html.includes('gap:10px;justify-content:flex-end'))
  const image = await render('MetricCard', { metricLayout: 'icon-left', iconSource: 'https://example.com/icon.png', iconFit: 'cover', iconColor: '#ff0000' })
  assert.ok(image.includes('object-fit:cover') && !image.includes('color:#ff0000'))
  const legacy = await render('MetricCard', { value: 10, note: '说明' })
  assert.ok(!legacy.includes('font-size:') && legacy.includes('说明'))
})

test('基础进度条实际使用 Element Plus，支持线形、环形、仪表盘及实例外观', async () => {
  const line = await render('ProgressGauge', { value: 30, total: 60, showDetail: false, progressColor: '#ff0000', trackColor: '#123456', strokeWidth: 12, epFontSize: 18, epTextColor: '#ffffff' })
  assert.ok(line.includes('el-progress--line'))
  assert.ok(line.includes('50%'))
  assert.ok(line.includes('--progress-track:#123456'))
  assert.ok(line.includes('background-color:#ff0000'))
  assert.ok(line.includes('font-size:18px'))
  assert.ok(!line.includes('30 / 60'))
  const circle = await render('ProgressGauge', { progressType: 'circle', progressWidth: 160, value: 25, total: 100 })
  assert.ok(circle.includes('el-progress--circle'))
  assert.ok(circle.includes('width:160px'))
  const dashboard = await render('ProgressGauge', { progressType: 'dashboard', value: 120, total: 100 })
  assert.ok(dashboard.includes('el-progress--dashboard'))
  assert.ok(dashboard.includes('100%'))
})

test('旧版排行榜渲染也复用原生 Progress，紧凑模式去除外框且不重复显示百分比', async () => {
  const html = await render('RankingList', { items: [{ label: 'A', value: 100 }, { label: 'B', value: 25 }, { label: '零', value: 0 }] })
  assert.equal((html.match(/class="el-progress el-progress--line/g) || []).length, 3)
  assert.ok(html.includes('progress-compact'))
  assert.ok(html.includes('aria-valuenow="25"'))
  assert.ok(html.includes('aria-valuenow="0"'))
  assert.ok(!html.includes('class="el-progress__text"'))
})

test('实时时钟渲染左侧图标和完整时间，支持图片图标与颜色字号', async () => {
  const html = await render('LiveClock', { iconColor: '#abcdef', textColor: '#123456', fontSize: 24 })
  assert.match(html, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/)
  assert.ok(html.indexOf('clock-icon') < html.indexOf('<time'))
  assert.ok(html.includes('<svg'))
  assert.ok(html.includes('font-size:24px'))
  assert.ok(html.includes('color:#123456'))
  const image = await render('LiveClock', { iconSource: 'https://example.com/clock.png' })
  assert.ok(image.includes('src="https://example.com/clock.png"'))
  assert.ok(!(await render('LiveClock', { iconSource: 'javascript:alert(1)' })).includes('src="javascript:'))
})
