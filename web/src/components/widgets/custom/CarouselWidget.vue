<script setup>
import { ref, watch } from 'vue'
import { ElCarousel, ElCarouselItem, ElImage } from 'element-plus'
import ElementStyleFrame from './shared/ElementStyleFrame.vue'
import { elementStyleProps } from '../../../utils/elementStyle.js'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
const props = defineProps({ ...elementStyleProps, ...widgetBackgroundProps, title: { type: String, default: '内容轮播' },
  slides: { type: Array, default: () => [] }, modelValue: { type: Number, default: 0 },
  autoplay: { type: Boolean, default: false }, interval: { type: Number, default: 4000 }, loop: { type: Boolean, default: true }, pauseOnHover: { type: Boolean, default: true }, arrow: { type: String, default: 'always' }, indicatorPosition: { type: String, default: '' }, imageFit: { type: String, default: 'cover' } })
defineEmits(['update:modelValue'])
const carousel = ref(null)
watch(() => props.modelValue, value => carousel.value?.setActiveItem(value))
</script>
<template>
  <ElementStyleFrame kind="carousel" :appearance="props" v-slot="{ popperClass }" :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="carousel-widget" data-canvas-interactive>
      <ElCarousel v-if="slides.length" ref="carousel" :height="indicatorPosition === 'outside' ? 'calc(100% - 30px)' : '100%'" :initial-index="modelValue" :autoplay="autoplay" :interval="interval"
        :loop="loop" :pause-on-hover="pauseOnHover" :arrow="arrow" :indicator-position="indicatorPosition" @change="$emit('update:modelValue', $event)">
        <ElCarouselItem v-for="(slide, index) in slides" :key="index">
          <ElImage v-if="slide.image" :src="slide.image" :fit="imageFit" class="slide-image" :draggable="false"><template #error><span>图片加载失败</span></template></ElImage>
          <div v-else class="slide-copy"><strong>{{ slide.title }}</strong><p>{{ slide.description }}</p></div>
        </ElCarouselItem>
      </ElCarousel>
      <p v-else>暂无轮播内容</p>
    </div>
  </ElementStyleFrame>
</template>
<style scoped>
.carousel-widget, .slide-image, :deep(.el-carousel) { width: 100%; height: 100%; }
.slide-copy { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; height: 100%; padding: 24px 36px; box-sizing: border-box; text-align: center; }
strong { color: var(--accent); font-size: 22px; }
p { margin: 0; font-size: 12px; color: var(--text-muted); overflow-wrap: anywhere; }
</style>
