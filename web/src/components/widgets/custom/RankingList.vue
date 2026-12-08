<script setup>
import { computed } from 'vue'
import ProgressGauge from './ProgressGauge.vue'
import WidgetFrame from './shared/WidgetFrame.vue'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
const props = defineProps({
  ...widgetBackgroundProps,
  title: { type: String, default: '排行榜' },
  unit: { type: String, default: '' },
  items: { type: Array, default: () => [] },
})
const ranked = computed(() => props.items.filter((item) => item && typeof item.label === 'string' && Number.isFinite(item.value))
  .slice().sort((a, b) => b.value - a.value))
const maximum = computed(() => Math.max(1, ...ranked.value.map((item) => item.value)))
</script>

<template>
  <WidgetFrame :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <ol v-if="ranked.length" class="ranking">
      <li v-for="(item, index) in ranked" :key="index">
        <span class="rank">{{ String(index + 1).padStart(2, '0') }}</span>
        <div class="entry"><div class="entry-caption"><span>{{ item.label }}</span><strong>{{ item.value.toLocaleString('zh-CN') }} {{ unit }}</strong></div>
          <div class="track"><ProgressGauge :title="`${item.label}进度`" :value="Math.max(0, item.value)" :total="maximum" :compact="true" :show-text="false" :show-detail="false" :stroke-width="4" /></div>
        </div>
      </li>
    </ol>
    <p v-else class="empty">暂无排名数据</p>
  </WidgetFrame>
</template>

<style scoped>
.ranking { display: flex; flex-direction: column; gap: 14px; margin: 0; padding: 0; list-style: none; height: 100%; overflow: auto; }
li { display: flex; align-items: center; gap: 10px; }
.rank { flex-shrink: 0; font-size: 13px; font-weight: 600; color: var(--accent); }
.entry { flex: 1; min-width: 0; }
.entry-caption { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 4px; font-size: 12px; line-height: 1.5; }
.entry-caption span { overflow-wrap: anywhere; }
strong { font-weight: 500; }
.track { margin-top: 5px; height: 6px; }
.empty { color: var(--text-muted); font-size: 12px; }
</style>
