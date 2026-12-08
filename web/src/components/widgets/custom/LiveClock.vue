<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import WidgetFrame from './shared/WidgetFrame.vue'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
import { validImageSource } from '../../../utils/basicAppearance.js'
import { clockProps, formatLocalDateTime, startLiveClock } from '../../../utils/liveClock.js'

const props = defineProps({ ...widgetBackgroundProps, ...clockProps, title: { type: String, default: '实时时钟' } })
const timestamp = ref(Date.now())
const formatted = computed(() => formatLocalDateTime(timestamp.value))
const failed = ref(false)
const hasIcon = computed(() => props.iconSource && validImageSource(props.iconSource) && !failed.value)
watch(() => props.iconSource, () => { failed.value = false })
let clock, visibilityTarget
const refresh = () => { if (!visibilityTarget?.hidden) clock?.refresh() }
onMounted(() => {
  clock = startLiveClock(value => { timestamp.value = value })
  visibilityTarget = globalThis.document
  visibilityTarget?.addEventListener('visibilitychange', refresh)
})
onUnmounted(() => {
  clock?.stop()
  visibilityTarget?.removeEventListener('visibilitychange', refresh)
})
</script>
<template>
  <WidgetFrame :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="live-clock" :style="{ gap: `${contentGap}px`, color: textColor, fontSize: `${fontSize}px`, fontWeight: clockFontWeight, letterSpacing: `${clockLetterSpacing}px` }">
      <span class="clock-icon" :style="{ width: `${iconSize}px`, height: `${iconSize}px`, color: iconColor }" aria-hidden="true">
        <img v-if="hasIcon" :src="iconSource" alt="" draggable="false" @error="failed = true">
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      </span>
      <time :datetime="new Date(timestamp).toISOString()">{{ formatted }}</time>
    </div>
  </WidgetFrame>
</template>
<style scoped>
.live-clock { display: flex; align-items: center; width: 100%; height: 100%; min-width: 0; overflow: auto; }
.clock-icon { flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
.clock-icon img, .clock-icon svg { width: 100%; height: 100%; object-fit: contain; }
time { flex-shrink: 0; white-space: nowrap; line-height: 1.2; font-variant-numeric: tabular-nums; }
</style>
