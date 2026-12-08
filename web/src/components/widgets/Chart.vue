<script setup>
import { ref, onMounted, onUnmounted, watch } from 'vue'
import * as echarts from 'echarts'
import { warmEditorialTheme } from '../../utils/echartsTheme'

const props = defineProps({
  option: {
    type: Object,
    required: true,
  },
})

const chartRef = ref(null)
let chart = null
let ro = null
const configError = ref('')
let lastGoodOption = null
function applyOption() {
  try {
    chart.setOption(props.option, true)
    lastGoodOption = props.option
    configError.value = ''
  } catch (error) {
    configError.value = `图表配置无法渲染：${error.message}`
    // 配置错误不影响其他组件，保留最后一次能显示的图表。
    try {
      chart.clear()
      if (lastGoodOption) chart.setOption(lastGoodOption, true)
    } catch { /* 显示错误提示，等待用户修正配置。 */ }
  }
}

function init() {
  if (!chartRef.value) return
  echarts.registerTheme('warm-editorial', warmEditorialTheme)
  chart = echarts.init(chartRef.value, 'warm-editorial')
  applyOption()
}

function update() {
  if (chart) {
    applyOption()
  }
}

function resize() {
  chart && chart.resize()
}

onMounted(() => {
  ro = new ResizeObserver(() => {
    const el = chartRef.value
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return
    if (!chart) {
      init()
    } else {
      resize()
    }
  })
  ro.observe(chartRef.value)
})

onUnmounted(() => {
  ro && ro.disconnect()
  chart && chart.dispose()
  chart = null
})

watch(() => props.option, update, { deep: true })
</script>

<template>
  <div class="chart-host">
    <div ref="chartRef" class="echarts-container" style="width: 100%; height: 100%; min-width: 0; min-height: 0;" />
    <p v-if="configError" class="chart-error" role="alert">{{ configError }}</p>
  </div>
</template>

<style scoped>
.chart-host { position: relative; width: 100%; height: 100%; min-width: 0; min-height: 0; }
.chart-error { position: absolute; bottom: 0; left: 0; right: 0; margin: 0; padding: 6px; max-height: 50%; overflow: auto; background: var(--surface); color: var(--el-color-danger); font-size: 11px; }
</style>
