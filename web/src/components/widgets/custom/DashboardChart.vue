<script setup>
import { computed } from 'vue'
import { chartPropDefinitions, buildChartOption } from '../../../utils/chartOptions.js'
import Chart from '../Chart.vue'
import WidgetFrame from './shared/WidgetFrame.vue'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
const props = defineProps({
  ...widgetBackgroundProps,
  ...chartPropDefinitions,
  title: { type: String, default: '统计图表' },
  chartType: { type: String, default: 'line' },
  seriesName: { type: String, default: '数值' },
  labels: { type: Array, default: () => [] },
  values: { type: Array, default: () => [] },
})
const option = computed(() => buildChartOption(props))
</script>

<template>
  <WidgetFrame :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat"><Chart :option="option" /></WidgetFrame>
</template>
