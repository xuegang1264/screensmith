import { validColor } from './basicAppearance.js'

const color = (key, label) => ({ key, label, type: 'color', alpha: true, clearable: true, clearValue: '', clearLabel: '恢复默认', style: true })
const number = (key, label, min, max) => ({ key, label, type: 'style-number', min, max, style: true })
const choice = (key, label, values) => ({ key, label, type: 'select', style: true, options: [['', '跟随默认'], ...values].map(([value, label]) => ({ value, label })) })
const commonFields = [
  color('epTextColor', '文字颜色'), number('epFontSize', '字号（px）', 8, 100),
  choice('epFontWeight', '文字粗细', [['400', '常规'], ['500', '中等'], ['600', '半粗'], ['700', '粗体'], ['800', '特粗']]),
  number('epLineHeight', '文字行高（px）', 8, 200),
  choice('epTextAlign', '文字对齐', [['left', '左对齐'], ['center', '居中'], ['right', '右对齐']]),
  color('epBorderColor', '边框颜色'), number('epBorderWidth', '边框宽度（px）', 0, 20),
  number('epBorderRadius', '圆角（px）', 0, 200),
  number('epPaddingX', '内容水平内边距（px）', 0, 100), number('epPaddingY', '内容垂直内边距（px）', 0, 100),
]
const controlFields = [color('epFocusBorderColor', '聚焦边框颜色'), color('epHoverBorderColor', '悬停边框颜色'), color('epDisabledBackground', '禁用背景色'), color('epDisabledTextColor', '禁用文字颜色')]
const popupFields = [color('epPopupBackground', '弹层背景色'), color('epPopupTextColor', '弹层文字颜色'),
  color('epHoverBackground', '选项悬停背景色'), color('epActiveColor', '选中颜色')]
const perTypeFields = {
  'progress-gauge': [],
  select: [number('epControlHeight', '输入框高度（px）', 16, 200), color('epPlaceholderColor', '占位文字颜色'), ...controlFields, ...popupFields],
  'date-picker': [number('epControlHeight', '输入框高度（px）', 16, 200), color('epPlaceholderColor', '占位文字颜色'), ...controlFields, ...popupFields],
  'data-table': [color('epHeaderBackground', '表头背景色'), color('epHeaderColor', '表头文字颜色'),
    number('epHeaderFontSize', '表头字号（px）', 8, 100), number('epRowHeight', '数据行最小高度（px）', 16, 200),
    color('epRowBackground', '数据行背景色'), color('epStripeBackground', '斑马纹背景色'), color('epHoverBackground', '数据行悬停背景色')],
  tabs: [color('epActiveColor', '选中标签与指示线颜色'), color('epHoverColor', '标签悬停文字颜色'), number('epTabHeight', '标签高度（px）', 16, 200)],
  carousel: [color('epArrowBackground', '箭头背景色'), color('epArrowColor', '箭头颜色'), color('epIndicatorColor', '指示器颜色')],
}
const parts = {
  'progress-gauge': [['track', '线形轨道', '.el-progress-bar__outer'], ['fill', '线形进度', '.el-progress-bar__inner'], ['text', '百分比文字', '.el-progress__text'], ['circle', '环形轨道', '.el-progress-circle__track']],
  select: [['control', '输入框', '.el-select__wrapper'], ['placeholder', '占位文字', '.el-select__placeholder'], ['option', '下拉选项', ':popup .el-select-dropdown__item']],
  'date-picker': [['control', '输入框', '.el-input__wrapper'], ['placeholder', '占位文字', '.el-input__inner::placeholder'], ['calendar', '日期面板', ':popup .el-picker-panel'], ['date', '日期单元格', ':popup .el-date-table-cell__text']],
  'data-table': [['header', '表头', '.el-table th.el-table__cell'], ['row', '数据行', '.el-table__row'], ['cell', '单元格', '.el-table .cell'], ['tooltip', '溢出提示', ':popup']],
  tabs: [['item', '标签', '.el-tabs__item'], ['indicator', '指示线', '.el-tabs__active-bar'], ['pane', '内容面板', '.el-tab-pane']],
  carousel: [['content', '轮播内容', '.slide-copy'], ['arrow', '切换箭头', '.el-carousel__arrow'], ['indicator', '指示器', '.el-carousel__button']],
}
export function getElementStyleParts(type) {
  return (parts[type] || []).map(([key, label, selector]) => ({ key, label, selector }))
}
export const elementStyleTypes = Object.keys(perTypeFields)
export const customCssDescription = '仅当前实例：普通选择器匹配组件内部，:scope 匹配组件外框，:popup 匹配弹层。例如 .el-table th { background-color: #123456; } 或 :popup .el-select-dropdown__item:hover { background-color: #123456; }。仅支持普通规则、类/标签选择器、常用状态与视觉属性，不支持 @规则、嵌套、URL、脚本和改变外框定位。'
export function getElementStyleFields(type) {
  if (!perTypeFields[type]) return []
  return [...commonFields, ...perTypeFields[type], { key: 'customCss', label: '高级 CSS（仅当前组件）', type: 'css', style: true, description: customCssDescription }]
}
export function getElementStyleDefaults(type) { return Object.fromEntries(getElementStyleFields(type).map(field => [field.key, ''])) }
export const elementStyleDefaults = Object.fromEntries([...new Set(elementStyleTypes.flatMap(type => getElementStyleFields(type).map(f => f.key)))].map(key => [key, '']))
export const elementStyleProps = Object.fromEntries(Object.keys(elementStyleDefaults).map(key => [key, { type: key === 'customCss' || key.includes('Color') || key.includes('Background') ? String : [String, Number], default: '' }]))

export function validElementStyleField(field, value) {
  if (field.key === 'customCss') return parseComponentCss(value) !== null
  if (value === '') return true
  if (field.type === 'style-number') return typeof value === 'number' && Number.isFinite(value) && value >= field.min && value <= field.max
  if (field.type === 'select') return field.options.some(option => option.value === value)
  return typeof value === 'string' && validColor(value) && validValue(value)
}

// 有意支持可审查的 CSS 子集：逐条规则、选择器和声明校验；不允许全局规则或资源加载。
const properties = new Set(('color background background-color background-size background-position background-repeat font font-family font-size font-weight font-style line-height letter-spacing text-align text-decoration text-transform text-overflow white-space word-break overflow-wrap vertical-align border border-top border-right border-bottom border-left border-color border-width border-style border-radius border-collapse border-spacing box-shadow outline outline-color outline-width outline-style opacity padding padding-top padding-right padding-bottom padding-left margin margin-top margin-right margin-bottom margin-left width min-width max-width height min-height max-height display visibility overflow overflow-x overflow-y box-sizing gap row-gap column-gap flex flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-content align-self justify-content justify-items justify-self grid-template-columns grid-template-rows grid-column grid-row').split(' '))
const states = new Set(['hover', 'focus', 'focus-visible', 'focus-within', 'active', 'disabled', 'checked', 'first-child', 'last-child', 'only-child', 'empty'])
function validSelector(selector) {
  if (!selector || selector.length > 300) return false
  const alias = selector.match(/^:(scope|popup)(?=$|[\s:.#>])/)
  const rest = alias ? selector.slice(alias[0].length) : selector
  if (alias && /[+~]/.test(rest)) return false
  const normalized = alias ? `scope${rest}` : rest
  if (!/^[a-zA-Z0-9_.#* :>+~-]+$/.test(normalized)) return false
  const tokens = normalized.match(/[^\s>+~]+|[>+~]/g) || []
  if (!tokens.length) return false
  const combinator = token => /^[>+~]$/.test(token)
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (combinator(token)) {
      if (!i || i === tokens.length - 1 || combinator(tokens[i - 1])) return false
      continue
    }
    if (!/^(?:[a-zA-Z][\w-]*|\*)?(?:[.#][a-zA-Z_][\w-]*|::?[a-zA-Z][\w-]*)*$/.test(token)) return false
    for (const match of token.matchAll(/(::?)([a-zA-Z][\w-]*)/g)) {
      if (match[1] === ':' ? !states.has(match[2]) : !['before', 'after', 'placeholder', 'selection', 'marker'].includes(match[2])) return false
    }
  }
  return true
}
function validValue(value) {
  if (!value || value.length > 600 || /[{}<>@\\]/.test(value) || /url\s*\(|expression|javascript|vbscript|data:|\/\*|\*\//i.test(value)) return false
  if (!/^[a-zA-Z0-9_#.,%()\s+*/'"-]+$/.test(value)) return false
  // CSS 字符串不能跨声明，函数只开放纯视觉计算。
  if ((value.match(/'/g) || []).length % 2 || (value.match(/"/g) || []).length % 2) return false
  if ([...value.matchAll(/([a-zA-Z-]+)\s*\(/g)].some(m => !['rgb', 'rgba', 'hsl', 'hsla', 'calc', 'min', 'max', 'clamp', 'linear-gradient', 'radial-gradient', 'oklch', 'oklab', 'lab', 'lch', 'color', 'color-mix', 'var'].includes(m[1].toLowerCase()))) return false
  if ([...value.matchAll(/var\(\s*(--[\w-]+)/g)].some(m => !m[1].startsWith('--el-'))) return false
  let depth = 0
  for (const char of value) { if (char === '(') depth++; if (char === ')' && --depth < 0) return false }
  return depth === 0
}
export function parseComponentCss(source) {
  if (typeof source !== 'string' || source.length > 10000) return null
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '').trim()
  if (!text) return []
  if (/[<@\\]/.test(text)) return null
  const rules = []
  let end = 0
  const regex = /([^{}]+)\{([^{}]*)\}/g
  for (const match of text.matchAll(regex)) {
    if (text.slice(end, match.index).trim()) return null
    end = match.index + match[0].length
    const selectors = match[1].split(',').map(s => s.trim())
    if (!selectors.every(validSelector)) return null
    const declarations = []
    for (const entry of match[2].split(';').map(s => s.trim()).filter(Boolean)) {
      const colon = entry.indexOf(':')
      if (colon < 1) return null
      const property = entry.slice(0, colon).trim().toLowerCase()
      const value = entry.slice(colon + 1).replace(/\s*!important\s*$/i, '').trim()
      if (!(properties.has(property) || /^--el-[a-z0-9-]+$/.test(property)) || !validValue(value)) return null
      if (globalThis.CSS?.supports && !globalThis.CSS.supports(property, value)) return null
      declarations.push([property, value])
    }
    if (!declarations.length || declarations.length > 100) return null
    rules.push({ selectors, declarations })
    if (rules.length > 100) return null
  }
  return text.slice(end).trim() || !rules.length ? null : rules
}

export function compileComponentCss(source, scope) {
  if (!/^ep-style-[a-zA-Z0-9_-]+$/.test(scope)) return ''
  const rules = parseComponentCss(source)
  if (!rules) return ''
  return rules.map(({ selectors, declarations }) => {
    const scoped = selectors.map(selector => selector.startsWith(':popup') ? selector.replace(/^:popup/, `.${scope}-popper`)
      : selector.startsWith(':scope') ? selector.replace(/^:scope/, `.${scope}`) : `.${scope} ${selector}`)
    return `${scoped.join(',')} {${declarations.map(([key, value]) => `${key}:${value} !important;`).join('')}}`
  }).join('\n')
}

// 把稳定的语义字段适配为 Element Plus 内部变量与样式，不把内部选择器暴露给普通表单。
export function buildElementStyle(type, appearance, scope) {
  if (!/^ep-style-[a-zA-Z0-9_-]+$/.test(scope)) return ''
  const safe = {}
  for (const field of getElementStyleFields(type)) if (appearance[field.key] !== '' && appearance[field.key] !== undefined && validElementStyleField(field, appearance[field.key])) safe[field.key] = appearance[field.key]
  const rules = []
  const add = (selectors, declarations) => {
    const pairs = Object.entries(declarations).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}:${value} !important;`).join('')
    if (pairs) rules.push(`${selectors.map(s => {
      const popup = s.startsWith('-popper')
      const tail = (popup ? s.slice(7) : s).trim()
      const pseudo = tail.match(/::(?:before|after|placeholder|selection|marker)$/)?.[0] || ''
      const target = pseudo ? tail.slice(0, -pseudo.length) : tail
      // 结构化样式保持低优先级，高级 CSS 的实例规则可以可靠覆盖它。
      return `.${scope}${popup ? '-popper' : ''}${target ? ` :where(${target})${pseudo}` : ''}`
    }).join(',')} {${pairs}}`)
  }
  const px = key => safe[key] === undefined ? undefined : `${safe[key]}px`
  const vars = {
    '--el-text-color-primary': safe.epTextColor, '--el-text-color-regular': safe.epTextColor, '--el-font-size-base': px('epFontSize'),
    '--el-border-color': safe.epBorderColor, '--el-border-color-light': safe.epBorderColor, '--el-border-color-lighter': safe.epBorderColor,
    '--el-disabled-bg-color': safe.epDisabledBackground, '--el-disabled-text-color': safe.epDisabledTextColor,
    '--el-border-radius-base': px('epBorderRadius'), '--el-color-primary': safe.epActiveColor,
  }
  add(['', '-popper'], vars)
  add([' .el-select__wrapper', ' .el-input__wrapper', ' .el-table', ' .el-tabs', ' .el-carousel'], {
    color: safe.epTextColor, 'font-size': px('epFontSize'), 'font-weight': safe.epFontWeight, 'line-height': px('epLineHeight'), 'text-align': safe.epTextAlign, 'border-radius': px('epBorderRadius'),
    'border-color': safe.epBorderColor,
  })
  add([' .el-table', ' .el-tabs', ' .el-carousel'], { 'border-width': px('epBorderWidth'), 'border-style': safe.epBorderWidth === undefined ? undefined : 'solid' })
  add([' .el-select__selected-item', ' .el-input__inner', ' .el-tabs__item', ' .el-table .cell', ' .slide-copy strong', ' .slide-copy p'], { color: safe.epTextColor, 'font-size': px('epFontSize'), 'font-weight': safe.epFontWeight, 'line-height': px('epLineHeight'), 'text-align': safe.epTextAlign })
  add([' .el-select__wrapper', ' .el-input__wrapper'], { height: px('epControlHeight'), 'min-height': px('epControlHeight'), 'padding-left': px('epPaddingX'), 'padding-right': px('epPaddingX'), 'padding-top': px('epPaddingY'), 'padding-bottom': px('epPaddingY'),
    'box-shadow': safe.epBorderWidth !== undefined ? `inset 0 0 0 ${safe.epBorderWidth}px ${safe.epBorderColor || 'var(--el-border-color)'}` : safe.epBorderColor ? `inset 0 0 0 1px ${safe.epBorderColor}` : undefined })
  const shadow = color => color === undefined ? undefined : `inset 0 0 0 ${safe.epBorderWidth ?? 1}px ${color}`
  add([' .el-select__wrapper:hover', ' .el-input__wrapper:hover'], { 'box-shadow': shadow(safe.epHoverBorderColor) })
  add([' .el-select__wrapper.is-focused', ' .el-input__wrapper.is-focus', ' .el-select__wrapper:focus-within', ' .el-input__wrapper:focus-within'], { 'box-shadow': shadow(safe.epFocusBorderColor) })
  add([' .el-select__wrapper.is-disabled', ' .el-input.is-disabled .el-input__wrapper'], { 'background-color': safe.epDisabledBackground })
  add([' .el-select__wrapper.is-disabled .el-select__selected-item', ' .el-input.is-disabled .el-input__inner'], { color: safe.epDisabledTextColor, '-webkit-text-fill-color': safe.epDisabledTextColor })
  add([' .el-select__placeholder.is-transparent', ' .el-input__inner::placeholder'], { color: safe.epPlaceholderColor })
  add([' .el-table'], { '--el-table-header-bg-color': safe.epHeaderBackground, '--el-table-header-text-color': safe.epHeaderColor, '--el-table-tr-bg-color': safe.epRowBackground, '--el-table-border-color': safe.epBorderColor, '--el-table-border': safe.epBorderWidth === undefined ? undefined : `${safe.epBorderWidth}px solid ${safe.epBorderColor || 'var(--el-table-border-color)'}`,  '--el-table-row-hover-bg-color': safe.epHoverBackground })
  add([' .el-table th.el-table__cell'], { 'background-color': safe.epHeaderBackground, color: safe.epHeaderColor })
  add([' .el-table th .cell'], { color: safe.epHeaderColor, 'font-size': px('epHeaderFontSize') })
  if (safe.epBorderWidth === 0) add([' .el-table__inner-wrapper::before', ' .el-table--border::before', ' .el-table--border::after', ' .el-table__border-left-patch'], { display: 'none' })
  add([' .el-table .el-table__row'], { height: px('epRowHeight') })
  if (safe.epRowHeight !== undefined) add([' .el-table__body .el-table__cell'], { height: px('epRowHeight'), 'padding-top': `${safe.epPaddingY ?? 0}px`, 'padding-bottom': `${safe.epPaddingY ?? 0}px` })
  add([' .slide-copy'], { 'padding-top': px('epPaddingY'), 'padding-bottom': px('epPaddingY') })
  add([' .el-table .el-table__cell'], { 'padding-top': px('epPaddingY'), 'padding-bottom': px('epPaddingY'), 'border-color': safe.epBorderColor, 'border-width': px('epBorderWidth') })
  add([' .el-table .cell', ' .el-tabs__item', ' .slide-copy'], { 'padding-left': px('epPaddingX'), 'padding-right': px('epPaddingX') })
  add([' .el-table__body tr.el-table__row--striped td.el-table__cell'], { 'background-color': safe.epStripeBackground })
  add([' .el-table__body tr:hover > td.el-table__cell'], { 'background-color': safe.epHoverBackground })
  add([' .el-tabs__item'], { height: px('epTabHeight'), 'padding-top': px('epPaddingY'), 'padding-bottom': px('epPaddingY') })
  add([' .el-tabs__item.is-active'], { color: safe.epActiveColor })
  add([' .el-tabs__active-bar'], { 'background-color': safe.epActiveColor })
  add([' .el-tabs__item:hover'], { color: safe.epHoverColor })
  add([' .el-carousel__arrow'], { 'background-color': safe.epArrowBackground, color: safe.epArrowColor })
  add([' .el-carousel__button'], { 'background-color': safe.epIndicatorColor })
  if (type === 'progress-gauge') {
    add([' .el-progress__text', ' .el-progress-bar__innerText', ' .progress p'], { color: safe.epTextColor, 'font-size': px('epFontSize'), 'font-weight': safe.epFontWeight, 'line-height': px('epLineHeight'), 'text-align': safe.epTextAlign })
    add([' .el-progress-bar__outer', ' .el-progress-bar__inner'], { 'border-radius': px('epBorderRadius') })
    add([' .progress'], { 'padding-left': px('epPaddingX'), 'padding-right': px('epPaddingX'), 'padding-top': px('epPaddingY'), 'padding-bottom': px('epPaddingY') })
    add([' .el-progress-bar__outer'], { 'border-color': safe.epBorderColor, 'border-width': px('epBorderWidth'), 'border-style': safe.epBorderWidth === undefined ? undefined : 'solid' })
  }
  add(['-popper'], { '--el-bg-color-overlay': safe.epPopupBackground, '--el-bg-color': safe.epPopupBackground, '--el-text-color-regular': safe.epPopupTextColor, '--el-text-color-primary': safe.epPopupTextColor, '--el-fill-color-light': safe.epHoverBackground,
    'background-color': safe.epPopupBackground, color: safe.epPopupTextColor, 'font-size': px('epFontSize') })
  add(['-popper .el-select-dropdown__item'], { color: safe.epPopupTextColor, 'font-size': px('epFontSize') })
  add(['-popper .el-select-dropdown__item.is-hovering', '-popper .el-select-dropdown__item:hover', '-popper .el-date-table td.available:hover .el-date-table-cell__text'], { 'background-color': safe.epHoverBackground })
  add(['-popper .el-select-dropdown__item.is-selected'], { color: safe.epActiveColor })
  add(['-popper .el-date-table td.current:not(.disabled) .el-date-table-cell__text'], { 'background-color': safe.epActiveColor })
  return rules.join('\n') + '\n' + compileComponentCss(safe.customCss || '', scope)
}
