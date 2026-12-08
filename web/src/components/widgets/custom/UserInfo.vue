<script setup>
import { computed, ref, watch } from 'vue'
import WidgetFrame from './shared/WidgetFrame.vue'
import { widgetBackgroundProps } from '../../../utils/widgetBackground.js'
import { validImageSource } from '../../../utils/basicAppearance.js'
const props = defineProps({
  ...widgetBackgroundProps,
  title: { type: String, default: '用户信息' }, username: { type: String, default: '用户名' },
  avatarSource: { type: String, default: '' }, avatarSize: { type: Number, default: 32 },
  avatarShape: { type: String, default: 'circle' }, fontSize: { type: Number, default: 14 },
  textColor: { type: String, default: '#303133' },
})
const failed = ref(false)
watch(() => props.avatarSource, () => { failed.value = false })
const displayName = computed(() => props.username.trim() || '用户')
const initial = computed(() => [...displayName.value][0].toUpperCase())
const hasImage = computed(() => props.avatarSource && validImageSource(props.avatarSource) && !failed.value)
</script>
<template>
  <WidgetFrame :title="title" :background-color="backgroundColor" :background-image="backgroundImage" :background-gradient="backgroundGradient" :background-size="backgroundSize" :background-opacity="backgroundOpacity" :background-position="backgroundPosition" :background-repeat="backgroundRepeat">
    <div class="user-info" :style="{ fontSize: `${fontSize}px`, color: textColor }">
      <span class="avatar" :class="`avatar-${avatarShape}`" :style="{ width: `${avatarSize}px`, height: `${avatarSize}px` }">
        <img v-if="hasImage" :src="avatarSource" :alt="`${displayName}的头像`" draggable="false" @error="failed = true">
        <span v-else class="avatar-initial" role="img" :aria-label="`${displayName}的默认头像`">{{ initial }}</span>
      </span>
      <span class="username" :title="displayName">{{ displayName }}</span>
    </div>
  </WidgetFrame>
</template>
<style scoped>
.user-info { display: flex; align-items: center; gap: 5px; width: 100%; height: 100%; min-width: 0; overflow: hidden; }
.avatar { display: grid; place-items: center; flex-shrink: 0; overflow: hidden; background: #ecf5ff; color: #409eff; }
.avatar-circle { border-radius: 50%; }
.avatar-rounded { border-radius: 6px; }
.avatar img { width: 100%; height: 100%; object-fit: cover; }
.avatar-initial { font-size: 16px; line-height: 1; }
.username { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.4; }
</style>
