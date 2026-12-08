<script setup>
import { computed, ref, watch } from 'vue'
import { buildChartOption, validChartJson } from '../../utils/chartOptions.js'
const props = defineProps({ modelValue: { type: Object, default: () => ({}) }, chartProps: { type: Object, required: true } })
const emit = defineEmits(['apply'])
const draft = ref('')
const error = ref('')
watch(() => props.modelValue, value => {
  draft.value = JSON.stringify(value, null, 2)
  error.value = ''
}, { immediate: true, deep: true })
const effective = computed(() => JSON.stringify(buildChartOption(props.chartProps), null, 2))
function parse() {
  try {
    if (draft.value.length > 200000) throw new Error('配置不能超过 200KB')
    const value = JSON.parse(draft.value)
    if (!validChartJson(value)) throw new Error('请输入有效的 Option 对象；series、坐标轴等必须为对象或对象数组，不支持函数')
    error.value = ''
    return value
  } catch (cause) { error.value = `JSON 配置无效：${cause.message}`; return null }
}
function apply() { const value = parse(); if (value) emit('apply', value) }
function format() { const value = parse(); if (value) draft.value = JSON.stringify(value, null, 2) }
function reset() { draft.value = '{}'; error.value = ''; emit('apply', {}) }
</script>
<template>
  <details class="chart-json">
    <summary>高级 Option JSON</summary>
    <p class="hint">JSON 覆盖同名常用设置；对象逐层合并，数组整体替换。只填写要覆盖的项，使用 {} 恢复常用设置。不支持函数。</p>
    <label for="chart-option-json">高级配置</label>
    <textarea id="chart-option-json" :value="draft" spellcheck="false" rows="14" :aria-invalid="!!error" aria-describedby="chart-json-message"
      @input="draft = $event.target.value; error = ''" />
    <p id="chart-json-message" :role="error ? 'alert' : 'status'" :class="{ error }">{{ error || '编辑后点击“应用 JSON”生效，未应用的内容不会保存。' }}</p>
    <div class="actions"><button type="button" @click="apply">应用 JSON</button><button type="button" @click="format">格式化</button><button type="button" @click="reset">清除高级配置</button></div>
    <details class="effective"><summary>查看最终 Option</summary><textarea :value="effective" aria-label="最终 ECharts Option" readonly rows="14" /></details>
  </details>
</template>
<style scoped>
.chart-json { margin-top: 18px; border-top: 1px solid var(--border); padding-top: 12px; }
summary { cursor: pointer; font-weight: 600; }
label { display: block; margin-bottom: 6px; }
textarea { width: 100%; box-sizing: border-box; resize: vertical; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--text); padding: 8px; font: 12px/1.6 ui-monospace, monospace; tab-size: 2; }
p { font-size: 11px; line-height: 1.6; color: var(--text-muted); }
p.error { color: var(--el-color-danger); }
.actions { display: flex; flex-wrap: wrap; gap: 6px; }
button { font: inherit; padding: 6px; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
.effective { margin-top: 12px; }
</style>
