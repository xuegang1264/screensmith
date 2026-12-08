// 仅变换整张画布的显示，不改变组件坐标或设计尺寸。铺满优先，也可保留比例。
export function fitPreviewViewport(design, viewport, mode = 'fill') {
  if (![design?.width, design?.height, viewport?.width, viewport?.height].every(value => Number.isFinite(value) && value > 0)) return null
  const scaleX = viewport.width / design.width, scaleY = viewport.height / design.height
  const fill = mode !== 'contain'
  const scale = Math.min(viewport.width / design.width, viewport.height / design.height)
  return { width: `${design.width}px`, height: `${design.height}px`, flex: 'none', position: 'absolute',
    left: `${fill ? 0 : (viewport.width - design.width * scale) / 2}px`, top: `${fill ? 0 : (viewport.height - design.height * scale) / 2}px`,
    transformOrigin: 'top left', transform: fill ? `scale(${scaleX}, ${scaleY})` : `scale(${scale})` }
}
