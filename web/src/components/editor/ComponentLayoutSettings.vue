<script setup>
import { useGridStore } from '../../stores/gridStore.js'
const props = defineProps({ module: { type: Object, required: true } })
const grid = useGridStore()
const fields = [
  { key: 'x', label: 'X', min: 0, max: 60 }, { key: 'y', label: 'Y', min: 0, max: 100 },
  { key: 'w', label: '宽度', min: .1, max: 60 }, { key: 'h', label: '高度', min: .1, max: 100 },
  { key: 'rotation', label: '旋转（度）' },
]
function locked(key) {
  return props.module.semanticRole === 'page-background' || props.module.layout.draggable === false ||
    (['w', 'h'].includes(key) && props.module.layout.resizable === false)
}
function change(field, event) {
  const value = event.target.value.trim() ? Number(event.target.value) : NaN
  if (!locked(field.key) && Number.isFinite(value)) grid.updateLayout([{ i: props.module.instanceId, [field.key]: value }])
  // store 会裁剪越界尺寸和位置，输入框始终展示最终接受的值。
  event.target.value = props.module.layout[field.key] ?? 0
}
</script>
<template>
  <section class="layout-settings" aria-label="布局设置">
    <h2>布局</h2>
    <p>位置和尺寸使用画布逻辑单位（宽 60 × 高 100），越界值会自动调整。</p>
    <div class="layout-fields">
      <label v-for="field in fields" :key="field.key" :for="`component-layout-${field.key}`">{{ field.label }}
        <input :id="`component-layout-${field.key}`" type="number" step="any" :min="field.min" :max="field.max"
          :value="module.layout[field.key] ?? 0" :disabled="locked(field.key)" @change="change(field, $event)">
      </label>
    </div>
  </section>
</template>
<style scoped>
h2 { margin: 16px 0 10px; font-size: 13px; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
p { font-size: 11px; color: var(--text-muted); line-height: 1.6; }
.layout-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
label { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
input { width: 100%; min-width: 0; padding: 6px; box-sizing: border-box; font: inherit; color: var(--text); border: 1px solid var(--border); border-radius: 4px; background: var(--surface); }
input:disabled { opacity: .5; }
</style>
