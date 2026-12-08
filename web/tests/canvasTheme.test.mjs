import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import postcss from 'postcss'

const read = name => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
function variables(css, selectors) {
  const values = {}
  postcss.parse(css).walkRules(rule => {
    if (rule.selectors.some(selector => selectors.includes(selector))) rule.walkDecls(decl => {
      if (decl.prop.startsWith('--')) values[decl.prop] = decl.value
    })
  })
  return values
}
function resolve(value, values) {
  let result = value
  for (let i = 0; i < 20 && result.includes('var('); i++) result = result.replace(/var\((--[\w-]+)(?:,\s*([^)]*))?\)/g, (_, name, fallback) => values[name] ?? fallback ?? '')
  return result
}

test('固定编辑器配色下，画布与浮层保持独立的自定义及 Element Plus 色值', () => {
  const canvas = variables(read('canvas-theme.css'), ['[data-canvas-theme="light"]', '.canvas-theme'])
  const editor = { ...variables(read('style.css'), [':root']), ...variables(read('element-plus-theme.css'), [':root']) }
  const isolated = { ...editor, ...canvas }
  assert.equal(resolve(isolated['--el-color-primary'], isolated), '#409eff')
  assert.equal(isolated['--bg'], '#ffffff')
  assert.notEqual(editor['--bg'], isolated['--bg'])
  const screen = read('components/screen/ScreenCanvas.vue')
  assert.ok(screen.includes('data-canvas-theme="light"'))
  assert.match(screen, /background:\s*#ffffff/)
  assert.match(screen, /background-image:\s*none/)
  assert.ok(read('components/widgets/custom/shared/ElementStyleFrame.vue').includes('`canvas-theme ${scope}-popper`'))
  for (const name of ['SelectWidget', 'DatePickerWidget']) assert.ok(read(`components/widgets/custom/${name}.vue`).includes(':popper-class="popperClass"'))
  assert.ok(read('components/widgets/custom/DataTableWidget.vue').includes(':tooltip-options="{ popperClass }"'))
})
