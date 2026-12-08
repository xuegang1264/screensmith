<script setup>
import { ElDatePicker } from 'element-plus'
import ElementStyleFrame from './shared/ElementStyleFrame.vue'
import { elementStyleProps } from '../../../utils/elementStyle.js'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
const props = defineProps({ ...elementStyleProps, ...widgetBackgroundProps, title: { type: String, default: '日期筛选' }, modelValue: { type: String, default: '' }, clearable: { type: Boolean, default: true }, editable: { type: Boolean, default: true }, disabled: Boolean, size: { type: String, default: 'default' }, format: { type: String, default: 'YYYY-MM-DD' }, placeholder: { type: String, default: '请选择日期' } })
defineEmits(['update:modelValue'])
</script>
<template>
  <ElementStyleFrame kind="date-picker" :appearance="props" v-slot="{ popperClass }" :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="date-widget" data-canvas-interactive>
      <ElDatePicker :popper-class="popperClass" :model-value="modelValue || null" type="date" value-format="YYYY-MM-DD" :format="format" :placeholder="placeholder" :clearable="clearable" :editable="editable" :disabled="disabled" :size="size"
        style="width: 100%" @update:model-value="$emit('update:modelValue', $event ?? '')" />
    </div>
  </ElementStyleFrame>
</template>
<style scoped>.date-widget { display: flex; align-items: center; height: 100%; } :deep(.el-date-editor) { min-width: 0; }</style>
