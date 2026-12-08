<script setup>
import { computed } from 'vue'
import { ElProgress } from 'element-plus'
import ElementStyleFrame from './shared/ElementStyleFrame.vue'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
import { elementStyleProps } from '../../../utils/elementStyle.js'
import { progressProps } from '../../../utils/progressOptions.js'
import { validColor } from '../../../utils/basicAppearance.js'
const props = defineProps({
  ...widgetBackgroundProps, ...elementStyleProps, ...progressProps,
  title: { type: String, default: '目标完成率' },
  value: { type: Number, default: 0 }, total: { type: Number, default: 100 }, unit: { type: String, default: '' },
})
const valid = computed(() => Number.isFinite(props.total) && props.total > 0 && Number.isFinite(props.value))
const percentage = computed(() => valid.value ? Math.round(Math.max(0, Math.min(100, props.value / props.total * 100))) : 0)
const track = computed(() => validColor(props.trackColor) ? props.trackColor : '#e2e8f0')
const color = computed(() => validColor(props.progressColor) ? props.progressColor : '#22b8cf')
</script>
<template>
  <ElementStyleFrame :class="{ 'progress-compact': compact }" kind="progress-gauge" :appearance="props" :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="progress" :class="{ 'progress-round': progressType !== 'line' }" :style="{ '--progress-track': track }">
      <ElProgress :aria-label="title" :percentage="percentage" :type="progressType" :stroke-width="strokeWidth" :color="color" :status="status"
        :show-text="showText" :text-inside="textInside" :width="progressWidth" :stroke-linecap="strokeLinecap"
        :striped="striped" :striped-flow="stripedFlow" :indeterminate="indeterminate" :duration="duration" />
      <p v-if="!valid">暂无有效目标</p>
      <p v-else-if="showDetail">{{ value }} / {{ total }} {{ unit }}</p>
    </div>
  </ElementStyleFrame>
</template>
<style scoped>
.progress { box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; gap: 8px; width: 100%; height: 100%; min-width: 0; overflow: auto; }
.progress-compact.custom-widget { padding: 0; }
.progress-compact .progress { overflow: hidden; }
.progress-round { align-items: center; }
.progress :deep(.el-progress--line) { width: 100%; }
.progress :deep(.el-progress-bar__outer) { background-color: var(--progress-track); }
.progress :deep(.el-progress-circle__track) { stroke: var(--progress-track); }
p { margin: 0; color: var(--text-muted); font-size: 12px; overflow-wrap: anywhere; }
</style>
