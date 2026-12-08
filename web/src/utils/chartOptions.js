export const chartDefaults = {
  chartColor: '#5470c6', smooth: true, lineWidth: 2, lineStyle: 'solid', showSymbol: true, symbolSize: 5,
  areaFill: false, areaOpacity: 0.2, showLabels: false, labelPosition: 'top', barWidth: 28,
  showLegend: false, legendPosition: 'top', showTooltip: true, showXAxis: true, showYAxis: true,
  xAxisName: '', yAxisName: '', axisLabelColor: '#9ca3af', axisFontSize: 12, xLabelRotate: 0,
  showSplitLine: true, yMin: '', yMax: '', gridLeft: 8, gridRight: 12, gridTop: 12, gridBottom: 8,
  animation: true, showDataZoom: false, advancedOption: {},
}
export const chartPropDefinitions = Object.fromEntries(Object.entries(chartDefaults).map(([key, value]) => [key, {
  type: Array.isArray(value) ? Array : typeof value === 'object' ? Object : typeof value === 'boolean' ? Boolean : typeof value === 'number' ? Number : String,
  default: typeof value === 'object' ? () => ({ ...value }) : value,
}]))
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype

export function validChartJson(value) {
  let count = 0
  function valid(node, depth) {
    if (++count > 50000 || depth > 32) return false
    if (node === null || typeof node === 'string' || typeof node === 'boolean') return true
    if (typeof node === 'number') return Number.isFinite(node)
    if (Array.isArray(node)) return node.every(child => valid(child, depth + 1))
    if (!object(node)) return false
    return Object.entries(node).every(([key, child]) => !['__proto__', 'prototype', 'constructor'].includes(key) && valid(child, depth + 1))
  }
  if (!object(value) || !valid(value, 0)) return false
  for (const key of ['series', 'xAxis', 'yAxis', 'grid', 'legend', 'dataZoom', 'dataset']) {
    if (key in value && !(Array.isArray(value[key]) ? value[key].every(object) : object(value[key]))) return false
  }
  return JSON.stringify(value).length <= 200000
}

// 对象逐层覆盖，数组整体替换。高级 JSON 永远只覆盖用户明确提供的键。
export function mergeChartOptions(base, patch) {
  const result = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) continue
    result[key] = object(value) && object(result[key]) ? mergeChartOptions(result[key], value)
      : value !== null && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value
  }
  return result
}

export function buildChartOption(input = {}) {
  const p = { ...chartDefaults, ...input }
  const bar = p.chartType === 'bar'
  const legend = p.legendPosition === 'bottom' ? { bottom: 0 } : { top: 0 }
  const option = {
    backgroundColor: 'transparent', animation: p.animation,
    tooltip: { show: p.showTooltip, trigger: 'axis', confine: true },
    legend: { show: p.showLegend, ...legend, data: [p.seriesName || '数值'] },
    grid: { left: p.gridLeft, right: p.gridRight, top: p.gridTop + (p.showLegend && p.legendPosition === 'top' ? 28 : 0),
      bottom: p.gridBottom + (p.showLegend && p.legendPosition === 'bottom' ? 28 : 0) + (p.showDataZoom ? 32 : 0), containLabel: true },
    xAxis: { show: p.showXAxis, name: p.xAxisName, type: 'category', data: p.labels || [], boundaryGap: bar,
      axisLabel: { hideOverlap: true, color: p.axisLabelColor, fontSize: p.axisFontSize, rotate: p.xLabelRotate } },
    yAxis: { show: p.showYAxis, name: p.yAxisName, type: 'value', splitLine: { show: p.showSplitLine },
      ...(p.yMin !== '' ? { min: Number(p.yMin) } : {}), ...(p.yMax !== '' ? { max: Number(p.yMax) } : {}),
      axisLabel: { color: p.axisLabelColor, fontSize: p.axisFontSize } },
    dataZoom: p.showDataZoom ? [{ type: 'inside' }, { type: 'slider', bottom: p.showLegend && p.legendPosition === 'bottom' ? 24 : 0, height: 18 }] : [],
    series: [{ name: p.seriesName || '数值', type: bar ? 'bar' : 'line', data: p.values || [],
      itemStyle: { color: p.chartColor },
      label: { show: p.showLabels, position: p.labelPosition },
      ...(bar ? { barMaxWidth: p.barWidth } : { smooth: p.smooth, showSymbol: p.showSymbol, symbolSize: p.symbolSize,
        lineStyle: { color: p.chartColor, width: p.lineWidth, type: p.lineStyle },
        ...(p.areaFill ? { areaStyle: { color: p.chartColor, opacity: p.areaOpacity } } : {}) }),
    }],
  }
  return mergeChartOptions(option, validChartJson(p.advancedOption) ? p.advancedOption : {})
}
