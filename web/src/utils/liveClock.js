// 时间仅存在于运行时，每次读设备时钟；不累加秒数，也不写画布历史。
export const clockDefaults = { iconSource: '', iconSize: 22, iconColor: '#64748b', contentGap: 8,
  fontSize: 20, textColor: '#303133', clockFontWeight: '400', clockLetterSpacing: 0 }
export const clockProps = Object.fromEntries(Object.entries(clockDefaults).map(([key, value]) => [key, {
  type: typeof value === 'number' ? Number : String, default: value,
}]))
const pad = value => String(value).padStart(2, '0')
export function formatLocalDateTime(timestamp) {
  const date = new Date(timestamp)
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
export function startLiveClock(onTick, { now = () => Date.now(), schedule = setTimeout, cancel = clearTimeout } = {}) {
  let timer, stopped = false
  function refresh() {
    if (stopped) return
    if (timer !== undefined) cancel(timer)
    const timestamp = now()
    onTick(timestamp)
    timer = schedule(refresh, 1000 - timestamp % 1000)
  }
  refresh()
  return { refresh, stop() { stopped = true; if (timer !== undefined) cancel(timer) } }
}
