import { clockDefaults } from '../../../utils/liveClock.js'
import { progressDefaults } from '../../../utils/progressOptions.js'
import { getElementStyleDefaults } from '../../../utils/elementStyle.js'
import { metricStyleDefaults } from '../../../utils/metricStyle.js'
import { widgetBackgroundDefaults } from '../../../utils/widgetBackground.js'
import { chartDefaults } from '../../../utils/chartOptions.js'
// 自定义组件的编辑器元数据。defaultProps 仅保存可 JSON 序列化的数据。
// stableKey 对应本目录 Vue 文件名，画布通过组件注册表渲染。
export const customComponents = [
  {
    type: 'live-clock', label: '实时时钟', stableKey: 'LiveClock',
    description: '左图标、右侧本地当前时间，yyyy-mm-dd hh:mm:ss，每秒更新，无需配置时间值', previewText: '◷ 实时时间',
    w: 16, h: 5, defaultSize: { width: 300, height: 32 }, semanticRole: 'clock',
    defaultProps: { title: '实时时钟', ...clockDefaults },
  },
  {
    type: 'metric-card', label: '指标卡', stableKey: 'MetricCard',
    description: '展示指标数值、单位和说明，支持编辑内容与样式', previewText: '12,860',
    w: 10, h: 9, defaultSize: { width: 200, height: 72 }, semanticRole: 'metric',
    defaultProps: { ...metricStyleDefaults, title: '累计访问量', value: 12860, unit: '次', note: '较上期增长 12.8%', metricLayout: 'classic', iconSource: '', iconSize: 40, contentGap: 12 },
  },
  {
    type: 'trend-chart', label: '趋势折线图', stableKey: 'DashboardChart',
    description: '按时间展示指标变化', previewText: '折线图',
    w: 16, h: 25, defaultSize: { width: 320, height: 200 }, semanticRole: 'chart',
    defaultProps: { ...chartDefaults, title: '访问趋势', chartType: 'line', seriesName: '访问量',
      labels: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'], values: [120, 182, 151, 234, 290, 330, 310] },
  },
  {
    type: 'bar-chart', label: '分类柱状图', stableKey: 'DashboardChart',
    description: '对比各类别的指标数值', previewText: '柱状图',
    w: 16, h: 25, defaultSize: { width: 320, height: 200 }, semanticRole: 'chart',
    defaultProps: { ...chartDefaults, title: '分类统计', chartType: 'bar', seriesName: '数量',
      labels: ['类别 A', '类别 B', '类别 C', '类别 D'], values: [320, 240, 180, 280] },
  },
  {
    type: 'ranking-list', label: '排行榜', stableKey: 'RankingList',
    description: '展示排名列表，支持编辑数据与样式', previewText: 'TOP 5',
    w: 12, h: 23.75, defaultSize: { width: 240, height: 190 }, semanticRole: 'ranking',
    defaultProps: { title: '区域排行', unit: '次', items: [
      { label: '区域 A', value: 986 }, { label: '区域 B', value: 852 },
      { label: '区域 C', value: 731 }, { label: '区域 D', value: 605 }, { label: '区域 E', value: 480 },
    ] },
  },
  {
    type: 'progress-gauge', label: '进度条', stableKey: 'ProgressGauge',
    description: '基础 Element Plus 进度条，支持线形、环形、仪表盘和独立样式', previewText: '完成 76%',
    w: 10, h: 5.25, defaultSize: { width: 200, height: 32 }, semanticRole: 'progress',
    defaultProps: { ...getElementStyleDefaults('progress-gauge'), ...progressDefaults, title: '目标完成率', value: 76, total: 100, unit: '项' },
  },
  {
    type: 'user-info', label: '用户信息', stableKey: 'UserInfo',
    description: '展示头像和用户名，支持缺图占位', previewText: '头像 姓名',
    w: 9, h: 5, defaultSize: { width: 180, height: 40 }, semanticRole: 'user-info',
    defaultProps: { title: '用户信息', username: '用户名', avatarSource: '', avatarSize: 32,
      avatarShape: 'circle', fontSize: 14, textColor: '#303133' },
  },
].map(definition => ({ ...definition, defaultProps: { ...widgetBackgroundDefaults, ...definition.defaultProps } }))
