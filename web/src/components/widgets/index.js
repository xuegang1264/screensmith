import Chart from './Chart.vue'
import ElTable from './element-plus/ElTable.vue'
import ElCard from './element-plus/ElCard.vue'
import ElForm from './element-plus/ElForm.vue'
import FilterBar from './element-plus/FilterBar.vue'
import KvLayout from './KeyValue.vue'
import LayoutNode from './layoutNode.vue'
import TextView from './TextView.vue'
import BasicElement from './BasicElement.vue'

// 自定义 Vue 文件以文件名注册；组件目录中的 stableKey 与文件名保持一致。
const customFiles = import.meta.glob('./custom/*.vue', { eager: true, import: 'default' })
const customWidgetMap = Object.fromEntries(Object.entries(customFiles).map(([path, component]) =>
  [path.split('/').at(-1).replace(/\.vue$/, ''), component]))

export const widgetMap = {
  ...customWidgetMap,
  BasicElement,
  Chart,
  ElTable,
  ElCard,
  ElForm,
  KvLayout,
  LayoutNode,
  TextView,
  FilterBar,
}
