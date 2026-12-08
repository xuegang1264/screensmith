<script setup>
import { ElTabs, ElTabPane } from 'element-plus'
import ElementStyleFrame from './shared/ElementStyleFrame.vue'
import { elementStyleProps } from '../../../utils/elementStyle.js'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
const props = defineProps({ ...elementStyleProps, ...widgetBackgroundProps, title: { type: String, default: '信息分区' }, modelValue: { type: String, default: '' }, type: { type: String, default: '' }, tabPosition: { type: String, default: 'top' }, stretch: Boolean, panes: { type: Array, default: () => [] } })
defineEmits(['update:modelValue'])
</script>
<template>
  <ElementStyleFrame kind="tabs" :appearance="props" v-slot="{ popperClass }" :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="tabs-widget" data-canvas-interactive>
      <ElTabs :type="type" :tab-position="tabPosition" :stretch="stretch" :model-value="modelValue" @update:model-value="$emit('update:modelValue', $event)">
        <ElTabPane v-for="pane in panes" :key="pane.name" :label="pane.label" :name="pane.name" :disabled="pane.disabled"><p>{{ pane.content }}</p></ElTabPane>
      </ElTabs>
    </div>
  </ElementStyleFrame>
</template>
<style scoped>.tabs-widget { height: 100%; overflow: auto; } p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.8; }</style>
