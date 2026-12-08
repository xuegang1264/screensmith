// 保留旧页面的 60×100 坐标，交互时与 DOM 像素换算，支持小数精度。
export function toPixels(layout, size) {
  return { x: layout.x / 60 * size.width, y: layout.y / 100 * size.height,
    width: layout.w / 60 * size.width, height: layout.h / 100 * size.height }
}
export function fromPixels(rect, size) {
  if (!(size.width > 0 && size.height > 0) ||
    ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null
  return { x: rect.x / size.width * 60, y: rect.y / size.height * 100,
    w: rect.width / size.width * 60, h: rect.height / size.height * 100 }
}

// 多选整体移动统一裁剪偏移，避免碰到边界时破坏元素之间的间距。
export function constrainGroupDelta(rects, delta, size) {
  const corners = rects.flatMap(item => {
    const angle = (item.rotation || 0) * Math.PI / 180
    const cos = Math.cos(angle), sin = Math.sin(angle)
    return [[-item.width / 2, -item.height / 2], [item.width / 2, -item.height / 2], [item.width / 2, item.height / 2], [-item.width / 2, item.height / 2]]
      .map(([x, y]) => [item.x + item.width / 2 + x * cos - y * sin, item.y + item.height / 2 + x * sin + y * cos])
  })
  const left = Math.min(...corners.map(p => p[0])), top = Math.min(...corners.map(p => p[1]))
  const right = Math.max(...corners.map(p => p[0])), bottom = Math.max(...corners.map(p => p[1]))
  return [Math.max(-left, Math.min(size.width - right, delta[0])),
    Math.max(-top, Math.min(size.height - bottom, delta[1]))]
}
