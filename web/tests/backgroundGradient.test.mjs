import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { parseBackgroundGradient, validBackgroundGradient, gradientCss } from '../src/utils/backgroundGradient.js'
import { backgroundCss, normalizeBasicAppearance } from '../src/utils/basicAppearance.js'
import { useGridStore } from '../src/stores/gridStore.js'
import { captureAgentContext, executeAgentTools, getAgentCapabilities } from '../src/utils/agentTools.js'

const gradient = 'linear-gradient(135deg, #123456 0%, rgba(0, 180, 255, 0.5) 50%, transparent 100%)'
test('渐变支持方向、透明色、多色标与径向渐变，拒绝资源和非法CSS', () => {
  assert.ok(validBackgroundGradient(''))
  assert.ok(validBackgroundGradient(gradient))
  assert.equal(parseBackgroundGradient('linear-gradient(to right, #fff, #000)').angle, 90)
  assert.deepEqual(parseBackgroundGradient('linear-gradient(red, green, blue)').stops.map(stop => stop.position), [0, 50, 100])
  assert.ok(validBackgroundGradient('radial-gradient(circle at center, #fff 0%, #123456 100%)'))
  assert.ok(validBackgroundGradient(gradientCss(parseBackgroundGradient(gradient))))
  for (const bad of ['red', 'linear-gradient(red)', 'linear-gradient(900deg, red, blue)',
    'linear-gradient(red 80%, blue 20%)', 'linear-gradient(red -1%, blue 100%)',
    'linear-gradient(url(https://example.com/a.png), red)', 'linear-gradient(var(--x), red)',
    'linear-gradient(red, blue);color:red', 'linear-gradient(red, expression(alert(1)))']) assert.equal(validBackgroundGradient(bad), false, bad)
  assert.equal(normalizeBasicAppearance('rectangle', { fill: gradient }), null)
  assert.ok(normalizeBasicAppearance('rectangle', { backgroundGradient: gradient }))
})

test('图片与渐变独立叠加，图片尺寸/平铺不改变渐变的完整覆盖', () => {
  const css = backgroundCss({ fill: '#123456', backgroundGradient: gradient, backgroundImage: 'https://example.com/a.png',
    backgroundSize: 'contain', backgroundRepeat: 'repeat-x', backgroundPosition: 'bottom', backgroundOpacity: .5 })
  assert.ok(css.backgroundImage.startsWith('url('))
  assert.ok(css.backgroundImage.endsWith(gradient))
  assert.equal(css.backgroundSize, 'contain, 100% 100%')
  assert.equal(css.backgroundPosition, 'bottom, center')
  assert.equal(css.backgroundRepeat, 'repeat-x, no-repeat')
  assert.equal(css.opacity, .5)
})

test('AI渐变修改可部分成功、一次撤销、保存模板并重新应用，组合新增保留背景', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const rect = grid.addComponent('rectangle'), chart = grid.addComponent('trend-chart')
  const before = JSON.stringify(grid.modules)
  for (const type of ['rectangle', 'trend-chart']) assert.ok(getAgentCapabilities(grid).find(cap => cap.type === type).style_schema.properties.backgroundGradient)
  const result = executeAgentTools(grid, [{ id: 'gradient', name: 'update_component_style', arguments: { targets: [
    { id: rect, patch: { backgroundGradient: gradient } }, { id: chart, patch: { backgroundGradient: gradient } },
    { id: rect, patch: { backgroundGradient: 'url(https://example.com/a.png)' } },
  ] } }], captureAgentContext(grid).fingerprint)[0]
  assert.deepEqual(result.items.map(item => item.ok), [true, true, false])
  const document = grid.exportTemplateDocument()
  grid.undo()
  assert.equal(JSON.stringify(grid.modules), before)
  grid.redo()
  grid.createPageFromTemplate('渐变模板', document)
  assert.ok(grid.modules.every(module => module.children[0].props.backgroundGradient === gradient))
  const added = executeAgentTools(grid, [{ id: 'metric', name: 'add_component', arguments: { targets: [{ id: 'new-metric', patch: {
    componentType: 'metric-card', layout: { x: 1, y: 1, w: 20, h: 30 }, style: { backgroundGradient: gradient },
  } }] } }], captureAgentContext(grid).fingerprint)[0]
  assert.ok(added.ok, added.message)
  const group = grid.groups.find(group => group.semanticRole === 'metric-composition')
  assert.equal(grid.getModuleById(group.anchorId).children[0].props.backgroundGradient, gradient)
})

test('径向背景保留百分比中心和椭圆形状，编辑后不跳回中心', () => {
  const css = 'radial-gradient(circle at 50% 45%, #0a3a3a 0%, #052828 55%, #031414 100%)'
  assert.ok(validBackgroundGradient(css))
  assert.equal(gradientCss(parseBackgroundGradient(css)), css)
  const ellipse = 'radial-gradient(ellipse at 20% 80%, red 0%, blue 100%)'
  assert.equal(gradientCss(parseBackgroundGradient(ellipse)), ellipse)
  for (const position of ['101% 45%', '-1% 50%', '50% var(--y)']) {
    assert.equal(validBackgroundGradient(`radial-gradient(circle at ${position}, red, blue)`), false)
  }
})
