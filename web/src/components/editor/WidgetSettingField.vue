<script setup>
defineProps({ field: { type: Object, required: true }, value: { default: undefined }, id: { type: String, required: true } })
const emit = defineEmits(['change', 'upload'])
function change(field, event) {
  const value = field.type === 'checkbox' ? event.target.checked : ['number', 'style-number'].includes(field.type)
    ? (event.target.value.trim() === '' ? (field.type === 'style-number' ? '' : NaN) : Number(event.target.value)) : event.target.value
  emit('change', value, event)
}
</script>
<template>
  <label class="setting-field" :for="id">
    <span>{{ field.label }}</span>
    <input v-if="field.type === 'checkbox'" :id="id" type="checkbox" :checked="!!value" @change="change(field, $event)">
    <select v-else-if="field.type === 'select'" :id="id" :value="value" @change="change(field, $event)">
      <option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
    <textarea v-else-if="field.type === 'textarea'" :id="id" :value="value" rows="3" @change="change(field, $event)" />
    <template v-else-if="field.style && field.type === 'color'">
      <input type="color" :aria-label="`${field.label}取色`" :value="/^#[0-9a-f]{6}$/i.test(value || '') ? value : '#ffffff'" @change="change(field, $event)">
      <input :id="id" type="text" :value="value" placeholder="留空恢复默认；支持 #颜色、rgba()" @change="change(field, $event)">
    </template>
    <input v-else :id="id" :type="['number', 'optional-number', 'style-number'].includes(field.type) ? 'number' : field.type === 'color' ? 'color' : 'text'" :min="field.min" :max="field.max" :step="['number', 'optional-number', 'style-number'].includes(field.type) ? 'any' : undefined"
      :value="field.type === 'color' && field.clearable && (!value || value === 'transparent') ? '#ffffff' : field.type === 'image' && value?.startsWith('data:') ? '' : value" :placeholder="field.type === 'image' ? 'https://… 或选择本地图片' : ''" @change="change(field, $event)">
  </label>
  <button v-if="field.type === 'color' && field.clearable" type="button" :disabled="value === (field.clearValue ?? 'transparent')" @click="emit('change', field.clearValue ?? 'transparent')">{{ field.clearLabel || '恢复透明背景' }}</button>
  <p v-if="field.description" class="field-description">{{ field.description }}</p>
  <template v-if="field.type === 'image'">
    <img v-if="value" class="preview" :src="value" :alt="`${field.label}预览`">
    <label class="upload" :for="`${id}-file`">选择本地图片<input :id="`${id}-file`" type="file" accept="image/png,image/jpeg,image/webp,image/gif" @change="emit('upload', $event)"></label>
    <button v-if="value" type="button" @click="emit('change', '')">移除图片</button>
  </template>
</template>
<style scoped>
.setting-field { display: flex; flex-direction: column; gap: 6px; margin: 10px 0; }
.setting-field:has(input[type=checkbox]) { flex-direction: row; justify-content: space-between; align-items: center; }
input, select, textarea, button { font: inherit; color: var(--text); border: 1px solid var(--border); background: var(--surface); border-radius: 4px; box-sizing: border-box; max-width: 100%; }
input:not([type=checkbox]), select, textarea { width: 100%; padding: 6px; min-width: 0; }
textarea { resize: vertical; }
.field-description { font-size: 11px; color: var(--text-muted); line-height: 1.6; overflow-wrap: anywhere; }
button { padding: 5px 8px; cursor: pointer; }
.preview { width: 100%; height: 88px; object-fit: contain; border: 1px dashed var(--border); }
.upload { display: flex; flex-direction: column; gap: 6px; margin: 10px 0; }
</style>
