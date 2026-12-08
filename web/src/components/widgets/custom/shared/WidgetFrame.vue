<script setup>
import { validBackgroundGradient } from '../../../../utils/backgroundGradient.js'
import { computed } from 'vue'
import { widgetBackgroundProps } from '../../../../utils/widgetBackground.js'
import { backgroundCss, validImageSource } from '../../../../utils/basicAppearance.js'
const props = defineProps({ title: { type: String, default: '' }, ...widgetBackgroundProps })
const controlStyle = computed(() => {
  const configured = props.backgroundColor !== 'transparent' || (props.backgroundGradient && validBackgroundGradient(props.backgroundGradient)) || (props.backgroundImage && validImageSource(props.backgroundImage))
  return { '--el-fill-color-blank': configured ? 'transparent' : undefined, '--el-bg-color': configured ? 'transparent' : undefined }
})
const backgroundStyle = computed(() => backgroundCss({ ...props, fill: props.backgroundColor }))
</script>

<template>
  <section class="custom-widget" :aria-label="title" :style="controlStyle">
    <div class="widget-background" :style="backgroundStyle" aria-hidden="true"></div>
    <div class="widget-content"><slot /></div>
  </section>
</template>

<style scoped>
.custom-widget { position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; min-width: 0; min-height: 0; padding: 5px; box-sizing: border-box; border-radius: 0; background: transparent; color: var(--text); overflow: hidden; }
.widget-background { position: absolute; inset: 0; pointer-events: none; }
.widget-content { position: relative; flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
</style>
