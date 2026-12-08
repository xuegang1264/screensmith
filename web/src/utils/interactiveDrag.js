// 控件保留原生点击；普通组件可复用相同的阈值、按键状态与过期手势保护。
export function bindInteractiveDrag({ stage, store, moveable, sync, enabled = () => true, includeCanvasItems = false }) {
  const doc = stage.ownerDocument
  const win = doc.defaultView
  if (!stage.addEventListener || !doc.addEventListener) return { cancel() {}, destroy() {} }
  let pending = null
  let clickTimer
  const editable = 'input:not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled]), select, [contenteditable="true"], .el-scrollbar__bar'
  function clearClick() {
    clearTimeout(clickTimer)
    doc.removeEventListener('click', blockClick, true)
  }
  function blockClick(event) {
    event.preventDefault()
    event.stopImmediatePropagation()
    clearClick()
  }
  function stopTracking() {
    pending = null
    doc.removeEventListener('mousemove', move, true)
    doc.removeEventListener('mouseup', up, true)
    doc.removeEventListener('pointerup', up, true)
    doc.removeEventListener('pointercancel', up, true)
    win.removeEventListener?.('blur', up)
  }
  function down(event) {
    clearClick()
    stopTracking()
    if (!enabled() || event.button !== 0 || event.shiftKey || event.target.closest?.('.moveable-control-box') ||
      (!includeCanvasItems && !event.target.closest?.('[data-canvas-interactive]')) || event.target.closest(editable)) return
    const item = event.target.closest?.('.canvas-item')
    const module = store.getModuleById(item?.dataset.elementId)
    if (!module || module.layout.draggable === false || module.semanticRole === 'page-background') return
    pending = { item, x: event.clientX, y: event.clientY, dragging: false }
    doc.addEventListener('mousemove', move, true)
    doc.addEventListener('mouseup', up, true)
    doc.addEventListener('pointerup', up, true)
    doc.addEventListener('pointercancel', up, true)
    win.addEventListener?.('blur', up)
  }
  function move(event) {
    if (!pending) return
    if (event.buttons !== undefined && !(event.buttons & 1)) { up(); return }
    if (pending.dragging) { event.preventDefault(); return }
    if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < 4) return
    const gesture = pending
    gesture.dragging = true
    event.preventDefault()
    // 只取消拖动后的 click，正常点击和轻微手抖仍交给控件。
    doc.addEventListener('click', blockClick, true)
    const id = gesture.item.dataset.elementId
    if (!store.selectedIds.includes(id)) {
      if (store.selectCanvasModule) store.selectCanvasModule(id)
      else store.selectModule(id)
    }
    const start = () => {
      if (pending !== gesture || !enabled()) return
      // 使用原始按下位置，避免超过阈值后的位移被吃掉。
      // target 指向外框，绕过控件内部对拖动的保护；不向控件派发合成事件。
      const input = new win.MouseEvent('mousedown', { clientX: gesture.x, clientY: gesture.y,
        button: 0, buttons: 1, bubbles: true, cancelable: true, view: win })
      Object.defineProperty(input, 'target', { value: gesture.item })
      moveable.dragStart(input)
    }
    const targets = Array.isArray(moveable.target) ? moveable.target : [moveable.target]
    const desired = Array.from(stage.querySelectorAll('.canvas-item')).filter(node => store.selectedIds.includes(node.dataset.elementId))
    if (desired.length === targets.length && desired.every((node, i) => node === targets[i])) start()
    else {
      const changed = moveable.waitToChangeTarget()
      sync()
      changed.then(start)
    }
  }
  function up() {
    const dragged = pending?.dragging
    stopTracking()
    if (dragged) clickTimer = setTimeout(clearClick, 0)
  }
  stage.addEventListener('mousedown', down, true)
  return {
    cancel() { stopTracking(); clearClick() },
    destroy() { stopTracking(); clearClick(); stage.removeEventListener('mousedown', down, true) },
  }
}
