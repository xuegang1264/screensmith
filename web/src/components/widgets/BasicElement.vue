<script setup>
import { computed, useId, ref, watch } from 'vue'
import { backgroundCss, getBasicAppearance, validImageSource } from '../../utils/basicAppearance.js'
const props = defineProps({
  pressed: { type: Boolean, default: undefined },
  imagePlaceholder: { type: String, default: '' },
  imageSource: { type: String, default: '' }, imageFit: { type: String, default: 'contain' }, imageAlt: { type: String, default: '' },
  fontFamily: { type: String, default: 'system-ui' }, fontStyle: { type: String, default: 'normal' },
  lineHeight: { type: Number, default: 1.4 }, padding: { type: Number, default: undefined },
  kind: { type: String, required: true }, text: { type: String, default: '' },
  fill: { type: String, default: 'transparent' }, stroke: { type: String, default: '#9ca3af' },
  borderWidth: { type: Number, default: 1 }, borderStyle: { type: String, default: undefined },
  borderRadius: { type: Number, default: undefined }, opacity: { type: Number, default: 1 },
  backgroundGradient: { type: String, default: '' },
  backgroundOpacity: { type: Number, default: 1 }, backgroundImage: { type: String, default: '' },
  backgroundSize: { type: String, default: 'cover' }, backgroundPosition: { type: String, default: 'center' },
  backgroundRepeat: { type: String, default: 'no-repeat' }, color: { type: String, default: 'inherit' },
  fontSize: { type: Number, default: 24 }, fontWeight: { type: String, default: '400' },
  textAlign: { type: String, default: undefined }, letterSpacing: { type: Number, default: 0 },
})
const values = computed(() => getBasicAppearance(props.kind,
  Object.fromEntries(Object.entries(props).filter(([, value]) => value !== undefined))))
const background = computed(() => backgroundCss(values.value))
const surface = computed(() => ({ borderColor: props.stroke, borderWidth: `${props.borderWidth}px`,
  borderStyle: values.value.borderStyle, borderRadius: `${values.value.borderRadius}px`,
  color: props.color === 'inherit' ? 'var(--text-h)' : props.color,
  letterSpacing: props.kind === 'text' ? `${props.letterSpacing}px` : undefined,
  fontFamily: props.fontFamily, fontStyle: props.fontStyle, lineHeight: props.lineHeight, padding: props.padding === undefined ? undefined : `${props.padding}px`,
  fontSize: `${props.fontSize}px`, fontWeight: props.fontWeight, textAlign: values.value.textAlign }))
const imageFailed = ref(false)
watch(() => props.imageSource, () => { imageFailed.value = false })
const clipId = `circle-${useId()}`
const dash = computed(() => values.value.borderStyle === 'dashed' ? '5 4' : values.value.borderStyle === 'dotted' ? '1 3' : undefined)
</script>

<template>
  <div class="basic-element" :class="`element-${kind}`" :style="{ opacity }">
    <svg v-if="kind === 'circle'" viewBox="0 0 100 100" aria-label="圆形" class="circle">
      <defs><clipPath :id="clipId"><circle cx="50" cy="50" r="49" /></clipPath></defs>
      <foreignObject x="0" y="0" width="100" height="100" :clip-path="`url(#${clipId})`">
        <div xmlns="http://www.w3.org/1999/xhtml" class="circle-fill" :style="background" />
      </foreignObject>
      <circle cx="50" cy="50" r="49" fill="none" :stroke="stroke" :stroke-width="values.borderStyle === 'none' ? 0 : borderWidth"
        :stroke-dasharray="dash" vector-effect="non-scaling-stroke" />
    </svg>
    <template v-else-if="kind === 'line'">
      <span class="surface-background" :style="background" aria-hidden="true" />
      <div class="line" :style="{ borderTopColor: stroke, borderTopWidth: `${borderWidth}px`, borderTopStyle: values.borderStyle }" />
    </template>
    <component :is="kind === 'button' ? 'button' : kind === 'text' ? 'p' : 'div'" v-else
      :type="kind === 'button' ? 'button' : undefined" :aria-pressed="kind === 'button' ? pressed : undefined" class="surface" :class="kind" :style="surface">
      <span class="surface-background" :style="background" aria-hidden="true" />
      <template v-if="kind === 'image'">
        <img v-if="imageSource && validImageSource(imageSource) && !imageFailed" :src="imageSource" :alt="imageAlt" :style="{ objectFit: imageFit }" class="image-content" draggable="false" @error="imageFailed = true">
        <span v-else-if="imagePlaceholder" class="image-placeholder" role="img" :aria-label="imageAlt">{{ imagePlaceholder }}</span>
        <svg v-else class="image-content" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" :aria-label="imageAlt || '请选择图片'" role="img"><path d="M5 5v22h23M10 22v-7h4v7m4 0V9h4v13m4 0V4h3v18" /></svg>
      </template>
      <span v-else-if="kind !== 'rectangle'" class="content">{{ text }}</span>
    </component>
  </div>
</template>

<style scoped>
.basic-element { position: relative; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
.surface { position: relative; display: flex; align-items: center; margin: 0; width: 100%; height: 100%; box-sizing: border-box; background: transparent; overflow: hidden; line-height: 1.4; }
.surface-background { position: absolute; inset: 0; border-radius: inherit; pointer-events: none; }
.content { position: relative; display: block; width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; }
.region { padding: 8px; }
.text { padding: 4px; }
.button { padding: 4px 12px; font-family: inherit; cursor: inherit; }
.image-placeholder { position: relative; width: 100%; text-align: center; font-size: 18px; }
.image-content { position: relative; display: block; width: 100%; height: 100%; min-width: 0; }
.circle, .circle-fill { width: 100%; height: 100%; }
.line { position: relative; width: 100%; height: 0; }
</style>
