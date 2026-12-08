import test from 'node:test'
import assert from 'node:assert/strict'
import { floatingPanel } from '../src/utils/floatingPanel.js'

function setup(withObserver = false) {
  let resize, disconnected = false
  const listeners = new Map()
  const view = {
    innerWidth: 1200, innerHeight: 800,
    addEventListener(name, handler) { listeners.set(name, handler) },
    removeEventListener(name) { listeners.delete(name) },
  }
  if (withObserver) view.ResizeObserver = class {
    constructor(callback) { resize = callback }
    observe() {}
    disconnect() { disconnected = true }
  }
  let down
  const style = {}
  const handle = {}
  const element = {
    ownerDocument: { defaultView: view }, style,
    classList: { add() {}, remove() {} },
    contains: target => target === handle,
    getBoundingClientRect: () => ({ left: parseFloat(style.left ?? 800), top: parseFloat(style.top ?? 76), width: parseFloat(style.width ?? 360), height: parseFloat(style.height ?? 620) }),
    addEventListener(name, handler) { down = handler },
    removeEventListener() { down = null },
  }
  const event = (x, y, control = false) => ({
    pointerId: 1, button: 0, clientX: x, clientY: y,
    target: { closest: selector => selector === '[data-floating-handle]' ? handle : control ? {} : null },
    preventDefault() {}, stopPropagation() {},
  })
  floatingPanel.mounted(element)
  return { element, view, listeners, event, resize: () => resize(), disconnected: () => disconnected, down: (...args) => down(...args) }
}

test('工具窗可移出画布区域，按视口约束并在窗口缩小时保持可见', () => {
  const { element, view, listeners, event, down } = setup()
  down(event(810, 86))
  listeners.get('pointermove')(event(10, 10))
  assert.equal(element.style.left, '0px')
  assert.equal(element.style.top, '0px')
  listeners.get('pointermove')(event(2000, 2000))
  assert.equal(element.style.left, '840px')
  assert.equal(element.style.top, '180px')
  listeners.get('pointerup')(event(2000, 2000))
  assert.equal(listeners.has('pointermove'), false)
  view.innerWidth = 600
  view.innerHeight = 700
  listeners.get('resize')()
  assert.equal(element.style.left, '240px')
  assert.equal(element.style.top, '80px')
  floatingPanel.beforeUnmount(element)
  assert.equal(listeners.size, 0)
})

test('标题栏按钮不触发拖动，各工具窗位置独立且中断时清理监听', () => {
  const a = setup(), b = setup()
  a.down(a.event(810, 86, true))
  assert.equal(a.listeners.has('pointermove'), false)
  a.down(a.event(810, 86))
  a.listeners.get('pointermove')(a.event(410, 106))
  assert.equal(a.element.style.left, '400px')
  assert.equal(b.element.style.left, undefined)
  a.listeners.get('pointercancel')(a.event(410, 106))
  assert.equal(a.listeners.has('pointermove'), false)
  floatingPanel.updated(a.element)
  assert.equal(a.element.style.left, '400px')
  floatingPanel.beforeUnmount(a.element)
  floatingPanel.beforeUnmount(b.element)
})


test('调整工具窗尺寸后限制在视口内，切换显示保留尺寸并清理尺寸观察', () => {
  const tool = setup(true)
  tool.element.style.width = '700px'
  tool.element.style.height = '750px'
  tool.resize()
  assert.equal(tool.element.style.left, '500px')
  assert.equal(tool.element.style.top, '50px')
  floatingPanel.updated(tool.element)
  assert.equal(tool.element.style.width, '700px')
  assert.equal(tool.element.style.height, '750px')
  floatingPanel.beforeUnmount(tool.element)
  assert.equal(tool.disconnected(), true)
})
