import Moveable from 'moveable'
import Selecto from 'selecto'
import { nextTick, onMounted, onUnmounted, watch } from 'vue'
import { createCanvasInteraction } from '../utils/canvasInteraction.js'

export function useCanvasInteraction(stageRef, store, editable, multiSelect = () => false, onMarqueeComplete = () => {}) {
  let controller
  let observer
  let disposed = false
  let refreshPending = false
  let completingMarquee = false
  const refresh = () => {
    // 手势中 Moveable 自行同步控制框，不再为每条响应式修改安排 DOM 测量。
    if (disposed || controller?.editing || refreshPending) return
    refreshPending = true
    nextTick(() => {
      refreshPending = false
      if (!disposed) controller?.sync()
    })
  }
  function mount() {
    controller?.destroy()
    controller = editable() ? createCanvasInteraction({ stage: stageRef.value, store,
      Moveable, Selecto, multiSelect, afterChange: refresh,
      onMarqueeComplete: () => {
        completingMarquee = true
        try { onMarqueeComplete() }
        finally { completingMarquee = false }
      },
    }) : null
    refresh()
  }
  onMounted(() => {
    mount()
    observer = new ResizeObserver(refresh)
    observer.observe(stageRef.value)
  })
  watch(editable, () => { if (stageRef.value) mount() })
  watch(multiSelect, () => {
    if (!stageRef.value) return
    // 正常完成时沿用控制器，保留 mouseup 后 click 的拦截状态与插件选中框。
    // 手动切换或 Esc 仍销毁旧手势，避免留下活动矩形。
    if (completingMarquee) controller?.sync()
    else mount()
  }, { flush: 'sync' })
  watch(() => [store.selectedIds.slice(), store.modules], refresh, { deep: true, flush: 'post' })
  onUnmounted(() => {
    disposed = true
    observer?.disconnect()
    controller?.destroy()
  })
  return { cancelGesture: () => controller?.cancel() }
}
