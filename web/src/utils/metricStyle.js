// 指标卡各部位共用的默认值、Vue props 和面板/AI 字段。
const number = (key, label, min, max) => ({ key, label, type: 'style-number', min, max, style: true })
const choice = (key, label, options) => ({ key, label, type: 'select', options: options.map(([value, label]) => ({ value, label })) })
const color = (key, label) => ({ key, label, type: 'color', style: true, clearable: true, clearValue: '', clearLabel: '恢复默认颜色' })
const fonts = [['', '跟随默认'], ['system-ui', '系统字体'], ['sans-serif', '无衬线'], ['serif', '衬线'], ['monospace', '等宽'], ['Microsoft YaHei', '微软雅黑'], ['PingFang SC', '苹方']]
const weights = [['', '跟随默认'], ...['300', '400', '500', '600', '700', '800', '900'].map(v => [v, v])]
export const metricStyleDefaults = {
  iconOpacity: 1, iconColor: '', iconFit: 'contain', iconRotation: 0,
  valueUnitGap: 6, nameGap: '', metricTextAlign: '',
}
export const metricStyleFields = [
  { ...number('iconOpacity', '图标不透明度（0–1）', 0, 1), groupTitle: '图标样式' },
  { ...color('iconColor', '默认图标颜色'), description: '只影响默认 SVG 图标，不会改变上传图片的颜色；留空恢复默认。' },
  choice('iconFit', '图标图片适配', [['contain', '完整显示'], ['cover', '填满裁剪'], ['fill', '拉伸填满']]),
  number('iconRotation', '图标旋转（度）', -360, 360),
]
for (const [prefix, label] of [['value', '数值'], ['unit', '单位'], ['title', '指标名称'], ['note', '说明（经典排列）']]) {
  Object.assign(metricStyleDefaults, { [`${prefix}FontFamily`]: '', [`${prefix}FontSize`]: '', [`${prefix}FontWeight`]: '',
    [`${prefix}Color`]: '', [`${prefix}LetterSpacing`]: 0, [`${prefix}LineHeight`]: '', [`${prefix}FontStyle`]: '', [`${prefix}Opacity`]: 1 })
  metricStyleFields.push(
    { ...choice(`${prefix}FontFamily`, `${label}字体`, fonts), groupTitle: `${label}样式` },
    number(`${prefix}FontSize`, `${label}字号（px）`, 8, 200),
    choice(`${prefix}FontWeight`, `${label}字重`, weights),
    color(`${prefix}Color`, `${label}颜色`),
    number(`${prefix}LetterSpacing`, `${label}字间距（px）`, -20, 100),
    number(`${prefix}LineHeight`, `${label}行高（倍数）`, .5, 5),
    choice(`${prefix}FontStyle`, `${label}字形`, [['', '跟随默认'], ['normal', '正常'], ['italic', '斜体']]),
    number(`${prefix}Opacity`, `${label}不透明度（0–1）`, 0, 1),
  )
}
metricStyleFields.push(
  { ...choice('metricTextAlign', '内容对齐', [['', '跟随排列结构'], ['left', '左对齐'], ['center', '居中'], ['right', '右对齐']]), groupTitle: '内容间距与对齐' },
  number('valueUnitGap', '数值与单位间距（px）', 0, 100),
  number('nameGap', '名称或说明与数值的间距（px）', 0, 100),
)
// 所有字段均允许留空恢复原布局的默认值。
export const metricStyleProps = Object.fromEntries(Object.entries(metricStyleDefaults).map(([key, value]) => [key, {
  type: metricStyleFields.find(f => f.key === key).type === 'style-number' ? [Number, String] : String,
  default: value,
}]))
export function metricTextStyle(props, prefix) {
  const style = {}
  for (const [suffix, css] of [['FontFamily', 'fontFamily'], ['FontSize', 'fontSize'], ['FontWeight', 'fontWeight'], ['Color', 'color'],
    ['LetterSpacing', 'letterSpacing'], ['LineHeight', 'lineHeight'], ['FontStyle', 'fontStyle'], ['Opacity', 'opacity']]) {
    const value = props[`${prefix}${suffix}`]
    if (value !== '' && value !== undefined) style[css] = ['FontSize', 'LetterSpacing'].includes(suffix) ? `${value}px` : value
  }
  return style
}
