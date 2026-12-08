import { validBackgroundGradient } from './backgroundGradient.js'
const textKinds = new Set(['text', 'button', 'region'])
const basicKinds = new Set(['rectangle', 'circle', 'text', 'button', 'line', 'region', 'image'])
export const isBasicKind = (kind) => basicKinds.has(kind)
export const hasTextAppearance = (kind) => textKinds.has(kind)

// 缺省值兼容已经保存的基础组件，不需要迁移页面。
export function getBasicAppearance(kind, props = {}) {
  return {
    fill: 'transparent', stroke: '#9ca3af', borderWidth: 1, borderStyle: kind === 'line' ? 'solid' : 'none',
    borderRadius: kind === 'rectangle' ? 8 : 6, opacity: 1, backgroundOpacity: 1,
    backgroundGradient: '', backgroundImage: '', backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat',
    color: 'inherit', fontSize: kind === 'text' ? 24 : kind === 'region' ? 16 : 14,
    imageSource: '', imageFit: 'contain', imageAlt: '', imagePlaceholder: '',
    fontFamily: 'system-ui', fontStyle: 'normal', lineHeight: 1.4, padding: 4,
    fontWeight: '400', letterSpacing: 0, textAlign: kind === 'text' ? 'left' : 'center',
    ...props,
  }
}

export function validImageSource(source) {
  if (typeof source !== 'string' || /[\u0000-\u001f]/.test(source)) return false
  if (!source) return true
  if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(source)) return true
  try { return ['http:', 'https:'].includes(new URL(source).protocol) } catch { return false }
}

export function validColor(color) {
  if (typeof color !== 'string' || !color || /[;{}]/.test(color)) return false
  if (globalThis.CSS?.supports) return CSS.supports('color', color)
  return /^(#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|[a-z]+|(?:rgba?|hsla?|oklch|oklab|lab|lch|color|var)\([^;{}]*\))$/i.test(color)
}

// 手动面板与未来 AI 共用属性白名单；无效修改整体拒绝。
export function normalizeBasicAppearance(kind, patch) {
  if (!isBasicKind(kind) || !patch || typeof patch !== 'object' || Array.isArray(patch)) return null
  const colors = ['stroke', 'fill', ...(hasTextAppearance(kind) || kind === 'image' ? ['color'] : [])]
  const ranges = { borderWidth: [0, 40], opacity: [0, 1] }
  Object.assign(ranges, { backgroundOpacity: [0, 1] })
  if (!['line', 'circle'].includes(kind)) ranges.borderRadius = [0, 500]
  if (hasTextAppearance(kind)) ranges.fontSize = [8, 200]
  if (hasTextAppearance(kind)) Object.assign(ranges, { letterSpacing: [-20, 100], lineHeight: [.5, 5], padding: [0, 100] })
  const enums = { borderStyle: ['solid', 'dashed', 'dotted', 'none'] }
  Object.assign(enums, {
    backgroundSize: ['cover', 'contain', 'auto', 'fill'], backgroundPosition: ['center', 'top', 'bottom', 'left', 'right'],
    backgroundRepeat: ['no-repeat', 'repeat', 'repeat-x', 'repeat-y'],
  })
  if (hasTextAppearance(kind)) Object.assign(enums, { textAlign: ['left', 'center', 'right'], fontWeight: ['300', '400', '500', '600', '700', '800', '900'], fontFamily: ['system-ui', 'sans-serif', 'serif', 'monospace', 'Microsoft YaHei', 'PingFang SC'], fontStyle: ['normal', 'italic'] })
  if (kind === 'image') enums.imageFit = ['contain', 'cover', 'fill']
  const result = {}
  for (const [key, value] of Object.entries(patch)) {
    if (colors.includes(key)) { if (!validColor(value)) return null; result[key] = value }
    else if (Object.hasOwn(ranges, key)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null
      const [min, max] = ranges[key]
      result[key] = Math.max(min, Math.min(max, value))
    } else if (Object.hasOwn(enums, key)) { if (!enums[key].includes(value)) return null; result[key] = value }
    else if (key === 'backgroundGradient') { if (!validBackgroundGradient(value)) return null; result[key] = value }
    else if ((key === 'backgroundImage' || (kind === 'image' && key === 'imageSource'))) {
      if (!validImageSource(value)) return null
      result[key] = value
    } else if (kind === 'image' && ['imageAlt', 'imagePlaceholder'].includes(key) && typeof value === 'string' && value.length <= 1000) result[key] = value
    else return null
  }
  return result
}

export function backgroundCss(values) {
  const image = values.backgroundImage && validImageSource(values.backgroundImage) ? `url(${JSON.stringify(values.backgroundImage)})` : ''
  const gradient = values.backgroundGradient && validBackgroundGradient(values.backgroundGradient) ? values.backgroundGradient : ''
  const size = values.backgroundSize === 'fill' ? '100% 100%' : values.backgroundSize
  return { backgroundColor: values.fill,
    backgroundImage: [image, gradient].filter(Boolean).join(', ') || 'none',
    backgroundSize: image && gradient ? `${size}, 100% 100%` : gradient ? '100% 100%' : size,
    backgroundPosition: image && gradient ? `${values.backgroundPosition}, center` : values.backgroundPosition,
    backgroundRepeat: image && gradient ? `${values.backgroundRepeat}, no-repeat` : gradient ? 'no-repeat' : values.backgroundRepeat,
    opacity: values.backgroundOpacity }
}
