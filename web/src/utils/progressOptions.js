// Element Plus Progress 的可持久化参数；保留 value/total/unit 兼容已有页面。
export const progressDefaults = {
  progressType: 'line', strokeWidth: 8, progressColor: '#22b8cf', trackColor: '#e2e8f0',
  compact: false, showText: true, textInside: false, showDetail: false, progressWidth: 126,
  strokeLinecap: 'round', status: '', striped: false, stripedFlow: false,
  indeterminate: false, duration: 3,
}
export const progressProps = Object.fromEntries(Object.entries(progressDefaults).map(([key, value]) => [key, {
  type: typeof value === 'boolean' ? Boolean : typeof value === 'number' ? Number : String,
  // 旧实例仍显示原来的数据说明；新实例由目录明确设置为 false。
  default: key === 'showDetail' ? true : value,
}]))
