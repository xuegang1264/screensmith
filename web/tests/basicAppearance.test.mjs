import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { parse, compileScript } from '@vue/compiler-sfc'
import { getBasicAppearance, normalizeBasicAppearance, validImageSource } from '../src/utils/basicAppearance.js'
import { useGridStore } from '../src/stores/gridStore.js'

const sourceUrl = new URL('../src/components/widgets/BasicElement.vue', import.meta.url)
const { descriptor } = parse(fs.readFileSync(sourceUrl, 'utf8'))
const code = compileScript(descriptor, { id: 'appearance-check', inlineTemplate: true }).content
  .replace(/from\s+(['"])([^'"]+)\1/g, (_, q, name) => `from '${name.startsWith('.') ? new URL(name, sourceUrl).href : import.meta.resolve(name)}'`)
const { default: BasicElement } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
const image = 'data:image/png;base64,iVBORw0KGgo='

function store() { setActivePinia(createPinia()); return useGridStore() }
function render(props) { return renderToString(createSSRApp({ render: () => h(BasicElement, props) })) }

test('缺省样式不包含真实边框，直线保留线条，显式边框按组件类型校验', () => {
  const defaults = getBasicAppearance('rectangle', { fill: '#112233' })
  assert.equal(defaults.fill, '#112233')
  assert.equal(defaults.stroke, '#9ca3af')
  assert.equal(defaults.borderStyle, 'none')
  assert.equal(getBasicAppearance('line').borderStyle, 'solid')
  assert.equal(getBasicAppearance('rectangle', { borderStyle: 'dashed' }).borderStyle, 'dashed')
  assert.equal(getBasicAppearance('rectangle').fill, 'transparent')
  assert.equal(normalizeBasicAppearance('metric-card', { fill: '#fff' }), null)
  assert.deepEqual(normalizeBasicAppearance('line', { backgroundImage: image }), { backgroundImage: image })
  assert.equal(normalizeBasicAppearance('circle', { borderRadius: 8 }), null)
  assert.equal(normalizeBasicAppearance('rectangle', { fontSize: 20 }), null)
  assert.equal(normalizeBasicAppearance('text', { opacity: NaN }), null)
  assert.equal(normalizeBasicAppearance('text', { borderStyle: 'invalid' }), null)
  assert.equal(normalizeBasicAppearance('text', { constructor: 1 }), null)
  assert.deepEqual(normalizeBasicAppearance('text', { opacity: 2, fontSize: 2, borderWidth: -2 }), { opacity: 1, fontSize: 8, borderWidth: 0 })
})

test('图片允许网页地址与持久化图片数据，拒绝临时地址和无效来源', () => {
  assert.ok(validImageSource('https://example.com/a.png'))
  assert.ok(validImageSource(image))
  assert.ok(validImageSource(''))
  for (const source of ['blob:temporary', 'javascript:alert(1)', 'data:text/html;base64,abcd', 'file:///tmp/a.png', 'not a url']) assert.equal(validImageSource(source), false)
})

test('样式修改可撤销重做并提供给 AI，不影响其他组件；无效批量属性整体拒绝', () => {
  const grid = store()
  const a = grid.addComponent('rectangle')
  const b = grid.addComponent('circle')
  const patch = { fill: '#123456', stroke: '#abcdef', borderWidth: 3, borderStyle: 'solid', backgroundImage: image, backgroundOpacity: 0.4, opacity: 0.8 }
  assert.ok(grid.updateBasicStyle(a, patch))
  assert.equal(grid.getModuleById(b).children[0].props.fill, 'transparent')
  const props = grid.getCanvasContext().elements.find(element => element.instanceId === a).children[0].props
  for (const [key, value] of Object.entries(patch)) assert.equal(props[key], value)
  grid.undo()
  assert.equal(grid.getModuleById(a).children[0].props.fill, 'transparent')
  grid.redo()
  assert.equal(grid.getModuleById(a).children[0].props.backgroundImage, image)
  assert.equal(grid.updateBasicStyle(a, { fill: '#fff', borderStyle: 'invalid' }), false)
  assert.equal(grid.getModuleById(a).children[0].props.fill, '#123456')
  const custom = grid.addComponent('metric-card')
  assert.equal(grid.updateBasicStyle(custom, { fill: '#fff' }), false)
})

test('实际基础组件渲染边框、背景图及独立背景透明度，文字样式映射到内容', async () => {
  const html = await render({ kind: 'button', text: '测试按钮', fill: '#123456', stroke: '#abcdef',
    borderStyle: 'solid', borderWidth: 3, borderRadius: 12, backgroundImage: image,
    backgroundSize: 'contain', backgroundPosition: 'top', backgroundRepeat: 'repeat-x',
    backgroundOpacity: 0.4, opacity: 0.8, color: '#ffffff', fontSize: 30, fontWeight: '700', textAlign: 'right' })
  for (const value of ['border-color:#abcdef', 'border-width:3px', 'border-style:solid', 'border-radius:12px', 'background-color:#123456',
    'background-size:contain', 'background-position:top', 'background-repeat:repeat-x', 'opacity:0.4', 'opacity:0.8',
    'color:#ffffff', 'font-size:30px', 'font-weight:700', 'text-align:right', '测试按钮', 'data:image/png;base64']) assert.ok(html.includes(value), value)
})

test('圆形使用独立裁剪 ID，描边支持实线虚线及无边框；直线同步颜色粗细', async () => {
  const dashed = await render({ kind: 'circle', backgroundImage: image, borderStyle: 'dashed', borderWidth: 4 })
  assert.ok(dashed.includes('clipPath') && dashed.includes('foreignObject') && dashed.includes('stroke-dasharray="5 4"'))
  const noBorder = await render({ kind: 'circle', borderStyle: 'none' })
  assert.ok(noBorder.includes('stroke-width="0"'))
  const line = await render({ kind: 'line', stroke: '#112233', borderStyle: 'dotted', borderWidth: 6 })
  assert.ok(line.includes('border-top-color:#112233') && line.includes('border-top-width:6px') && line.includes('border-top-style:dotted'))
})


test('直线的背景独立铺满组件矩形区域，线条描边与背景不透明度互不影响', async () => {
  const html = await render({ kind: 'line', fill: '#123456', backgroundImage: image, backgroundOpacity: .3, stroke: '#abcdef', borderWidth: 3 })
  assert.ok(html.includes('background-color:#123456'))
  assert.ok(html.includes('opacity:0.3'))
  assert.ok(html.includes('border-top-color:#abcdef'))
  assert.ok(html.includes('border-top-width:3px'))
})

test('文本字间距支持小数和负值，渲染、撤销及模板保存一致', async () => {
  const grid = store(), id = grid.addComponent('text')
  assert.equal(getBasicAppearance('text').letterSpacing, 0)
  assert.equal(normalizeBasicAppearance('rectangle', { letterSpacing: 2 }), null)
  assert.equal(normalizeBasicAppearance('text', { letterSpacing: NaN }), null)
  assert.equal(grid.updateBasicStyle(id, { letterSpacing: 2.5 }), true)
  assert.match(await render({ kind: 'text', text: '大屏标题', letterSpacing: 2.5 }), /letter-spacing:2.5px/)
  const doc = grid.exportTemplateDocument()
  assert.equal(doc.modules[0].children[0].props.letterSpacing, 2.5)
  grid.undo()
  assert.equal(grid.getModuleById(id).children[0].props.letterSpacing, undefined)
  grid.redo()
  assert.equal(grid.getModuleById(id).children[0].props.letterSpacing, 2.5)
  assert.deepEqual(normalizeBasicAppearance('text', { letterSpacing: -2 }), { letterSpacing: -2 })
})
