import { bindInteractiveDrag } from './interactiveDrag.js'
import { toPixels, fromPixels, constrainGroupDelta } from './canvasGeometry.js'

// 构造器注入使真实交互库与数据协议解耦，也便于验证事件到页面数据的完整链路。
export function createCanvasInteraction({ stage, store, Moveable, Selecto, multiSelect = () => false, onMarqueeComplete = () => {}, afterChange = () => {} }) {
  let destroyed = false
  let editing = false
  let starts = new Map()
  let gestureSize
  let backgroundClickId = ''
  let moved = false
  let lastGroupRotation = 0
  let clickedItemId = ''
  let suppressClickSelection = false
  const size = () => ({ width: stage.clientWidth, height: stage.clientHeight })
  const idOf = (target) => target?.dataset?.elementId
  const moveable = new Moveable(stage, {
    target: null, draggable: true, resizable: true, rotatable: true,
    origin: false, throttleDrag: 0, throttleResize: 0, throttleRotate: 0,
    hideDefaultLines: false, hideChildMoveableDefaultLines: false,
    // 多选外框的内部空白不能盖住真实组件；成员拖动通过受保护的阈值手势交接。
    passDragArea: true,
    // 尺寸由 store 约束，不能再让 Moveable 用 DOM 差异递归校正拖动基准。
    checkResizableError: false,
    checkInput: true, preventClickEventOnDrag: true,
    renderDirections: ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'],
    useResizeObserver: true, useMutationObserver: false,
    snappable: true, snapContainer: stage,
    snapDirections: { left: true, right: true, top: true, bottom: true, center: true, middle: true },
    elementSnapDirections: { left: true, right: true, top: true, bottom: true, center: true, middle: true },
    snapHorizontalThreshold: 6, snapVerticalThreshold: 6,
    snapGap: false, isDisplaySnapDigit: false,
  })
  const selecto = new Selecto({
    container: stage, dragContainer: stage, selectableTargets: ['.canvas-item:not([data-page-background]):not([data-composition-hidden])'],
    selectByClick: !multiSelect(), selectFromInside: multiSelect(), hitRate: multiSelect() ? 100 : 0,
    dragCondition: event => !multiSelect() || (event.inputEvent?.button ?? 0) === 0,
    toggleContinueSelect: [], keyContainer: stage.ownerDocument.defaultView,
    boundContainer: stage,
  })

  function selectedTargets() {
    const ids = new Set(store.selectedIds)
    return Array.from(stage.querySelectorAll('.canvas-item')).filter((node) => ids.has(idOf(node)))
  }
  function sync() {
    if (destroyed || editing) return
    const marqueeMode = multiSelect()
    selecto.selectByClick = !marqueeMode
    selecto.selectFromInside = marqueeMode
    selecto.hitRate = marqueeMode ? 100 : 0
    const targets = selectedTargets()
    const selected = new Set(targets)
    const { width, height } = size()
    // 画布边缘与中线随容器尺寸变化；多选中的元素不互相吸附。
    moveable.verticalGuidelines = [0, width / 2, width]
    moveable.horizontalGuidelines = [0, height / 2, height]
    moveable.elementGuidelines = Array.from(stage.querySelectorAll('.canvas-item'))
      .filter((node) => !selected.has(node) && store.getModuleById(idOf(node))?.semanticRole !== 'page-background')
      .map((element) => ({ element, refresh: true }))
    selecto.setSelectedTargets(targets)
    // 框选模式仍需绑定目标来显示插件原生选中框；鼠标穿透与事件保护负责阻止误变换。
    moveable.target = targets.length === 1 ? targets[0] : targets
    const modules = targets.map((target) => store.getModuleById(idOf(target)))
    moveable.draggable = !marqueeMode && modules.length > 0 && modules.every((module) => module.layout.draggable !== false)
    const transformable = modules.length === 1 || !!store.selectedGroup
    moveable.resizable = modules.length > 0 && transformable && modules.every(module => module.layout.resizable !== false && module.layout.draggable !== false)
    moveable.rotatable = modules.length > 0 && transformable && modules.every(module => module.layout.draggable !== false)
    // 等比缩放避免有旋转的成员在非等比变换中需要额外的倾斜矩阵。
    moveable.keepRatio = modules.length > 1 && !!store.selectedGroup
    moveable.updateRect()
  }
  function begin(events) {
    if (editing) return
    gestureSize = size()
    moved = false
    starts = new Map(events.map((event) => {
      const module = store.getModuleById(idOf(event.target))
      return [idOf(event.target), { ...toPixels(module.layout, gestureSize), rotation: module.layout.rotation ?? 0 }]
    }))
    store.beginEdit()
    editing = true
  }
  // Moveable 在事件返回前读取目标 DOM；Vue 的异步 patch 来不及更新它。
  // 同步投影 store 已校验的最终几何，使用与 ScreenCanvas 一致的百分比/旋转，
  // 不累加 transform，也不把越界的原始事件值写到 DOM。
  function applyGeometry(target) {
    const layout = store.getModuleById(idOf(target))?.layout
    if (!layout || !target?.style) return
    Object.assign(target.style, {
      left: `${layout.x / 60 * 100}%`, top: `${layout.y}%`,
      width: `${layout.w / 60 * 100}%`, height: `${layout.h}%`,
      transform: `rotate(${layout.rotation ?? 0}deg)`,
    })
  }
  function finish() {
    if (!editing) return
    store.groupDropTargetId = ''
    editing = false
    store.commitEdit()
    starts.clear()
    afterChange()
  }
  function canTransform(event) {
    if (!editing) return false
    const input = event.inputEvent
    if (['mousemove', 'pointermove'].includes(input?.type) && input.buttons !== undefined && !(input.buttons & 1)) {
      // mouseup 在窗口外丢失时也不能继续跟随空闲鼠标；保留最后一份有效位置。
      finish()
      moveable.stopDrag()
      return false
    }
    return true
  }
  function update(event, resize = false) {
    if (!canTransform(event)) return
    const start = starts.get(idOf(event.target))
    if (!start) return
    const offset = resize ? event.drag?.beforeTranslate : event.beforeTranslate
    if (!offset) return
    const next = fromPixels({ x: start.x + offset[0], y: start.y + offset[1],
      width: resize ? event.width : start.width, height: resize ? event.height : start.height }, gestureSize)
    if (next && store.updateLayout([{ i: idOf(event.target), ...next }])) {
      applyGeometry(event.target)
      moved ||= resize || offset.some(value => Math.abs(value) > 0.5)
      suppressClickSelection ||= moved
    }
  }
  function ignored(event) {
    const target = event.inputEvent?.target
    return multiSelect() || event.inputEvent?.shiftKey || target?.closest?.('input, textarea, select, a, [contenteditable="true"], [data-canvas-interactive]')
  }
  function updateGroup(event, kind) {
    if (!canTransform(event) || !event.events?.length || event.events.length !== starts.size) return
    const updates = event.events.map(child => {
      const start = starts.get(idOf(child.target))
      const offset = child.drag?.beforeTranslate
      if (!start || !offset) return null
      const rect = fromPixels({ x: start.x + offset[0], y: start.y + offset[1],
        width: kind === 'resize' ? child.width : start.width, height: kind === 'resize' ? child.height : start.height }, gestureSize)
      return rect && { i: idOf(child.target), ...rect, rotation: kind === 'rotate' ? child.beforeRotation ?? child.beforeRotate : start.rotation }
    })
    if (updates.every(Boolean) && store.updateGroupLayout(updates, gestureSize)) {
      moved = true
      suppressClickSelection = true
      if (kind === 'rotate') lastGroupRotation = event.beforeRotation ?? event.beforeRotate ?? lastGroupRotation
    } else if (kind === 'rotate') event.setGroupRotation?.(lastGroupRotation)
    // 即便拒绝越界事件，也同步最后一份有效几何给 Moveable。
    event.events.forEach(child => applyGeometry(child.target))
  }
  moveable.on('dragStart', (event) => {
    if (ignored(event)) { event.stop(); return }
    begin([event])
    event.set([0, 0])
  }).on('drag', (event) => update(event)).on('dragEnd', finish)
    .on('resizeStart', (event) => {
      if (multiSelect()) { event.stop(); return }
      begin([event])
      const start = starts.get(idOf(event.target))
      event.set?.([start.width, start.height])
      if (event.dragStart) event.dragStart.set([0, 0])
    }).on('resize', (event) => update(event, true)).on('resizeEnd', finish)
    .on('rotateStart', (event) => {
      if (multiSelect()) { event.stop(); return }
      begin([event])
      event.set(store.getModuleById(idOf(event.target)).layout.rotation ?? 0)
    }).on('rotate', (event) => {
      if (!canTransform(event)) return
      store.updateLayout([{ i: idOf(event.target), rotation: event.beforeRotate }])
      applyGeometry(event.target)
    }).on('rotateEnd', finish)
    .on('dragGroupStart', (event) => {
      if (ignored(event)) { event.stop(); return }
      begin(event.events)
      event.events.forEach((child) => child.set([0, 0]))
    }).on('dragGroup', (event) => {
      if (!canTransform(event) || !event.events.length) return
      const delta = constrainGroupDelta([...starts.values()], event.events[0].beforeTranslate, gestureSize)
      const updates = event.events.map((child) => {
        const start = starts.get(idOf(child.target))
        return { i: idOf(child.target), ...fromPixels({ ...start, x: start.x + delta[0], y: start.y + delta[1] }, gestureSize) }
      })
      const success = store.updateGroupLayout ? store.updateGroupLayout(updates, gestureSize) : store.updateLayout(updates)
      if (success && delta.some(value => Math.abs(value) > 0.5)) { moved = true; suppressClickSelection = true }
      event.events.forEach(child => applyGeometry(child.target))
    }).on('dragGroupEnd', finish)
    .on('resizeGroupStart', event => {
      if (multiSelect()) { event.stop(); return }
      begin(event.events)
      event.events.forEach(child => {
        const start = starts.get(idOf(child.target))
        child.set?.([start.width, start.height])
        child.dragStart?.set([0, 0])
      })
    }).on('resizeGroup', event => updateGroup(event, 'resize')).on('resizeGroupEnd', finish)
    .on('rotateGroupStart', event => {
      if (multiSelect()) { event.stop(); return }
      begin(event.events)
      lastGroupRotation = event.currentTarget?.getRect?.().rotation ?? 0
      event.events.forEach(child => {
        child.set?.(starts.get(idOf(child.target)).rotation)
        child.dragStart?.set([0, 0])
      })
    }).on('rotateGroup', event => updateGroup(event, 'rotate')).on('rotateGroupEnd', finish)

  selecto.on('dragStart', (event) => {
    const target = event.inputEvent.target
    const item = target.closest?.('.canvas-item') ?? target
    const module = store.getModuleById(idOf(item))
    clickedItemId = module?.instanceId || ''
    suppressClickSelection = false
    backgroundClickId = module?.semanticRole === 'page-background' ? module.instanceId : ''
    // 框选可从空白、背景、组件或控件内部开始，不交接为组件移动。
    if (multiSelect()) return
    if (target.closest?.('[data-canvas-interactive]') && module) {
      if (!store.selectedIds.includes(module.instanceId)) {
        if (store.selectCanvasModule) store.selectCanvasModule(module.instanceId)
        else store.selectModule(module.instanceId)
      }
      afterChange()
      event.stop()
      return
    }
    if (module && !backgroundClickId && !event.inputEvent.shiftKey) {
      // 普通点击只命中实际组件，避免把鼠标轻抖误作局部框选；移动由统一手势处理。
      event.stop()
      return
    }
    if (moveable.isMoveableElement(target) || target.closest?.('input, textarea, select, a, [contenteditable="true"], [data-canvas-interactive]') ||
      (!event.inputEvent.shiftKey && selectedTargets().some((node) => store.getModuleById(idOf(node))?.semanticRole !== 'page-background' && (node === target || node.contains(target))))) event.stop()
  }).on('select', (event) => {
    if (multiSelect()) {
      const ids = event.selected.map(idOf).filter(id => {
        const module = store.getModuleById(id)
        return module && module.semanticRole !== 'page-background' && store.isModuleVisible(id)
      })
      // 每个矩形只选择本次覆盖的实际元素，不追加旧选区或扩展组合。
      store.selectModules(ids)
      afterChange()
      return
    }
    // 点击命中按真实事件目标决定，不能把重叠的背景、标题和图表一起选中。
    const ids = event.isDragStartEnd && clickedItemId && !backgroundClickId ? [clickedItemId]
      : event.selected.map(idOf).filter((id) => store.getModuleById(id)?.semanticRole !== 'page-background')
    if (store.selectCanvasModules) store.selectCanvasModules(ids)
    else store.selectModules(ids)
    afterChange()
  }).on('selectEnd', (event) => {
    const clickedBackground = backgroundClickId
    backgroundClickId = ''
    if (!event.isClick && !event.isDragStart) suppressClickSelection = true
    if (multiSelect()) {
      sync()
      if (!event.isClick && !event.isDragStart && store.selectedIds.length > 0) onMarqueeComplete()
      return
    }
    // 背景不参与框选，但点击其露出的部分应能打开样式设置。
    if (event.isClick && clickedBackground && !event.inputEvent.shiftKey) {
      store.activeGroupId = ''
      store.selectModule(clickedBackground)
      sync()
      afterChange()
      return
    }
    if ((event.isClick || event.isDragStart) && clickedItemId && !clickedBackground) {
      if (store.selectCanvasModule) store.selectCanvasModule(clickedItemId)
      else store.selectModule(clickedItemId)
    }
    sync()
  })

  const interactiveDrag = bindInteractiveDrag({ stage, store, moveable, sync, enabled: () => !multiSelect(), includeCanvasItems: true })
  // 已选中的多选目标会跳过 Selecto 的点击选择，mouseup 后仍需收敛到单个。
  function onCanvasClick(event) {
    if (multiSelect()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if (suppressClickSelection) {
      suppressClickSelection = false
      event.preventDefault?.()
      event.stopImmediatePropagation?.()
      return
    }
    if (moveable.isMoveableElement(event.target)) return
    const item = event.target.closest?.('.canvas-item')
    const id = idOf(item)
    if (!store.getModuleById(id)) return
    if (store.selectCanvasModule) store.selectCanvasModule(id)
    else store.selectModule(id)
    sync()
    afterChange()
  }
  stage.addEventListener?.('click', onCanvasClick, true)

  return {
    sync,
    get editing() { return editing },
    cancel() {
      store.groupDropTargetId = ''
      interactiveDrag.cancel()
      if (editing) {
        editing = false
        store.cancelEdit()
        Array.from(stage.querySelectorAll('.canvas-item')).forEach(applyGeometry)
        starts.clear()
        afterChange()
      }
      moveable.stopDrag()
    },
    destroy() {
      destroyed = true
      stage.removeEventListener?.('click', onCanvasClick, true)
      interactiveDrag.destroy()
      if (editing) {
        store.cancelEdit()
        Array.from(stage.querySelectorAll('.canvas-item')).forEach(applyGeometry)
      }
      editing = false
      selecto.destroy()
      moveable.destroy()
    },
  }
}
