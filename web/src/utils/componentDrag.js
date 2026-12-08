export const COMPONENT_DRAG_TYPE = 'application/x-ai-ui-component'

// 鼠标落点为组件中心，换算到画布本身的网格坐标，兼容滚动和边界。
export function getComponentDropPosition(point, geometry, size) {
  const { left, top, width, rowHeight, scrollTop = 0, scaleY = 1 } = geometry
  if (!(width > 0 && rowHeight > 0 && scaleY > 0)) return null
  if (![point.clientX, point.clientY, left, top].every(Number.isFinite)) return null
  return {
    x: Math.max(0, Math.min(60 - size.w, Math.round((point.clientX - left) / width * 60 - size.w / 2))),
    y: Math.max(0, Math.min(100 - size.h, Math.round(((point.clientY - top) / scaleY + scrollTop) / rowHeight - size.h / 2))),
  }
}
