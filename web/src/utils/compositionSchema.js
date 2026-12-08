import { validImageSource } from './basicAppearance.js'

export const compositionTypes = ['user-info', 'progress-gauge', 'ranking-list', 'tabs', 'carousel']
export const isCompositionGroup = group => !!group?.composition || group?.semanticRole === 'metric-composition'
export const compositionPartPattern = /^(background|avatar|name|title|percentage|track|fill|detail|viewport|row:[a-zA-Z0-9_-]{1,64}:(rank|label|value|track|fill|progress)|page:[a-zA-Z0-9_-]{1,64}:(button|text|image|description))$/
export const safeCompositionKey = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
const text = (value, max = 10000) => typeof value === 'string' && value.length <= max
const finite = value => typeof value === 'number' && Number.isFinite(value)
const copy = value => JSON.parse(JSON.stringify(value))
export const compositionDefaults = {
  'user-info': { title: '用户信息', username: '用户名', avatarSource: '', avatarShape: 'circle' },
  'progress-gauge': { title: '目标完成率', value: 76, total: 100, unit: '项' },
  'ranking-list': { title: '区域排行', unit: '次', visibleCount: 5, items: [{ id: 'a', label: '区域 A', value: 986 }, { id: 'b', label: '区域 B', value: 852 }, { id: 'c', label: '区域 C', value: 731 }, { id: 'd', label: '区域 D', value: 605 }, { id: 'e', label: '区域 E', value: 480 }] },
  tabs: { title: '信息分区', activeId: 'overview', pages: [{ id: 'overview', label: '概览', content: '在这里展示业务概览内容', image: '' }, { id: 'details', label: '详情', content: '在这里展示详细数据', image: '' }] },
  carousel: { title: '内容轮播', activeId: 'overview', autoplay: false, interval: 4000, loop: true, pauseOnHover: true,
    pages: [{ id: 'overview', label: '业务概览', content: '展示关键指标和业务动态', image: '' }, { id: 'details', label: '趋势分析', content: '展示数据变化和发展趋势', image: '' }] },
}

export function normalizeCompositionSettings(type, current, patch) {
  if (!compositionTypes.includes(type) || !patch || typeof patch !== 'object' || Array.isArray(patch)) return null
  if (Object.keys(patch).some(key => !Object.hasOwn(compositionDefaults[type], key))) return null
  const result = { ...copy(compositionDefaults[type]), ...copy(current), ...copy(patch) }
  for (const [key, value] of Object.entries(result)) {
    if (['title', 'unit', 'username'].includes(key) && !text(value)) return null
    if (['value', 'total'].includes(key) && (!finite(value) || value < 0 || (key === 'total' && value <= 0))) return null
    if (key === 'avatarSource' && !validImageSource(value)) return null
    if (key === 'avatarShape' && !['circle', 'rounded', 'square'].includes(value)) return null
    if (['autoplay', 'loop', 'pauseOnHover'].includes(key) && typeof value !== 'boolean') return null
    if (key === 'visibleCount' && (!Number.isInteger(value) || value < 1 || value > 50)) return null
    if (key === 'interval' && (!finite(value) || value < 1000 || value > 3600000)) return null
    if (key === 'items' || key === 'pages') {
      if (!Array.isArray(value) || value.length > 50 || (key === 'pages' && !value.length)) return null
      const ids = new Set()
      for (const item of value) {
        const keys = key === 'items' ? ['id', 'label', 'value'] : ['id', 'label', 'content', 'image']
        if (!item || typeof item !== 'object' || Object.keys(item).some(k => !keys.includes(k)) || !safeCompositionKey(item.id) || ids.has(item.id) || !text(item.label)) return null
        ids.add(item.id)
        if (key === 'items' && (!finite(item.value) || item.value < 0)) return null
        if (key === 'pages' && (!text(item.content) || !validImageSource(item.image))) return null
      }
    }
    if (key === 'activeId' && !safeCompositionKey(value)) return null
    if (!Object.hasOwn(compositionDefaults[type], key)) return null
  }
  if (result.pages && !result.pages.some(page => page.id === result.activeId)) {
    if (Object.hasOwn(patch, 'activeId')) return null
    result.activeId = result.pages[0].id
  }
  return result
}

export function normalizeCompositionLayout(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !['mode', 'direction', 'gap', 'padding', 'align'].includes(k))) return null
  const next = { mode: 'auto', direction: 'column', gap: 6, padding: 6, align: 'stretch', ...value }
  if (!['auto', 'free'].includes(next.mode) || !['row', 'column'].includes(next.direction) || !['start', 'center', 'end', 'stretch'].includes(next.align)
    || !Number.isFinite(next.gap) || next.gap < 0 || next.gap > 100 || !Number.isFinite(next.padding) || next.padding < 0 || next.padding > 100) return null
  return next
}

export function normalizeComposition(value) {
  if (!value || ![1, 2].includes(value.version) || (value.version === 2 && value.type !== 'ranking-list') || !compositionTypes.includes(value.type)) return null
  const settings = normalizeCompositionSettings(value.type, {}, value.settings ?? {})
  const layout = normalizeCompositionLayout(value.layout)
  return settings && layout ? { version: value.version, type: value.type, settings, layout } : null
}

const obj = properties => ({ type: 'object', properties, additionalProperties: false })
const str = { type: 'string', maxLength: 10000 }
export function compositionSettingsSchema(type) {
  const properties = { title: str }
  if (type === 'user-info') Object.assign(properties, { username: str, avatarSource: { type: 'string', maxLength: 3000000 }, avatarShape: { type: 'string', enum: ['circle', 'rounded', 'square'] } })
  if (type === 'progress-gauge') Object.assign(properties, { value: { type: 'number', minimum: 0 }, total: { type: 'number', exclusiveMinimum: 0 }, unit: str })
  const id = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,64}$' }
  if (type === 'ranking-list') Object.assign(properties, { unit: str, visibleCount: { type: 'integer', minimum: 1, maximum: 50 }, items: { type: 'array', maxItems: 50, items: { ...obj({ id, label: str, value: { type: 'number', minimum: 0 } }), required: ['id', 'label', 'value'] } } })
  if (['tabs', 'carousel'].includes(type)) Object.assign(properties, { activeId: id, pages: { type: 'array', minItems: 1, maxItems: 50, items: { ...obj({ id, label: str, content: str, image: { type: 'string', maxLength: 3000000 } }), required: ['id', 'label', 'content', 'image'] } } })
  if (type === 'carousel') Object.assign(properties, { autoplay: { type: 'boolean' }, interval: { type: 'number', minimum: 1000, maximum: 3600000 }, loop: { type: 'boolean' }, pauseOnHover: { type: 'boolean' } })
  return obj(properties)
}


export function isRankingProgressMember(group, member) {
  return group?.composition?.type === 'ranking-list' && !!member?.part?.match(/^row:[^:]+:progress$/)
}
export function isRankingProgressDataPatch(group, member, patch) {
  return isRankingProgressMember(group, member) && Object.keys(patch).some(key => ['value', 'total', 'unit'].includes(key))
}
