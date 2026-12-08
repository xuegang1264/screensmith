<script setup>
import { ElTable, ElTableColumn } from 'element-plus'
import ElementStyleFrame from './shared/ElementStyleFrame.vue'
import { elementStyleProps } from '../../../utils/elementStyle.js'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
const props = defineProps({ ...elementStyleProps, ...widgetBackgroundProps, title: { type: String, default: '数据表格' }, stripe: Boolean, border: Boolean, showHeader: { type: Boolean, default: true }, sortable: { type: Boolean, default: true }, size: { type: String, default: 'small' }, rows: { type: Array, default: () => [] }, columns: { type: Array, default: () => [] } })
</script>
<template>
  <ElementStyleFrame kind="data-table" :appearance="props" v-slot="{ popperClass }" :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="table-widget" data-canvas-interactive>
      <ElTable :tooltip-options="{ popperClass }" :data="rows" height="100%" :size="size" :stripe="stripe" :border="border" :show-header="showHeader" style="width: 100%; --el-table-bg-color: transparent; --el-table-tr-bg-color: transparent; --el-table-header-bg-color: transparent;">
        <ElTableColumn v-for="column in columns" :key="column.prop" :prop="column.prop" :label="column.label" :min-width="column.minWidth || 90" :sortable="sortable" show-overflow-tooltip />
      </ElTable>
    </div>
  </ElementStyleFrame>
</template>
<style scoped>.table-widget { width: 100%; height: 100%; min-height: 0; }</style>
