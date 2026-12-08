import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { createCanvasInteraction } from '../src/utils/canvasInteraction.js'
import { toPixels, fromPixels } from '../src/utils/canvasGeometry.js'

class Events {
  handlers = {}
  on(name, handler) { this.handlers[name] = handler; return this }
  emit(name, event) { this.handlers[name]?.(event) }
  destroy() { this.destroyed = true }
}
class MoveableEvents extends Events {
  constructor(stage, options) { super(); Object.assign(this, options); MoveableEvents.last = this }
  updateRect() {}
  isMoveableElement() { return false }
  stopDrag() { this.emit('dragEnd', {}) }
  dragStart(event) { this.handedOffEvent = event }
  waitToChangeTarget() { return Promise.resolve() }
}
class SelectoEvents extends Events {
  constructor(options) { super(); this.options = options; SelectoEvents.last = this }
  setSelectedTargets(targets) { this.targets = targets }
}
function setup(native = false, multiSelect = () => false, onMarqueeComplete = () => {}) {
  setActivePinia(createPinia())
  const store = useGridStore()
  const a = store.addComponent('rectangle', { x: 6, y: 10 })
  const b = store.addComponent('circle', { x: 24, y: 40 })
  const nodes = [a, b].map((id) => ({ style: {}, dataset: { elementId: id }, contains: () => false }))
  const stage = { clientWidth: 1200, clientHeight: 800, ownerDocument: { defaultView: {} }, querySelectorAll: () => nodes }
  if (native) {
    for (const hub of [stage, stage.ownerDocument]) {
      hub.listeners = {}
      hub.addEventListener = (name, fn) => { hub.listeners[name] = fn }
      hub.removeEventListener = name => { delete hub.listeners[name] }
    }
    stage.ownerDocument.defaultView.MouseEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init) } }
  }
  const controller = createCanvasInteraction({ stage, store, Moveable: MoveableEvents, Selecto: SelectoEvents, multiSelect, onMarqueeComplete })
  controller.sync()
  return { store, a, b, nodes, stage, controller, moveable: MoveableEvents.last, selecto: SelectoEvents.last }
}
const eventFor = (target) => ({ target, set() {}, inputEvent: {} })

test('成功框选后自动退出并保留原生多选，尾随点击不收敛，可直接整体拖动', () => {
  let multiSelect = true
  let completed = 0
  const result = setup(true, () => multiSelect, () => {
    completed++
    multiSelect = false
    result.controller.sync()
  })
  const { store, a, b, nodes, stage, controller, selecto, moveable } = result
  const target = { closest: selector => selector === '.canvas-item' ? nodes[0] : null }
  const event = { target, preventDefault() { this.prevented = true }, stopImmediatePropagation() { this.stopped = true } }
  selecto.emit('dragStart', { inputEvent: event, stop() {} })
  selecto.emit('select', { selected: nodes })
  assert.equal(multiSelect, true)
  selecto.emit('selectEnd', { isClick: false, isDragStart: false, inputEvent: event })
  assert.equal(completed, 1)
  assert.equal(multiSelect, false)
  assert.deepEqual(store.selectedIds, [a, b])
  assert.deepEqual(moveable.target, nodes)
  assert.equal(moveable.draggable, true)
  stage.listeners.click(event)
  assert.equal(event.prevented, true)
  assert.equal(event.stopped, true)
  assert.deepEqual(store.selectedIds, [a, b])
  moveable.emit('dragGroupStart', { events: nodes.map(eventFor), inputEvent: {} })
  moveable.emit('dragGroup', { events: nodes.map(target => ({ target, beforeTranslate: [40, 16] })) })
  moveable.emit('dragGroupEnd', {})
  assert.equal(store.getModuleById(a).layout.x, 8)
  assert.equal(store.getModuleById(b).layout.x, 26)
  store.undo()
  assert.equal(store.getModuleById(a).layout.x, 6)
  // 下一次真实按下恢复正常单选，不会一直屏蔽用户点击。
  selecto.emit('dragStart', { inputEvent: event, stop() {} })
  stage.listeners.click({ target })
  assert.deepEqual(store.selectedIds, [a])
  controller.destroy()
})

test('框选空白或只单击时不自动退出，允许继续框选', () => {
  let completed = 0
  const { controller, selecto } = setup(true, () => true, () => { completed++ })
  selecto.emit('selectEnd', { isClick: true, inputEvent: {} })
  assert.equal(completed, 0)
  selecto.emit('select', { selected: [] })
  selecto.emit('selectEnd', { isClick: false, isDragStart: false, inputEvent: {} })
  assert.equal(completed, 0)
  controller.destroy()
})

test('框选工具保留插件选中视觉，从任意位置按左键框选并阻止变换', () => {
  const { store, a, nodes, stage, controller, selecto, moveable } = setup(true, () => true)
  assert.equal(selecto.selectByClick, false)
  assert.equal(selecto.selectFromInside, true)
  assert.equal(selecto.hitRate, 100)
  assert.equal(selecto.options.dragCondition({ inputEvent: { button: 0 } }), true)
  assert.equal(selecto.options.dragCondition({ inputEvent: { button: 2 } }), false)
  assert.equal(moveable.target, nodes[1])
  assert.equal(moveable.hideDefaultLines, false)
  assert.equal(moveable.hideChildMoveableDefaultLines, false)
  assert.equal(moveable.draggable, false)
  assert.equal(moveable.resizable, true)
  assert.equal(moveable.rotatable, true)
  const backgroundId = store.addComponent('rectangle')
  store.getModuleById(backgroundId).semanticRole = 'page-background'
  const background = { dataset: { elementId: backgroundId } }
  store.selectModules([a])
  for (const item of [null, background, nodes[0]]) {
    const target = { closest: selector => selector === '.canvas-item' ? item : null }
    selecto.emit('dragStart', { inputEvent: { target, button: 0 }, stop() { assert.fail('应允许从任意画布位置开始框选') } })
  }
  const control = { closest: selector => selector === '.canvas-item' ? nodes[0] : selector === '[data-canvas-interactive]' ? {} : null }
  selecto.emit('dragStart', { inputEvent: { target: control, button: 0 }, stop() { assert.fail('控件内部也应允许框选') } })
  stage.listeners.mousedown({ target: control, button: 0 })
  assert.equal(stage.ownerDocument.listeners.mousemove, undefined)
  for (const name of ['dragStart', 'dragGroupStart', 'resizeStart', 'resizeGroupStart', 'rotateStart', 'rotateGroupStart']) {
    let stopped = false
    moveable.emit(name, { ...eventFor(nodes[0]), events: nodes.map(eventFor), inputEvent: { target: control }, stop() { stopped = true } })
    assert.equal(stopped, true, name)
    assert.equal(controller.editing, false)
  }
  controller.destroy()
})

test('框选实时同步原生单选和多选边框，松开与切换工具后保留，清空时移除', () => {
  let multiSelect = true
  const { store, a, b, nodes, stage, controller, selecto, moveable } = setup(true, () => multiSelect)
  const target = { closest: selector => selector === '.canvas-item' ? nodes[0] : null }
  const event = { target, preventDefault() {}, stopImmediatePropagation() {} }
  selecto.emit('dragStart', { inputEvent: event, stop() { assert.fail('应允许从组件上开始框选') } })
  selecto.emit('select', { selected: [nodes[0]] })
  controller.sync()
  assert.equal(moveable.target, nodes[0])
  selecto.emit('select', { selected: nodes })
  controller.sync()
  assert.deepEqual(moveable.target, nodes)
  assert.deepEqual(selecto.targets, nodes)
  selecto.emit('selectEnd', { isClick: false, inputEvent: event })
  stage.listeners.click(event)
  assert.deepEqual(store.selectedIds, [a, b])
  assert.deepEqual(moveable.target, nodes)
  assert.equal(moveable.draggable, false)
  multiSelect = false
  controller.sync()
  assert.deepEqual(moveable.target, nodes)
  assert.equal(moveable.draggable, true)
  store.selectModules([])
  controller.sync()
  assert.deepEqual(moveable.target, [])
  assert.deepEqual(selecto.targets, [])
  controller.destroy()
})

test('每个矩形重新选择命中组件，排除页面背景，松开后的click不覆盖框选且不写历史', () => {
  const { store, a, b, nodes, stage, controller, selecto, moveable } = setup(true, () => true)
  const backgroundId = store.addComponent('rectangle')
  store.getModuleById(backgroundId).semanticRole = 'page-background'
  const background = { dataset: { elementId: backgroundId } }
  const target = { closest: selector => selector === '.canvas-item' ? nodes[0] : null }
  const event = { target, preventDefault() { this.prevented = true }, stopImmediatePropagation() { this.stopped = true } }
  const content = JSON.stringify(store.modules)
  store.selectModules([a])
  selecto.emit('dragStart', { inputEvent: event, stop() { assert.fail('不能阻止框选') } })
  selecto.emit('select', { selected: [] })
  assert.deepEqual(store.selectedIds, [])
  selecto.emit('select', { selected: nodes })
  assert.deepEqual(store.selectedIds, [a, b])
  // 收缩矩形只留下 b，不能保留之前的 a；背景也不参与选择。
  selecto.emit('select', { selected: [nodes[1], background] })
  assert.deepEqual(store.selectedIds, [b])
  selecto.emit('selectEnd', { isClick: false, isDragStart: false, inputEvent: event })
  stage.listeners.click(event)
  assert.deepEqual(store.selectedIds, [b])
  assert.equal(event.prevented, true)
  assert.equal(event.stopped, true)
  assert.equal(moveable.handedOffEvent, undefined)
  // 下一次框选空白区域清空选区。
  selecto.emit('dragStart', { inputEvent: event, stop() {} })
  selecto.emit('select', { selected: [] })
  selecto.emit('selectEnd', { isClick: true, inputEvent: event })
  stage.listeners.click(event)
  assert.deepEqual(store.selectedIds, [])
  assert.equal(JSON.stringify(store.modules), content)
  store.undo()
  assert.equal(store.getModuleById(backgroundId), undefined)
  assert.ok(store.getModuleById(a))
  controller.destroy()
})

test('局部框选组合不扩展为整组，退出框选保留选区并恢复普通移动', () => {
  let multiSelect = true
  const { store, a, b, nodes, controller, selecto, moveable } = setup(true, () => multiSelect)
  const id = store.insertComponent('metric-card')
  const group = store.getElementGroup(id)
  const member = { dataset: { elementId: id } }
  selecto.emit('select', { selected: [member] })
  assert.deepEqual(store.selectedIds, [id])
  assert.ok(store.getGroupElementIds(group.id).length > 1)
  selecto.emit('select', { selected: nodes })
  multiSelect = false
  controller.sync()
  assert.deepEqual(store.selectedIds, [a, b])
  assert.equal(selecto.selectByClick, true)
  assert.equal(selecto.selectFromInside, false)
  assert.equal(selecto.hitRate, 0)
  assert.deepEqual(moveable.target, nodes)
  moveable.emit('dragGroupStart', { events: nodes.map(eventFor), inputEvent: {} })
  moveable.emit('dragGroup', { events: nodes.map(target => ({ target, beforeTranslate: [40, 16] })) })
  moveable.emit('dragGroupEnd', {})
  assert.equal(store.getModuleById(a).layout.x, 8)
  assert.equal(store.getModuleById(b).layout.x, 26)
  store.undo()
  assert.equal(store.getModuleById(a).layout.x, 6)
  controller.destroy()
})

test('对齐吸附包含画布边缘和中心，排除全部选中元素并随容器变化刷新', () => {
  const { store, a, b, nodes, stage, controller, moveable } = setup()
  assert.equal(moveable.snappable, true)
  assert.equal(moveable.snapContainer, stage)
  assert.equal(moveable.snapDirections.center, true)
  assert.equal(moveable.elementSnapDirections.middle, true)
  assert.deepEqual(moveable.verticalGuidelines, [0, 600, 1200])
  assert.deepEqual(moveable.horizontalGuidelines, [0, 400, 800])
  // 添加后默认选中 b，只将 a 作为组件参考线。
  assert.deepEqual(moveable.elementGuidelines, [{ element: nodes[0], refresh: true }])
  store.selectModules([a, b])
  controller.sync()
  assert.deepEqual(moveable.elementGuidelines, [])
  stage.clientWidth = 900
  stage.clientHeight = 600
  store.selectModule(a)
  controller.sync()
  assert.deepEqual(moveable.verticalGuidelines, [0, 450, 900])
  assert.deepEqual(moveable.horizontalGuidelines, [0, 300, 600])
  assert.deepEqual(moveable.elementGuidelines, [{ element: nodes[1], refresh: true }])
  controller.destroy()
})

test('旧逻辑坐标与像素双向换算保留小数，不依赖网格布局库', () => {
  const layout = { x: 3.25, y: 12.5, w: 8.75, h: 20.25 }
  const size = { width: 1200, height: 800 }
  const result = fromPixels(toPixels(layout, size), size)
  for (const key of Object.keys(layout)) assert.ok(Math.abs(result[key] - layout[key]) < 1e-10)
  assert.equal(fromPixels({ x: 0, y: 0, width: 10, height: 20 }, { width: 0, height: 10 }), null)
})

test('Selecto 多选结果进入数据与 AI 上下文，Moveable 同步目标与锁定限制', () => {
  const { store, a, b, nodes, controller, selecto, moveable } = setup()
  selecto.emit('select', { selected: nodes })
  controller.sync()
  assert.deepEqual(store.selectedIds, [a, b])
  assert.deepEqual(store.getCanvasContext().selectedElementIds, [a, b])
  assert.equal(moveable.draggable, true)
  assert.equal(moveable.resizable, false)
  store.getModuleById(a).layout.draggable = false
  controller.sync()
  assert.equal(moveable.draggable, false)
  selecto.emit('select', { selected: [] })
  assert.deepEqual(store.selectedIds, [])
  controller.destroy()
  assert.equal(selecto.destroyed, true)
  assert.equal(moveable.destroyed, true)
})

test('Moveable 连续拖动只形成一条历史记录，重叠不挤动邻居', () => {
  const { store, a, b, nodes, moveable, controller } = setup()
  const neighbor = { ...store.getModuleById(b).layout }
  moveable.emit('dragStart', eventFor(nodes[0]))
  moveable.emit('drag', { target: nodes[0], beforeTranslate: [200, 80] })
  moveable.emit('drag', { target: nodes[0], beforeTranslate: [360, 240] })
  assert.equal(store.getModuleById(a).layout.x, 24)
  assert.equal(store.getModuleById(a).layout.y, 40)
  assert.deepEqual(store.getModuleById(b).layout, neighbor)
  moveable.emit('dragEnd', {})
  store.undo()
  assert.equal(store.getModuleById(a).layout.x, 6)
  assert.equal(store.getModuleById(a).layout.y, 10)
  store.redo()
  assert.equal(store.getModuleById(a).layout.x, 24)
  controller.destroy()
})

test('缩放左上控制点同步位置尺寸，旋转持久化到页面数据且可撤销', () => {
  const { store, a, nodes, moveable, controller } = setup()
  moveable.emit('resizeStart', { ...eventFor(nodes[0]), dragStart: { set() {} } })
  moveable.emit('resize', { target: nodes[0], width: 340, height: 184, drag: { beforeTranslate: [-100, -40] } })
  moveable.emit('resizeEnd', {})
  const layout = store.getModuleById(a).layout
  assert.equal(layout.x, 1)
  assert.equal(layout.y, 5)
  assert.equal(layout.w, 17)
  assert.equal(layout.h, 23)
  moveable.emit('rotateStart', eventFor(nodes[0]))
  moveable.emit('rotate', { target: nodes[0], beforeRotate: 35 })
  moveable.emit('rotateEnd', {})
  assert.equal(store.getModuleById(a).layout.rotation, 35)
  store.undo()
  assert.equal(store.getModuleById(a).layout.rotation, undefined)
  controller.destroy()
})

test('多选整体拖动到边界时保留相对间距，一次撤销恢复全部元素', () => {
  const { store, a, b, nodes, moveable, controller } = setup()
  store.selectModules([a, b])
  controller.sync()
  moveable.emit('dragGroupStart', { events: nodes.map(eventFor), inputEvent: {} })
  moveable.emit('dragGroup', { events: nodes.map((target) => ({ target, beforeTranslate: [-1000, -1000] })) })
  moveable.emit('dragGroupEnd', {})
  assert.equal(store.getModuleById(a).layout.x, 0)
  assert.equal(store.getModuleById(a).layout.y, 0)
  assert.equal(store.getModuleById(b).layout.x, 18)
  assert.equal(store.getModuleById(b).layout.y, 30)
  store.undo()
  assert.equal(store.getModuleById(a).layout.x, 6)
  assert.equal(store.getModuleById(b).layout.x, 24)
  controller.destroy()
})

test('取消或卸载中的手势恢复开始前内容，不提交半成品', () => {
  for (const action of ['cancel', 'destroy']) {
    const { store, a, nodes, moveable, controller } = setup()
    moveable.emit('dragStart', eventFor(nodes[0]))
    moveable.emit('drag', { target: nodes[0], beforeTranslate: [200, 0] })
    controller[action]()
    assert.equal(store.getModuleById(a).layout.x, 6)
    store.undo()
    assert.equal(store.getModuleById(a).layout.x, 6)
    assert.equal(store.modules.length, 1) // 上一个历史操作仍然是添加第二个组件。
    controller.destroy()
  }
})

test('普通区域轻抖不触发框选和拖动，点击只选择实际命中的组件', () => {
  const { store, a, b, nodes, stage, selecto, moveable, controller } = setup(true)
  const target = { closest: selector => selector === '.canvas-item' ? nodes[0] : null }
  const inputEvent = { target, button: 0, clientX: 100, clientY: 200 }
  stage.listeners.mousedown(inputEvent)
  let stopped = false
  selecto.emit('dragStart', { inputEvent, stop() { stopped = true } })
  assert.equal(stopped, true)
  stage.ownerDocument.listeners.mousemove({ buttons: 1, clientX: 102, clientY: 201, preventDefault() {} })
  stage.ownerDocument.listeners.mouseup()
  stage.listeners.click({ target })
  assert.deepEqual(store.selectedIds, [a])
  assert.equal(moveable.handedOffEvent, undefined)
  assert.equal(store.getModuleById(a).layout.x, 6)
  assert.equal(store.getModuleById(b).layout.x, 24)
  controller.destroy()
})

test('普通组件等待目标切换期间松开、取消或卸载，不会在之后启动幽灵拖动', async () => {
  for (const action of ['mouseup', 'pointerup', 'pointercancel', 'cancel', 'destroy', 'buttonsReleased']) {
    const { store, a, nodes, stage, moveable, controller } = setup(true)
    let ready
    moveable.waitToChangeTarget = () => new Promise(resolve => { ready = resolve })
    const target = { closest: selector => selector === '.canvas-item' ? nodes[0] : null }
    stage.listeners.mousedown({ target, button: 0, clientX: 100, clientY: 200 })
    stage.ownerDocument.listeners.mousemove({ buttons: 1, clientX: 110, clientY: 200, preventDefault() {} })
    assert.deepEqual(store.selectedIds, [a])
    assert.equal(typeof ready, 'function')
    if (action === 'cancel' || action === 'destroy') controller[action]()
    else if (action === 'buttonsReleased') stage.ownerDocument.listeners.mousemove({ buttons: 0 })
    else stage.ownerDocument.listeners[action]()
    ready()
    await Promise.resolve()
    assert.equal(moveable.handedOffEvent, undefined, action)
    assert.equal(controller.editing, false, action)
    assert.equal(store.getModuleById(a).layout.x, 6)
    if (action !== 'destroy') controller.destroy()
    assert.deepEqual(stage.ownerDocument.listeners, {})
  }
})

test('多选外框内部允许点击穿透，按住已选成员超过阈值仍可整体移动', () => {
  const { store, a, b, nodes, stage, selecto, moveable, controller } = setup(true)
  assert.equal(moveable.passDragArea, true)
  store.selectModules([a, b])
  controller.sync()
  const target = { closest: selector => selector === '.canvas-item' ? nodes[0] : null }
  moveable.dragStart = inputEvent => moveable.emit('dragGroupStart', { inputEvent, events: nodes.map(eventFor), stop() { assert.fail('应允许整体移动') } })
  stage.listeners.mousedown({ target, button: 0, clientX: 100, clientY: 200 })
  selecto.emit('dragStart', { inputEvent: { target }, stop() {} })
  stage.ownerDocument.listeners.mousemove({ buttons: 1, clientX: 110, clientY: 200, preventDefault() {} })
  assert.deepEqual(store.selectedIds, [a, b])
  assert.equal(controller.editing, true)
  moveable.emit('dragGroup', { events: nodes.map(target => ({ target, beforeTranslate: [40, 16] })) })
  stage.ownerDocument.listeners.mouseup()
  moveable.emit('dragGroupEnd', {})
  assert.equal(store.getModuleById(a).layout.x, 8)
  assert.equal(store.getModuleById(b).layout.x, 26)
  store.undo()
  assert.equal(store.getModuleById(a).layout.x, 6)
  assert.equal(store.getModuleById(b).layout.x, 24)
  controller.destroy()
})

test('即使丢失mouseup，检测到左键已松开的移动也会结束事务，组件不再跟随鼠标', () => {
  for (const group of [false, true]) {
    const { store, a, b, nodes, moveable, controller } = setup()
    if (group) {
      store.selectModules([a, b])
      controller.sync()
      moveable.emit('dragGroupStart', { events: nodes.map(eventFor), inputEvent: {} })
      moveable.emit('dragGroup', { events: nodes.map(target => ({ target, beforeTranslate: [40, 16] })) })
    } else {
      moveable.emit('dragStart', eventFor(nodes[0]))
      moveable.emit('drag', { target: nodes[0], beforeTranslate: [40, 16] })
    }
    const layouts = JSON.stringify(store.modules.map(module => module.layout))
    const released = { type: 'mousemove', buttons: 0 }
    if (group) moveable.emit('dragGroup', { inputEvent: released, events: nodes.map(target => ({ target, beforeTranslate: [200, 80] })) })
    else moveable.emit('drag', { inputEvent: released, target: nodes[0], beforeTranslate: [200, 80] })
    assert.equal(controller.editing, false)
    assert.equal(JSON.stringify(store.modules.map(module => module.layout)), layouts)
    store.undo()
    assert.equal(store.getModuleById(a).layout.x, 6)
    controller.destroy()
  }
})


test('页面背景不进入框选或吸附参考，手动选中背景也不会阻止下一次框选', () => {
  const { store, a, nodes, selecto, moveable, controller } = setup()
  const backgroundId = store.addComponent('rectangle')
  store.getModuleById(backgroundId).semanticRole = 'page-background'
  const background = { dataset: { elementId: backgroundId }, contains: () => false }
  nodes.push(background)
  store.selectModule(backgroundId)
  controller.sync()
  assert.ok(moveable.elementGuidelines.every((item) => item.element !== background))
  let stopped = false
  selecto.emit('dragStart', { inputEvent: { target: background }, stop() { stopped = true } })
  assert.equal(stopped, false)
  selecto.emit('select', { selected: [background, nodes[0]] })
  assert.deepEqual(store.selectedIds, [a])
  controller.destroy()
})

test('点击背景的内部节点可以选中全屏背景，拖动框选则不选背景或接管为移动', () => {
  const { store, a, nodes, selecto, moveable, controller } = setup()
  const id = store.addComponent('rectangle')
  const module = store.getModuleById(id)
  module.semanticRole = 'page-background'
  module.layout.draggable = false
  module.layout.resizable = false
  const background = { dataset: { elementId: id }, contains: () => false }
  nodes.push(background)
  const child = { closest: selector => selector === '.canvas-item' ? background : null }
  const inputEvent = { target: child }
  store.selectModule(a)
  selecto.emit('dragStart', { inputEvent, stop() {} })
  selecto.emit('select', { selected: [] })
  selecto.emit('selectEnd', { isClick: true, isDragStart: false, inputEvent })
  assert.deepEqual(store.selectedIds, [id])
  assert.equal(moveable.draggable, false)
  assert.equal(moveable.resizable, false)
  assert.equal(moveable.rotatable, false)
  assert.equal(moveable.handedOffEvent, undefined)

  selecto.emit('dragStart', { inputEvent, stop() {} })
  selecto.emit('select', { selected: [nodes[0]] })
  selecto.emit('selectEnd', { isClick: false, isDragStart: false, inputEvent })
  assert.deepEqual(store.selectedIds, [a])
  controller.destroy()
})


test('控件原始按下只选中所属组件，不立即启动 Moveable 或 Selecto，外框可拖动', () => {
  const { store, a, nodes, selecto, moveable, controller } = setup()
  const control = { closest: selector => selector === '.canvas-item' ? nodes[0] : {} }
  let stopped = 0
  selecto.emit('dragStart', { inputEvent: { target: control }, stop() { stopped++ } })
  assert.deepEqual(store.selectedIds, [a])
  moveable.emit('dragStart', { ...eventFor(nodes[0]), inputEvent: { target: control }, stop() { stopped++ } })
  moveable.emit('drag', { target: nodes[0], beforeTranslate: [100, 0] })
  assert.equal(stopped, 2)
  assert.equal(store.getModuleById(a).layout.x, 6)
  moveable.emit('dragStart', eventFor(nodes[0]))
  moveable.emit('drag', { target: nodes[0], beforeTranslate: [100, 0] })
  moveable.emit('dragEnd', {})
  assert.equal(store.getModuleById(a).layout.x, 11)
  controller.destroy()
})


test('连续缩放每个事件返回前同步实际尺寸，不等待 Vue patch，鼠标位移按像素累计', () => {
  const { store, a, nodes, moveable, controller } = setup()
  assert.equal(moveable.checkResizableError, false)
  let initial
  moveable.emit('resizeStart', { target: nodes[0], set(value) { initial = value }, dragStart: { set() {} } })
  assert.deepEqual(initial, [240, 144])
  for (const distance of [4, 16, 40, 100, 200]) {
    const width = initial[0] + distance
    moveable.emit('resize', { target: nodes[0], width, height: initial[1], drag: { beforeTranslate: [0, 0] } })
    // 模拟 Moveable 在当前事件返回后立刻读 DOM，而不是先 nextTick。
    const actualWidth = parseFloat(nodes[0].style.width) / 100 * 1200
    assert.ok(Math.abs(actualWidth - width) < 1e-8)
    assert.ok(Math.abs(store.getModuleById(a).layout.w / 60 * 1200 - width) < 1e-8)
    assert.equal(nodes[0].style.transform, 'rotate(0deg)')
  }
  moveable.emit('resizeEnd', {})
  store.undo()
  assert.equal(store.getModuleById(a).layout.w, 12)
  store.redo()
  assert.equal(store.getModuleById(a).layout.w, 22)
  controller.destroy()
})

test('左上缩放同时同步位置，边界限制与取消结果同步恢复到 DOM', () => {
  const { store, a, nodes, moveable, controller } = setup()
  moveable.emit('resizeStart', { target: nodes[0], set() {}, dragStart: { set() {} } })
  moveable.emit('resize', { target: nodes[0], width: 340, height: 184, drag: { beforeTranslate: [-100, -40] } })
  assert.ok(Math.abs(parseFloat(nodes[0].style.left) / 100 * 1200 - 20) < 1e-8)
  assert.equal(parseFloat(nodes[0].style.top) / 100 * 800, 40)
  moveable.emit('resize', { target: nodes[0], width: 1800, height: 1000, drag: { beforeTranslate: [-500, -300] } })
  assert.equal(nodes[0].style.width, '100%')
  assert.equal(nodes[0].style.height, '100%')
  assert.equal(nodes[0].style.left, '0%')
  controller.cancel()
  assert.equal(nodes[0].style.width, '20%')
  assert.equal(nodes[0].style.height, '18%')
  assert.equal(nodes[0].style.left, '10%')
  assert.equal(nodes[0].style.top, '10%')
  assert.equal(store.getModuleById(a).layout.w, 12)
  controller.destroy()
})


test('内容拖动交接到实际控制器，共享同步几何、吸附和撤销事务', async () => {
  const { store, a, nodes, stage, moveable, controller } = setup(true)
  const control = { closest: selector => selector === '.canvas-item' ? nodes[0] : selector === '[data-canvas-interactive]' ? {} : null }
  moveable.dragStart = inputEvent => moveable.emit('dragStart', { ...eventFor(nodes[0]), inputEvent })
  stage.listeners.mousedown({ target: control, button: 0, clientX: 100, clientY: 200 })
  stage.ownerDocument.listeners.mousemove({ clientX: 106, clientY: 200, preventDefault() {} })
  await Promise.resolve()
  assert.equal(controller.editing, true)
  assert.equal(moveable.snappable, true)
  assert.deepEqual(store.selectedIds, [a])
  moveable.emit('drag', { target: nodes[0], beforeTranslate: [160, 80] })
  assert.equal(store.getModuleById(a).layout.x, 14)
  assert.ok(Math.abs(parseFloat(nodes[0].style.left) / 100 * 1200 - 280) < 1e-8)
  stage.ownerDocument.listeners.mouseup()
  moveable.emit('dragEnd', {})
  assert.equal(controller.editing, false)
  store.undo()
  assert.equal(store.getModuleById(a).layout.x, 6)
  assert.equal(store.getModuleById(a).layout.y, 10)
  controller.destroy()
  assert.deepEqual(stage.listeners, {})
  assert.deepEqual(stage.ownerDocument.listeners, {})
})

test('组合成员单选不扩展，拖拽框选全部后整体移动保持关系且一次撤销恢复', () => {
  const { store, a, b, nodes, selecto, moveable, controller } = setup()
  store.selectModules([a, b])
  const groupId = store.groupSelection()
  store.selectModules([])
  selecto.emit('select', { selected: [nodes[0]] })
  controller.sync()
  assert.deepEqual(store.selectedIds, [a])
  assert.equal(moveable.target, nodes[0])
  selecto.emit('select', { selected: nodes })
  controller.sync()
  assert.deepEqual(store.selectedIds, [a, b])
  assert.deepEqual(moveable.target, nodes)
  moveable.emit('dragGroupStart', { events: nodes.map(eventFor), inputEvent: {} })
  moveable.emit('dragGroup', { events: nodes.map(target => ({ target, beforeTranslate: [40, 16] })) })
  moveable.emit('dragGroupEnd', {})
  assert.equal(store.getModuleById(a).layout.x, 8)
  assert.equal(store.getModuleById(b).layout.x, 26)
  assert.equal(store.getElementGroup(a).id, groupId)
  store.undo()
  assert.equal(store.getModuleById(a).layout.x, 6)
  assert.equal(store.getModuleById(b).layout.x, 24)
  controller.destroy()
})

test('重叠组件点击按事件目标单选，框选只选命中的成员；已多选后再次点击收敛为单选', () => {
  const { store, a, b, nodes, stage, selecto, controller, moveable } = setup(true)
  store.selectModules([a, b])
  store.groupSelection()
  const target = { closest: selector => selector === '.canvas-item' ? nodes[0] : null }
  selecto.emit('dragStart', { inputEvent: { target }, stop() {} })
  selecto.emit('select', { selected: nodes, isDragStartEnd: true })
  assert.deepEqual(store.selectedIds, [a])
  selecto.emit('selectEnd', { isClick: true, inputEvent: { target } })
  assert.deepEqual(store.selectedIds, [a])
  // 框选本身不把部分命中扩展到组合的其余成员。
  selecto.emit('select', { selected: [nodes[1]] })
  assert.deepEqual(store.selectedIds, [b])
  selecto.emit('select', { selected: nodes })
  assert.deepEqual(store.selectedIds, [a, b])
  selecto.emit('dragStart', { inputEvent: { target }, stop() {} })
  // 按下就启动但未移动的组手势，不能阻止 mouseup 后单击收敛。
  moveable.emit('dragGroupStart', { events: nodes.map(eventFor), inputEvent: {} })
  moveable.emit('dragGroupEnd', {})
  stage.listeners.click({ target })
  assert.deepEqual(store.selectedIds, [a])
  assert.deepEqual(selecto.options.toggleContinueSelect, [])
  controller.destroy()
})

test('框选后的 mouseup click 不清除多选，真正整体拖动后的 click 也不收敛选择', () => {
  const { store, a, b, nodes, stage, selecto, moveable, controller } = setup(true)
  const target = { closest: selector => selector === '.canvas-item' ? nodes[0] : null }
  selecto.emit('select', { selected: nodes })
  selecto.emit('selectEnd', { isClick: false, isDragStart: false, inputEvent: {} })
  stage.listeners.click({ target })
  assert.deepEqual(store.selectedIds, [a, b])
  selecto.emit('dragStart', { inputEvent: { target }, stop() {} })
  moveable.emit('dragGroupStart', { events: nodes.map(eventFor), inputEvent: {} })
  moveable.emit('dragGroup', { events: nodes.map(target => ({ target, beforeTranslate: [40, 16] })) })
  moveable.emit('dragGroupEnd', {})
  stage.listeners.click({ target })
  assert.deepEqual(store.selectedIds, [a, b])
  controller.destroy()
})

test('单组件拖入旧模块不高亮或入组，拖动可取消或撤销', () => {
  for (const cancel of [true, false]) {
    const { store, a, nodes, selecto, moveable, controller } = setup()
    const region = store.addComponent('region', { x: 30, y: 5 })
    store.updateLayout([{ i: region, w: 30, h: 75 }])
    selecto.emit('select', { selected: [nodes[0]] })
    controller.sync()
    moveable.emit('dragStart', eventFor(nodes[0]))
    moveable.emit('drag', { target: nodes[0], beforeTranslate: [600, 0] })
    assert.equal(store.groupDropTargetId, '')
    assert.equal(store.getElementGroup(a), undefined)
    if (cancel) controller.cancel()
    else moveable.emit('dragEnd', {})
    assert.equal(store.groupDropTargetId, '')
    assert.equal(store.getElementGroup(a), undefined)
    if (!cancel) store.undo()
    assert.equal(store.getModuleById(a).layout.x, 6)
    assert.equal(store.getElementGroup(a), undefined)
    controller.destroy()
  }
})

test('整组连续等比缩放使用初始坐标，实时同步全部 DOM，越界拒绝整批且一次撤销恢复', () => {
  const { store, a, b, nodes, moveable, controller } = setup()
  store.selectModules([a, b])
  const groupId = store.groupSelection()
  controller.sync()
  assert.equal(moveable.resizable, true)
  assert.equal(moveable.rotatable, true)
  assert.equal(moveable.keepRatio, true)
  moveable.emit('resizeGroupStart', { events: nodes.map(target => ({ ...eventFor(target), dragStart: { set() {} } })) })
  for (const scale of [1.05, 1.1, 1.25]) {
    moveable.emit('resizeGroup', { events: [
      { target: nodes[0], width: 240 * scale, height: 144 * scale, drag: { beforeTranslate: [0, 0] } },
      { target: nodes[1], width: 200 * scale, height: 144 * scale, drag: { beforeTranslate: [360 * (scale - 1), 240 * (scale - 1)] } },
    ] })
    assert.ok(Math.abs(store.getModuleById(a).layout.w - 12 * scale) < 1e-8)
    assert.ok(Math.abs(store.getModuleById(b).layout.x - (6 + 18 * scale)) < 1e-8)
    assert.ok(Math.abs(parseFloat(nodes[1].style.width) / 100 * 1200 - 200 * scale) < 1e-8)
  }
  const valid = JSON.stringify(store.modules)
  moveable.emit('resizeGroup', { events: nodes.map(target => ({ target, width: 2000, height: 1200, drag: { beforeTranslate: [0, 0] } })) })
  assert.equal(JSON.stringify(store.modules), valid)
  moveable.emit('resizeGroupEnd', {})
  assert.equal(store.getElementGroup(a).id, groupId)
  store.undo()
  assert.equal(store.getModuleById(a).layout.w, 12)
  assert.equal(store.getModuleById(b).layout.x, 24)
  store.redo()
  assert.equal(JSON.stringify(store.modules), valid)
  store.getModuleById(b).layout.resizable = false
  controller.sync()
  assert.equal(moveable.resizable, false)
  controller.destroy()
})

test('整组旋转同时绕组中心移动成员和更新角度，取消恢复几何与关系', () => {
  const { store, a, b, nodes, moveable, controller } = setup()
  store.updateLayout([{ i: a, y: 22.5 }, { i: b, y: 52.5 }])
  store.selectModules([a, b])
  const groupId = store.groupSelection()
  controller.sync()
  const before = JSON.stringify(store.modules)
  moveable.emit('rotateGroupStart', { events: nodes.map(target => ({ ...eventFor(target), dragStart: { set() {} } })) })
  moveable.emit('rotateGroup', { beforeRotate: 90, events: [
    { target: nodes[0], beforeRotate: 90, drag: { beforeTranslate: [280, -40] } },
    { target: nodes[1], beforeRotate: 90, drag: { beforeTranslate: [-300, 60] } },
  ] })
  assert.equal(store.getModuleById(a).layout.x, 20)
  assert.equal(store.getModuleById(a).layout.y, 17.5)
  assert.equal(store.getModuleById(b).layout.x, 9)
  assert.equal(store.getModuleById(b).layout.y, 60)
  assert.equal(store.getModuleById(b).layout.rotation, 90)
  assert.equal(nodes[0].style.transform, 'rotate(90deg)')
  assert.equal(store.getElementGroup(b).id, groupId)
  controller.cancel()
  assert.equal(JSON.stringify(store.modules), before)
  assert.equal(store.selectedGroup.id, groupId)
  assert.equal(nodes[0].style.transform, 'rotate(0deg)')
  controller.destroy()
})
