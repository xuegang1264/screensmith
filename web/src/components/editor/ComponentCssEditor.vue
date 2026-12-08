<script setup>
import { ref, watch } from 'vue'
import { customCssDescription, parseComponentCss } from '../../utils/elementStyle.js'
const props = defineProps({ modelValue: { type: String, default: '' }, identity: String, parts: { type: Array, default: () => [] } })
const emit = defineEmits(['apply'])
const draft = ref('')
const error = ref('')
watch(() => [props.identity, props.modelValue], () => { draft.value = props.modelValue; error.value = '' }, { immediate: true })
function apply() {
  if (parseComponentCss(draft.value) === null) {
    error.value = 'CSS 无效或超出支持范围，尚未应用。请检查选择器、括号、属性和值。'
    return
  }
  error.value = ''
  emit('apply', draft.value)
}
function reset() { draft.value = ''; error.value = ''; emit('apply', '') }
</script>
<template>
  <details class="component-css">
    <summary>高级 CSS（仅当前组件）</summary>
    <p>{{ customCssDescription }}</p>
    <ul v-if="parts.length" class="parts" aria-label="当前组件可编辑部位">
      <li v-for="part in parts" :key="part.key">{{ part.label }}：<code>{{ part.selector }}</code></li>
    </ul>
    <label for="component-custom-css">样式代码</label>
    <textarea id="component-custom-css" :value="draft" rows="10" spellcheck="false" :aria-invalid="!!error" aria-describedby="component-css-status"
      placeholder=".el-table th { background-color: #123456; }" @input="draft = $event.target.value; error = ''" />
    <p id="component-css-status" :role="error ? 'alert' : 'status'" :class="{ error }">{{ error || '点击“应用 CSS”后保存。高级 CSS 优先于上方样式配置；清除后恢复常用设置。' }}</p>
    <div class="actions"><button type="button" @click="apply">应用 CSS</button><button type="button" @click="reset">清除高级 CSS</button></div>
  </details>
</template>
<style scoped>
.component-css { margin: 12px 0; }
.parts { padding-left: 18px; font-size: 11px; line-height: 1.8; overflow-wrap: anywhere; }
summary { cursor: pointer; font-weight: 600; }
p { font-size: 11px; line-height: 1.6; color: var(--text-muted); overflow-wrap: anywhere; }
p.error { color: var(--el-color-danger); }
label { display: block; margin-bottom: 6px; }
textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: 8px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--text); font: 12px/1.6 ui-monospace, monospace; }
.actions { display: flex; flex-wrap: wrap; gap: 6px; }
button { font: inherit; padding: 6px; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
</style>
