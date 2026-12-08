// 工具窗位置和原生 resize 尺寸仅存在于 DOM/内存中，不进入画布状态和撤销历史。
const instances = new WeakMap()

export const floatingPanel = {
  mounted(element) {
    const view = element.ownerDocument?.defaultView
    if (!view) return
    let gesture = null
    let moved = false
    const clamp = (x, y) => {
      const rect = element.getBoundingClientRect()
      return {
        x: Math.max(0, Math.min(x, Math.max(0, view.innerWidth - rect.width))),
        y: Math.max(0, Math.min(y, Math.max(0, view.innerHeight - rect.height))),
      }
    }
    const place = (x, y) => {
      const point = clamp(x, y)
      Object.assign(element.style, { left: `${point.x}px`, top: `${point.y}px`, right: 'auto', bottom: 'auto' })
    }
    const reflow = () => {
      if (!moved || !element.getBoundingClientRect().width) return
      const rect = element.getBoundingClientRect()
      place(rect.left, rect.top)
    }
    const move = event => {
      if (!gesture || event.pointerId !== gesture.id) return
      event.preventDefault()
      event.stopPropagation()
      moved = true
      place(gesture.left + event.clientX - gesture.x, gesture.top + event.clientY - gesture.y)
    }
    const finish = event => {
      if (event?.pointerId != null && gesture && event.pointerId !== gesture.id) return
      const id = gesture?.id
      gesture = null
      element.classList.remove('is-panel-dragging')
      view.removeEventListener('pointermove', move, true)
      view.removeEventListener('pointerup', finish, true)
      view.removeEventListener('pointercancel', finish, true)
      view.removeEventListener('blur', finish)
      if (id != null && element.hasPointerCapture?.(id)) element.releasePointerCapture(id)
    }
    const start = event => {
      if (gesture || event.button !== 0 || event.isPrimary === false) return
      const handle = event.target.closest?.('[data-floating-handle]')
      if (!handle || !element.contains(handle) || event.target.closest?.('button, input, textarea, select, a')) return
      const rect = element.getBoundingClientRect()
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top }
      event.preventDefault()
      event.stopPropagation()
      element.classList.add('is-panel-dragging')
      element.setPointerCapture?.(event.pointerId)
      view.addEventListener('pointermove', move, { capture: true, passive: false })
      view.addEventListener('pointerup', finish, true)
      view.addEventListener('pointercancel', finish, true)
      view.addEventListener('blur', finish)
    }
    // 原生 resize 会写入内联宽高，观察尺寸变化以同步修正视口边界。
    const observer = view.ResizeObserver ? new view.ResizeObserver(() => {
      if (!element.getBoundingClientRect().width) return
      moved = true
      reflow()
    }) : null
    observer?.observe(element)
    element.addEventListener('pointerdown', start)
    view.addEventListener('resize', reflow)
    instances.set(element, { reflow, dispose() {
      finish()
      observer?.disconnect()
      element.removeEventListener('pointerdown', start)
      view.removeEventListener('resize', reflow)
    } })
  },
  updated(element) { instances.get(element)?.reflow() },
  beforeUnmount(element) {
    instances.get(element)?.dispose()
    instances.delete(element)
  },
}
