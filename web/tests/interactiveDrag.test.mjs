import test from 'node:test'
import assert from 'node:assert/strict'
import { bindInteractiveDrag } from '../src/utils/interactiveDrag.js'

class Hub {
  handlers = new Map()
  addEventListener(name, handler) { const set = this.handlers.get(name) || new Set(); set.add(handler); this.handlers.set(name, set) }
  removeEventListener(name, handler) { this.handlers.get(name)?.delete(handler) }
  dispatch(name, event = {}) { for (const handler of [...(this.handlers.get(name) || [])]) handler(event) }
}
function setup({ selected = false, editable = false, locked = false } = {}) {
  const doc = new Hub()
  doc.defaultView = { MouseEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init) } } }
  const item = { dataset: { elementId: 'widget' } }
  const target = { closest(selector) {
    if (selector === '[data-canvas-interactive]') return {}
    if (selector === '.canvas-item') return item
    return editable ? {} : null
  } }
  const stage = new Hub()
  stage.ownerDocument = doc
  stage.querySelectorAll = () => [item]
  const store = { selectedIds: selected ? ['widget'] : [], getModuleById: () => ({ layout: { draggable: !locked } }),
    selectModule(id) { this.selectedIds = [id] } }
  const calls = []
  const moveable = { target: selected ? item : null, dragStart: event => calls.push(event), waitToChangeTarget: () => Promise.resolve() }
  const binding = bindInteractiveDrag({ stage, store, moveable, sync() { moveable.target = item } })
  const down = () => stage.dispatch('mousedown', { target, button: 0, clientX: 100, clientY: 200 })
  const move = (x, y) => doc.dispatch('mousemove', { clientX: x, clientY: y, preventDefault() {} })
  const click = () => {
    let prevented = false
    doc.dispatch('click', { preventDefault() { prevented = true }, stopImmediatePropagation() {} })
    return prevented
  }
  return { doc, stage, store, item, calls, binding, down, move, click }
}

test('普通点击与小于阈值的移动保留控件点击，不接管 Moveable', () => {
  const t = setup()
  t.down()
  t.move(102, 201)
  t.doc.dispatch('mouseup')
  assert.equal(t.calls.length, 0)
  assert.equal(t.click(), false)
  t.binding.destroy()
})

test('从未选中的控件内容拖动会选择组件并从原始坐标交给 Moveable，拖后不触发点击', async () => {
  const t = setup()
  t.down()
  t.move(120, 220)
  await Promise.resolve()
  assert.deepEqual(t.store.selectedIds, ['widget'])
  assert.equal(t.calls.length, 1)
  assert.equal(t.calls[0].target, t.item)
  assert.equal(t.calls[0].clientX, 100)
  assert.equal(t.calls[0].clientY, 200)
  t.move(140, 250)
  assert.equal(t.calls.length, 1)
  t.doc.dispatch('mouseup')
  assert.equal(t.click(), true)
  assert.equal(t.click(), false)
  t.binding.destroy()
})

test('已选中控件直接交接，保持已有多选，文本输入和锁定组件不接管', () => {
  const selected = setup({ selected: true })
  selected.store.selectedIds.push('another-widget')
  selected.down()
  selected.move(106, 200)
  assert.equal(selected.calls.length, 1)
  assert.deepEqual(selected.store.selectedIds, ['widget', 'another-widget'])
  selected.binding.destroy()
  for (const options of [{ editable: true }, { locked: true }]) {
    const t = setup(options)
    t.down()
    t.move(200, 200)
    assert.equal(t.calls.length, 0)
    assert.equal(t.click(), false)
    t.binding.destroy()
  }
})

test('等待切换目标期间松开、取消或卸载，不会延迟启动过期拖动，事件监听会清理', async () => {
  for (const action of ['release', 'cancel', 'destroy']) {
    const t = setup()
    t.down()
    t.move(120, 220)
    if (action === 'release') t.doc.dispatch('mouseup')
    else t.binding[action]()
    await Promise.resolve()
    assert.equal(t.calls.length, 0)
    t.binding.destroy()
    for (const handlers of [...t.doc.handlers.values(), ...t.stage.handlers.values()]) assert.equal(handlers.size, 0)
  }
})
