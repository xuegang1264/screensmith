import test from 'node:test'
import assert from 'node:assert/strict'
import postcss from 'postcss'
import { createPinia, setActivePinia } from 'pinia'
import { componentCatalog, componentGroups } from '../src/components/widgets/catalog.js'
import { getWidgetSections, getWidgetFields, normalizeWidgetSettings } from '../src/utils/widgetSettings.js'
import { buildElementStyle, compileComponentCss, parseComponentCss, getElementStyleFields, elementStyleTypes } from '../src/utils/elementStyle.js'
import { useGridStore } from '../src/stores/gridStore.js'
import { captureAgentContext, executeAgentTools, getAgentCapabilities } from '../src/utils/agentTools.js'
import { createProjectPersistence } from '../src/utils/projectPersistence.js'

const defaults = type => componentCatalog.find(item => item.type === type).defaultProps

test('按设计用途分组不丢失或重复组件，属性分区覆盖当前全部字段', () => {
  const menu = componentGroups.flatMap(group => group.components.map(component => component.type))
  assert.deepEqual([...menu].sort(), componentCatalog.map(c => c.type).sort())
  assert.equal(new Set(menu).size, menu.length)
  for (const type of elementStyleTypes) {
    const sections = getWidgetSections(type, defaults(type))
    assert.deepEqual(sections.map(s => s.key), ['content', 'appearance', 'data', 'behavior', 'advanced'].filter(key => sections.some(s => s.key === key)))
    assert.deepEqual(sections.flatMap(s => s.fields.map(f => f.key)).sort(), getWidgetFields(type, defaults(type)).map(f => f.key).sort())
    assert.equal(sections.find(s => s.key === 'advanced').fields[0].key, 'customCss')
    assert.ok(sections.find(s => s.key === 'appearance').fields.some(f => f.key === 'epFontSize'))
    assert.equal(buildElementStyle(type, defaults(type), 'ep-style-empty').trim(), '')
    for (const field of getElementStyleFields(type)) assert.equal(defaults(type)[field.key], '')
  }
})

test('CSS 支持普通规则、分组选择器、组件外框、弹层和常用状态，每个选择器独立限定实例', () => {
  const source = `/* 单实例 */
.el-table th, .el-table .cell { color: rgba(255, 255, 255, .8); padding: 4px 8px; }
:scope { border-radius: 8px; }
:popup .el-select-dropdown__item:hover { background: linear-gradient(90deg, #123456, #654321); }
.el-table > .el-table__inner-wrapper::before { height: 0; }
.el-tabs__item.is-active { color: var(--el-color-primary); }`
  assert.equal(parseComponentCss(source).length, 5)
  const css = compileComponentCss(source, 'ep-style-a')
  const root = postcss.parse(css)
  root.walkRules(rule => {
    for (const selector of rule.selectors) assert.match(selector, /^\.ep-style-a(?:-popper)?(?:\s|\.|:|$)/)
    rule.walkDecls(decl => assert.equal(decl.important, true))
  })
  assert.ok(css.includes('.ep-style-a-popper .el-select-dropdown__item:hover'))
  assert.ok(css.includes('.ep-style-a {border-radius:8px !important;}'))
  assert.equal(compileComponentCss(source, 'ep-style-b').includes('ep-style-a'), false)
})

test('CSS 拒绝全局逃逸、资源加载、脚本、嵌套、破损规则及定位，非法整批不生成部分样式', () => {
  for (const css of [
    '@import "https://example.com/a.css";', '@media screen { .x {color:red;} }',
    '.x { background: url(https://example.com/a.png); }', '.x { background: uRl("/image"); }',
    '.x { color: expression(alert(1)); }', '.x {position: fixed;}', '.x {z-index: 99999;}',
    ':scope + body {color:red}', ':scope:hover ~ .other {color:red}', ':popup + .other {color:red}',
    ':root {color:red}', ':global(.x) {color:red}', '.x { & .y {color:red;} }',
    '.x {color:red} body {color:red', '.x {color:red} }', '.x {color:red;} <script>',
    '.x: {color:red}', '.x > > .y {color:red}', '.x,,.y {color:red}', '.x {unknown: 1}',
    '.x {background: var(--outside)}', '.x { color: r\\65 d; }', '.x { color: rgb(1,2,3; }',
    '.x {color:red !important !important}', '.x {color:red} /* unclosed',
  ]) {
    assert.equal(parseComponentCss(css), null, css)
    assert.equal(compileComponentCss(css, 'ep-style-a'), '', css)
  }
  assert.equal(parseComponentCss('x'.repeat(10001)), null)
  assert.equal(compileComponentCss('.x{color:red}', 'bad} body'), '')
})

test('结构化外观及高级 CSS 作用于实例和弹层，旧配置不变，非法持久化值不参与渲染', () => {
  const table = buildElementStyle('data-table', { epHeaderBackground: '#123456', epHeaderColor: '#ffffff', epHeaderFontSize: 16, epRowHeight: 36, epBorderWidth: 0, customCss: '.el-table th { background-color: #654321; }' }, 'ep-style-table')
  const rules = postcss.parse(table).nodes
  assert.ok(table.includes('--el-table-header-bg-color:#123456'))
  assert.ok(table.includes('font-size:16px'))
  assert.ok(table.includes('height:36px'))
  assert.ok(table.includes('display:none'))
  assert.ok(table.includes(':where(.el-table__inner-wrapper)::before'))
  assert.equal(rules.at(-1).selector, '.ep-style-table .el-table th')
  assert.ok(rules.slice(0, -1).every(r => r.selectors.every(s => s === '.ep-style-table' || s === '.ep-style-table-popper' || s.includes(':where('))))
  const select = buildElementStyle('select', { epPopupBackground: '#112233', epActiveColor: '#00ff00', epFocusBorderColor: '#ff0000' }, 'ep-style-select')
  assert.ok(select.includes('.ep-style-select-popper'))
  assert.ok(select.includes('--el-bg-color-overlay:#112233'))
  assert.ok(select.includes('is-focused'))
  assert.ok(!select.includes('ep-style-table'))
  const date = buildElementStyle('date-picker', { epPlaceholderColor: '#123456' }, 'ep-style-date')
  assert.ok(date.includes(':where(.el-input__inner)::placeholder'))
  assert.equal(buildElementStyle('select', { epFontSize: '30; } body{display:none}', customCss: '@import "x";' }, 'ep-style-a').trim(), '')
})

test('面板与 AI 共用样式范围、范围校验与事务，一次撤销恢复多个组件', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const table = grid.addComponent('data-table')
  const select = grid.addComponent('select')
  const caps = getAgentCapabilities(grid)
  assert.ok(caps.find(c => c.type === 'data-table').description.includes('表头'))
  for (const type of elementStyleTypes) {
    const schema = caps.find(c => c.type === type).style_schema.properties
    for (const field of getElementStyleFields(type)) assert.ok(schema[field.key], `${type}: ${field.key}`)
  }
  assert.equal(caps.find(c => c.type === 'select').style_schema.properties.epHeaderColor, undefined)
  const before = JSON.stringify(grid.modules)
  const calls = [
    { id: 'table', name: 'update_component_style', arguments: { targets: [{ id: table, patch: { border: true, size: 'large', epHeaderBackground: '#123456', epRowHeight: 36, customCss: '.el-table th { font-weight: 700; }' } }] } },
    { id: 'select', name: 'update_component_style', arguments: { targets: [{ id: select, patch: { epPopupBackground: '#112233', epFocusBorderColor: '#ffffff' } }] } },
  ]
  assert.ok(executeAgentTools(grid, calls, captureAgentContext(grid).fingerprint).every(r => r.ok))
  const after = JSON.stringify(grid.modules)
  grid.undo()
  assert.equal(JSON.stringify(grid.modules), before)
  grid.redo()
  assert.equal(JSON.stringify(grid.modules), after)
  const invalid = structuredClone(calls)
  invalid[1].arguments.targets[0].patch.customCss = ':scope + body {color:red}'
  const partial = executeAgentTools(grid, invalid, captureAgentContext(grid).fingerprint)
  assert.equal(partial[0].ok, true)
  assert.equal(partial[1].ok, false)
  assert.equal(JSON.stringify(grid.modules), after)
  assert.equal(normalizeWidgetSettings('data-table', defaults('data-table'), { epRowHeight: -1 }), null)
  assert.equal(normalizeWidgetSettings('select', defaults('select'), { epHeaderColor: '#ffffff' }), null)
  assert.equal(grid.updateWidgetSettings(table, { epHeaderBackground: '', epRowHeight: '', customCss: '' }), true)
})

test('组件样式与 CSS 保存后可恢复，实例运行时标识不写入项目', async () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const id = grid.addComponent('data-table')
  grid.updateWidgetSettings(id, { epHeaderBackground: '#123456', epRowHeight: 36, customCss: '.el-table th { font-size: 16px; }' })
  const map = new Map()
  const storage = { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value) }
  const persistence = () => createProjectPersistence({ storage: () => storage, indexedDB: () => undefined })
  const service = persistence()
  await service.initialize()
  const snapshot = { version: 1, projects: [{ id: 'p', name: '项目', activePageId: 'page', pages: [{ id: 'page', name: '页面', modules: grid.modules }] }] }
  assert.equal(await service.save(snapshot), true)
  const restored = persistence()
  await restored.initialize()
  const module = restored.read().projects[0].pages[0].modules[0]
  assert.equal(module.children[0].props.epRowHeight, 36)
  assert.equal(module.children[0].props.epHeaderBackground, '#123456')
  assert.ok(buildElementStyle('data-table', module.children[0].props, 'ep-style-new').includes('font-size:16px'))
  assert.ok(!JSON.stringify(restored.read()).includes('ep-style-'))
})
