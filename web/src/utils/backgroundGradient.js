export const gradientDescription = '渐变背景，留空禁用。支持2–8个色标的 linear-gradient(135deg, #123456 0%, #22b8cf 100%) 或 radial-gradient(circle at 50% 45%, #123456 0%, transparent 100%)；色标位置0–100%递增，颜色支持十六进制、rgb/rgba、hsl/hsla及常用颜色名；禁止URL、变量和其他CSS声明。图片位于渐变上层。'
const directions = { 'to top': 0, 'to right': 90, 'to bottom': 180, 'to left': 270, 'to top right': 45, 'to right top': 45, 'to bottom right': 135, 'to right bottom': 135, 'to bottom left': 225, 'to left bottom': 225, 'to top left': 315, 'to left top': 315 }
function color(value) {
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) return true
  if (/^(?:transparent|black|white|red|green|blue|yellow|orange|purple|pink|gray|grey|cyan|teal|navy|silver|maroon|lime|olive|aqua|fuchsia)$/i.test(value)) return true
  const match = value.match(/^(rgb|rgba|hsl|hsla)\(([^()]*)\)$/i)
  if (!match) return false
  const parts = match[2].split(',').map(part => part.trim())
  const count = match[1].toLowerCase().endsWith('a') ? 4 : 3
  return parts.length === count && parts.every(part => /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%?$/.test(part))
}
export function parseBackgroundGradient(value) {
  if (typeof value !== 'string' || !value || value.length > 2000 || /[;{}<>@\\\u0000-\u001f]/.test(value)) return null
  const match = value.trim().match(/^(linear|radial)-gradient\((.*)\)$/i)
  if (!match) return null
  const args = [], input = match[2]
  let depth = 0, start = 0
  for (let i = 0; i < input.length; i++) {
    if (input[i] === '(') depth++
    if (input[i] === ')' && --depth < 0) return null
    if (input[i] === ',' && depth === 0) { args.push(input.slice(start, i).trim()); start = i + 1 }
  }
  if (depth) return null
  args.push(input.slice(start).trim())
  const type = match[1].toLowerCase()
  let angle = 180, radialPosition, radialShape
  if (type === 'linear') {
    const direction = args[0].toLowerCase(), degrees = direction.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))deg$/)
    if (degrees) { angle = Number(degrees[1]); args.shift() }
    else if (Object.hasOwn(directions, direction)) { angle = directions[direction]; args.shift() }
    if (!Number.isFinite(angle) || Math.abs(angle) > 360) return null
  } else {
    const radial = args[0].match(/^(circle|ellipse)(?: at (center|(?:\d+(?:\.\d+)?|\.\d+)% (?:\d+(?:\.\d+)?|\.\d+)%))?$/i)
    if (radial) {
      radialShape = radial[1].toLowerCase()
      radialPosition = radial[2] || 'center'
      if (radialPosition !== 'center' && radialPosition.split(' ').some(value => parseFloat(value) > 100)) return null
      args.shift()
    }
  }
  if (args.length < 2 || args.length > 8) return null
  const stops = args.map(arg => {
    const stop = arg.match(/^(.*?)(?:\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))%)?$/)
    return stop && color(stop[1]) ? { color: stop[1], position: stop[2] === undefined ? null : Number(stop[2]) } : null
  })
  if (stops.some(stop => !stop || (stop.position !== null && (stop.position < 0 || stop.position > 100)))) return null
  stops[0].position ??= 0
  stops.at(-1).position ??= 100
  let anchor = 0
  for (let i = 1; i < stops.length; i++) if (stops[i].position !== null) {
    if (stops[i].position < stops[anchor].position) return null
    for (let j = anchor + 1; j < i; j++) stops[j].position = stops[anchor].position + (stops[i].position - stops[anchor].position) * (j - anchor) / (i - anchor)
    anchor = i
  }
  return { type, angle, stops, ...(radialPosition ? { radialPosition, radialShape } : {}) }
}
export const validBackgroundGradient = value => value === '' || !!parseBackgroundGradient(value)
export function gradientCss({ type = 'linear', angle = 135, stops, radialPosition = 'center', radialShape = 'circle' }) {
  return `${type}-gradient(${type === 'radial' ? `${radialShape} at ${radialPosition}` : `${angle}deg`}, ${stops.map(stop => `${stop.color} ${Number(stop.position.toFixed(3))}%`).join(', ')})`
}
