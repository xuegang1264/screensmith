<script setup>
import { computed, h, useId } from 'vue'
import WidgetFrame from './WidgetFrame.vue'
import { widgetBackgroundProps } from '../../../../utils/widgetBackground.js'
import { buildElementStyle } from '../../../../utils/elementStyle.js'

const props = defineProps({ ...widgetBackgroundProps, title: String, kind: String, appearance: { type: Object, default: () => ({}) } })
// 每个挂载实例独立标识，弹层 teleport 到 body 后仍只接收自己的规则。
const scope = `ep-style-${useId().replace(/[^a-zA-Z0-9_-]/g, '-')}`
const popperClass = `canvas-theme ${scope}-popper`
const stylesheet = computed(() => buildElementStyle(props.kind, props.appearance, scope))
const StyleSheet = () => stylesheet.value.trim() ? h('style', { textContent: stylesheet.value }) : null
</script>
<template>
  <WidgetFrame :class="scope" :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize"
    :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <StyleSheet />
    <slot :popper-class="popperClass" />
  </WidgetFrame>
</template>
