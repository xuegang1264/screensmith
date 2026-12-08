<script setup>
import { ElSelect, ElOption } from 'element-plus'
import ElementStyleFrame from './shared/ElementStyleFrame.vue'
import { elementStyleProps } from '../../../utils/elementStyle.js'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
const props = defineProps({ ...elementStyleProps, ...widgetBackgroundProps, title: { type: String, default: '下拉选择' }, modelValue: { type: String, default: '' },
  clearable: { type: Boolean, default: true }, filterable: { type: Boolean, default: true }, disabled: Boolean, size: { type: String, default: 'default' },
  placeholder: { type: String, default: '请选择' }, options: { type: Array, default: () => [] } })
defineEmits(['update:modelValue'])
</script>
<template>
  <ElementStyleFrame kind="select" :appearance="props" v-slot="{ popperClass }" :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="select-widget" data-canvas-interactive>
      <ElSelect :popper-class="popperClass" :model-value="modelValue" :placeholder="placeholder" :clearable="clearable" :filterable="filterable" :disabled="disabled" :size="size" style="width: 100%" @update:model-value="$emit('update:modelValue', $event ?? '')">
        <ElOption v-for="option in options" :key="option.value" :label="option.label" :value="option.value" :disabled="option.disabled" />
      </ElSelect>
    </div>
  </ElementStyleFrame>
</template>
<style scoped>.select-widget { display: flex; align-items: center; height: 100%; }</style>
