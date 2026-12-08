<script setup>
import { computed, ref, watch } from 'vue'
import { ElColorPicker } from 'element-plus'
import { parseBackgroundGradient, gradientCss, validBackgroundGradient } from '../../utils/backgroundGradient.js'
const props = defineProps({ values: { type: Object, required: true }, identity: { type: String, default: '' }, idPrefix: { type: String, default: 'style' } })
const emit = defineEmits(['change', 'upload'])
const imageUrl = ref('')
const gradientError = ref('')
const gradient = computed(() => parseBackgroundGradient(props.values.backgroundGradient) || {
  type: 'linear', angle: 135, stops: [{ color: '#123456', position: 0 }, { color: '#22b8cf', position: 100 }],
})
const gradientMode = computed(() => parseBackgroundGradient(props.values.backgroundGradient)?.type || 'solid')
watch(() => props.identity, () => { gradientError.value = '' })
function applyGradient(value) {
  const css = gradientCss(value)
  if (!validBackgroundGradient(css)) { gradientError.value = '请检查颜色与色标位置，位置须按0–100%递增。'; return }
  gradientError.value = ''
  change('backgroundGradient', css)
}
function setGradientMode(type) {
  gradientError.value = ''
  if (type === 'solid') change('backgroundGradient', '')
  else applyGradient({ ...gradient.value, type })
}
function setAngle(event) {
  const value = event.target.value.trim()
  if (!value || !Number.isFinite(Number(value))) { event.target.value = gradient.value.angle; return }
  applyGradient({ ...gradient.value, angle: Math.max(-360, Math.min(360, Number(value))) })
}
function setStop(index, key, value) {
  if (key === 'color' && !value) return
  if (key === 'position') {
    if (!String(value).trim() || !Number.isFinite(Number(value))) { gradientError.value = '色标位置须为0–100的数字。'; return }
    value = Number(value)
  }
  const stops = gradient.value.stops.map((stop, i) => i === index ? { ...stop, [key]: value } : { ...stop })
  applyGradient({ ...gradient.value, stops })
}
function addStop() {
  const stops = gradient.value.stops.map(stop => ({ ...stop }))
  if (stops.length >= 8) return
  const last = stops.at(-1), before = stops.at(-2)
  stops.splice(stops.length - 1, 0, { color: last.color, position: (before.position + last.position) / 2 })
  applyGradient({ ...gradient.value, stops })
}
function removeStop(index) {
  if (gradient.value.stops.length <= 2) return
  applyGradient({ ...gradient.value, stops: gradient.value.stops.filter((_, i) => i !== index) })
}
watch(() => [props.identity, props.values.backgroundImage], () => {
  imageUrl.value = props.values.backgroundImage?.startsWith('data:') ? '' : props.values.backgroundImage || ''
}, { immediate: true })
function change(key, value) { emit('change', key, value) }
function applyImageUrl() { change('backgroundImage', imageUrl.value.trim()) }
function changeOpacity(event) {
  const raw = event.target.value.trim()
  if (!raw || !Number.isFinite(Number(raw))) { event.target.value = Math.round(props.values.backgroundOpacity * 100); return }
  change('backgroundOpacity', Math.max(0, Math.min(100, Number(raw))) / 100)
}
</script>
<template>
      <fieldset>
        <legend>背景</legend>
        <div class="field"><label :for="`${idPrefix}-background-type`">背景类型</label><select :id="`${idPrefix}-background-type`" :value="gradientMode" @change="setGradientMode($event.target.value)"><option value="solid">纯色</option><option value="linear">线性渐变</option><option value="radial">径向渐变</option></select></div>
        <div v-if="gradientMode !== 'solid'" class="gradient-settings">
          <div class="gradient-preview" :style="{ backgroundImage: values.backgroundGradient }" aria-label="渐变背景预览"></div>
          <div v-if="gradientMode === 'linear'" class="field"><label :for="`${idPrefix}-gradient-angle`">渐变角度（°）</label><input :id="`${idPrefix}-gradient-angle`" type="number" min="-360" max="360" :value="gradient.angle" @change="setAngle"></div>
          <div v-for="(stop, index) in gradient.stops" :key="index" class="gradient-stop">
            <label :for="`${idPrefix}-gradient-color-${index}`">颜色 {{ index + 1 }}</label>
            <ElColorPicker :id="`${idPrefix}-gradient-color-${index}`" :model-value="stop.color" show-alpha @change="setStop(index, 'color', $event)" />
            <label :for="`${idPrefix}-gradient-position-${index}`">位置%</label><input :id="`${idPrefix}-gradient-position-${index}`" type="number" min="0" max="100" :value="stop.position" @change="setStop(index, 'position', $event.target.value)">
            <button type="button" :disabled="gradient.stops.length <= 2" :aria-label="`删除渐变颜色${index + 1}`" @click="removeStop(index)">×</button>
          </div>
          <button type="button" :disabled="gradient.stops.length >= 8" @click="addStop">添加渐变颜色</button>
          <p class="hint">支持2–8个颜色，图片显示在渐变上层。切回纯色可移除渐变。</p>
          <p v-if="gradientError" class="gradient-error" role="alert">{{ gradientError }}</p>
        </div>
        <div class="field"><label :for="`${idPrefix}-fill`">{{ gradientMode === 'solid' ? '颜色' : '底色' }}</label><ElColorPicker :id="`${idPrefix}-fill`" :model-value="values.fill === 'transparent' ? null : values.fill" show-alpha @change="change('fill', $event || 'transparent')" /><button type="button" @click="change('fill', 'transparent')">透明</button></div>
        <div class="field"><label :for="`${idPrefix}-bg-opacity`">背景不透明度（%）</label><input :id="`${idPrefix}-bg-opacity`" type="number" min="0" max="100" :value="Math.round(values.backgroundOpacity * 100)" @change="changeOpacity($event)"></div>
        <label class="stacked" :for="`${idPrefix}-image-url`">图片地址<input :id="`${idPrefix}-image-url`" v-model="imageUrl" type="url" placeholder="https://…" @change="applyImageUrl" @keydown.enter.prevent="applyImageUrl"></label>
        <div class="image-actions"><button type="button" @click="applyImageUrl">应用地址</button><button type="button" :disabled="!values.backgroundImage" @click="change('backgroundImage', '')">移除图片</button></div>
        <label class="stacked" :for="`${idPrefix}-image-file`">选择本地图片<input :id="`${idPrefix}-image-file`" type="file" accept="image/png,image/jpeg,image/webp,image/gif" @change="emit('upload', $event)"></label>
        <p class="hint">本地图片最多 2MB，随页面保存在当前浏览器。</p>
        <img v-if="values.backgroundImage" class="image-preview" :src="values.backgroundImage" alt="当前背景图片">
        <div class="field"><label :for="`${idPrefix}-image-size`">图片尺寸</label><select :id="`${idPrefix}-image-size`" :value="values.backgroundSize" @change="change('backgroundSize', $event.target.value)"><option value="cover">填满（裁剪）</option><option value="contain">完整显示</option><option value="auto">原始尺寸</option><option value="fill">拉伸填满（100% × 100%）</option></select></div>
        <div class="field"><label :for="`${idPrefix}-image-position`">图片位置</label><select :id="`${idPrefix}-image-position`" :value="values.backgroundPosition" @change="change('backgroundPosition', $event.target.value)"><option value="center">居中</option><option value="top">顶部</option><option value="bottom">底部</option><option value="left">左侧</option><option value="right">右侧</option></select></div>
        <div class="field"><label :for="`${idPrefix}-image-repeat`">图片平铺</label><select :id="`${idPrefix}-image-repeat`" :value="values.backgroundRepeat" @change="change('backgroundRepeat', $event.target.value)"><option value="no-repeat">不平铺</option><option value="repeat">平铺</option><option value="repeat-x">横向平铺</option><option value="repeat-y">纵向平铺</option></select></div>
      </fieldset>
</template>
<style scoped>
fieldset { margin: 18px 0 0; padding: 0; border: none; min-width: 0; }
legend { margin-bottom: 12px; font-weight: 600; }
.field { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
.gradient-settings { margin-bottom: 14px; }
.gradient-preview { height: 48px; border: 1px solid var(--border); border-radius: 4px; margin-bottom: 12px; }
.gradient-stop { display: flex; align-items: center; gap: 5px; margin: 8px 0; font-size: 12px; }
.gradient-stop input { width: 56px; }
.gradient-error { font-size: 12px; color: #dc2626; }
.field label { margin-right: auto; }
input, select, button { font: inherit; color: var(--text); border: 1px solid var(--border); background: var(--surface); border-radius: 4px; box-sizing: border-box; }
input, select { padding: 5px 6px; min-width: 0; }
input[type=number] { width: 72px; }
select { max-width: 190px; }
button { padding: 5px 8px; cursor: pointer; }
button:hover { border-color: var(--accent); }
button:disabled { opacity: .4; cursor: default; }
.stacked { display: flex; flex-direction: column; gap: 8px; margin: 12px 0; }
.stacked input { width: 100%; }
.image-actions { display: flex; gap: 8px; }
.hint { margin: 8px 0; font-size: 11px; line-height: 1.5; color: var(--text-muted); }
.image-preview { display: block; width: 100%; height: 80px; object-fit: contain; margin: 12px 0; border: 1px dashed #9ca3af; border-radius: 4px; }
</style>
