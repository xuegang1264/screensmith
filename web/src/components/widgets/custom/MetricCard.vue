<script setup>
import { computed, ref, watch } from 'vue'
import WidgetFrame from './shared/WidgetFrame.vue'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
import { metricStyleProps, metricTextStyle } from '../../../utils/metricStyle.js'
import { validImageSource } from '../../../utils/basicAppearance.js'
const props = defineProps({
  ...widgetBackgroundProps,
  ...metricStyleProps,
  title: { type: String, default: '指标卡' },
  value: { type: [Number, String], default: 0 },
  unit: { type: String, default: '' },
  note: { type: String, default: '' },
  metricLayout: { type: String, default: 'classic' },
  iconSource: { type: String, default: '' },
  iconSize: { type: Number, default: 40 },
  contentGap: { type: Number, default: 12 },
})
const textStyles = computed(() => Object.fromEntries(['value', 'unit', 'title', 'note'].map(key => [key, metricTextStyle(props, key)])))
const contentStyle = computed(() => ({ textAlign: props.metricTextAlign || undefined, gap: props.nameGap === '' ? undefined : `${props.nameGap}px` }))
const valueLineStyle = computed(() => ({ gap: props.valueUnitGap === '' ? undefined : `${props.valueUnitGap}px`, justifyContent: ({ left: 'flex-start', center: 'center', right: 'flex-end' })[props.metricTextAlign] }))
const iconStyle = computed(() => ({ width: `${props.iconSize}px`, height: `${props.iconSize}px`, opacity: props.iconOpacity === '' ? undefined : props.iconOpacity, transform: props.iconRotation === '' ? undefined : `rotate(${props.iconRotation}deg)` }))
const layouts = ['classic', 'stacked', 'icon-left', 'icon-right', 'icon-top']
const layout = computed(() => layouts.includes(props.metricLayout) ? props.metricLayout : 'classic')
const withIcon = computed(() => layout.value.startsWith('icon-'))
const failed = ref(false)
watch(() => props.iconSource, () => { failed.value = false })
const hasImage = computed(() => props.iconSource && validImageSource(props.iconSource) && !failed.value)
const displayValue = computed(() => typeof props.value === 'number' && Number.isFinite(props.value)
  ? props.value.toLocaleString('zh-CN') : props.value)
</script>

<template>
  <WidgetFrame :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="metric" :class="`metric-${layout}`" :style="{ gap: `${contentGap}px` }">
      <span v-if="withIcon" class="metric-icon" :style="iconStyle">
        <img v-if="hasImage" :src="iconSource" :alt="`${title}图标`" :style="{ objectFit: iconFit }" draggable="false" @error="failed = true">
        <svg v-else viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" aria-label="默认指标图标" role="img" :style="{ color: iconColor || undefined }">
          <path d="M5 5v22h23M10 22v-7h4v7m4 0V9h4v13m4 0V4h3v18" />
        </svg>
      </span>
      <div class="metric-body" :style="contentStyle">
        <div class="value-line" :style="valueLineStyle"><strong :style="textStyles.value">{{ displayValue }}</strong><span class="metric-unit" :style="textStyles.unit">{{ unit }}</span></div>
        <p v-if="layout !== 'classic'" class="metric-title" :style="textStyles.title">{{ title }}</p>
        <p v-else-if="note" class="metric-note" :style="textStyles.note">{{ note }}</p>
      </div>
    </div>
  </WidgetFrame>
</template>

<style scoped>
.metric { display: flex; align-items: center; width: 100%; height: 100%; min-width: 0; overflow: auto; }
.metric-body { display: flex; flex: 1; flex-direction: column; justify-content: center; gap: 6px; min-width: 0; }
.value-line { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
strong { font-size: clamp(20px, 2.4vw, 40px); font-weight: 600; line-height: 1.15; color: var(--accent); overflow-wrap: anywhere; }
.metric-unit, p { font-size: 12px; color: var(--text-muted); }
p { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
.metric-icon { display: grid; place-items: center; flex-shrink: 0; color: var(--accent); }
.metric-icon img, .metric-icon svg { display: block; width: 100%; height: 100%; object-fit: contain; }
.metric-icon-right { flex-direction: row-reverse; }
.metric-stacked, .metric-icon-top { flex-direction: column; justify-content: flex-start; text-align: center; }
.metric-classic .metric-body { gap: 8px; }
.metric-stacked .metric-body { margin-block: auto; }
.metric-icon-top .metric-icon { margin-top: auto; }
.metric-icon-top .metric-body { margin-bottom: auto; }
.metric-stacked .metric-body, .metric-icon-top .metric-body { flex: 0 0 auto; width: 100%; }
.metric-stacked .value-line, .metric-icon-top .value-line { justify-content: center; }
</style>
