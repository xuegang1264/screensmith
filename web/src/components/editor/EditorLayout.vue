<script setup>
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useGridStore } from '../../stores/gridStore.js'
import SaveTemplateButton from './SaveTemplateButton.vue'
import EditorHeader from './EditorHeader.vue'
import EditorSidebar from './EditorSidebar.vue'
import StyleInspector from './StyleInspector.vue'
import AiChatDialog from './AiChatDialog.vue'
import { floatingPanel as vFloatingPanel } from '../../utils/floatingPanel.js'

const activeSection = ref('')
const inspectorVisible = ref(false)
const headerRef = ref(null)
const sidebarRef = ref(null)
const aiVisible = ref(false)
const preview = ref(false)
const previewSize = ref(null)
const previewFit = ref('fill')
const fullscreen = ref(false)
const grid = useGridStore()
let previewDocument, ownsFullscreen = false
function enterPreview() {
  if (preview.value) return
  const size = grid.canvasSize
  previewSize.value = { width: size.width || 1200, height: size.height || 800 }
  preview.value = true
}
async function exitPreview() {
  preview.value = false
  if (ownsFullscreen && previewDocument?.fullscreenElement) {
    try { await previewDocument.exitFullscreen() } catch { /* 编辑状态已恢复。 */ }
  }
  ownsFullscreen = false
  fullscreen.value = false
}
function setPreview(value) { if (value) enterPreview(); else exitPreview() }
async function enterFullscreen() {
  enterPreview()
  const target = previewDocument?.documentElement
  if (!target?.requestFullscreen) {
    ElMessage.warning('当前浏览器不支持全屏，已使用窗口预览')
    return
  }
  try {
    await target.requestFullscreen()
    if (!preview.value) {
      if (previewDocument.fullscreenElement === target) await previewDocument.exitFullscreen()
      return
    }
    ownsFullscreen = previewDocument.fullscreenElement === target
    fullscreen.value = ownsFullscreen
  } catch { ElMessage.warning('未能进入全屏，已保留窗口预览') }
}
function fullscreenChanged() {
  if (previewDocument.fullscreenElement === previewDocument.documentElement && preview.value) {
    ownsFullscreen = true; fullscreen.value = true
  } else if (ownsFullscreen) {
    ownsFullscreen = false; fullscreen.value = false; preview.value = false
  }
}
function previewKeydown(event) {
  if (event.key !== 'Escape' || !preview.value || event.defaultPrevented || event.target?.closest?.('[role="dialog"]')) return
  event.preventDefault()
  exitPreview()
}
onMounted(() => {
  previewDocument = globalThis.document
  previewDocument?.addEventListener('fullscreenchange', fullscreenChanged)
  previewDocument?.addEventListener('keydown', previewKeydown)
})
onUnmounted(() => {
  previewDocument?.removeEventListener('fullscreenchange', fullscreenChanged)
  previewDocument?.removeEventListener('keydown', previewKeydown)
  if (ownsFullscreen && previewDocument?.fullscreenElement) previewDocument.exitFullscreen().catch(() => {})
})
async function setAiVisible(visible) {
  aiVisible.value = visible
  if (!visible) {
    await nextTick()
    sidebarRef.value?.focusAiButton()
  }
}
async function setInspectorVisible(visible) {
  inspectorVisible.value = visible
  if (visible) aiVisible.value = false
  if (!visible) {
    await nextTick()
    headerRef.value?.focusStyleToggle()
  }
}
</script>

<template>
  <div class="editor-layout" :class="{ 'is-preview': preview }">
    <EditorHeader v-show="!preview" ref="headerRef" class="editor-header" :preview="preview" @update:preview="setPreview" @fullscreen-preview="enterFullscreen" :inspector-visible="inspectorVisible && !aiVisible" @update:inspector-visible="setInspectorVisible" />
    <EditorSidebar v-show="!preview" ref="sidebarRef" v-model="activeSection" class="editor-sidebar" :ai-visible="aiVisible" @open-ai="setAiVisible(!aiVisible)" />
    <main class="editor-workspace" aria-label="画布工作区">
      <slot :preview="preview" :preview-size="previewSize" :preview-fit="previewFit" />
    </main>
    <div v-if="preview" class="preview-toolbar" role="group" aria-label="预览操作">
      <label class="preview-fit">适配
        <select v-model="previewFit" aria-label="预览适配方式">
          <option value="fill">铺满窗口</option>
          <option value="contain">等比完整</option>
        </select>
      </label>
      <button v-if="!fullscreen" type="button" @click="enterFullscreen">全屏预览</button>
      <SaveTemplateButton :preview="true" />
      <button type="button" title="退出预览（Esc）" @click="exitPreview">退出预览</button>
    </div>
    <div v-show="!preview" class="editor-panels">
      <StyleInspector v-floating-panel class="editor-inspector" :visible="inspectorVisible && !aiVisible" @update:visible="setInspectorVisible" />
      <AiChatDialog v-floating-panel class="editor-ai" :model-value="aiVisible" @update:model-value="setAiVisible" />
    </div>
  </div>
</template>

<style scoped>
.editor-layout {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  grid-template-rows: 64px minmax(0, 1fr);
  width: 100%;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg);
}

.editor-layout.is-preview .editor-workspace { grid-column: 1 / -1; grid-row: 1 / -1; }
.preview-toolbar { position: fixed; top: 12px; right: 12px; z-index: 50; display: flex; gap: 8px; padding: 6px; border-radius: 6px; background: var(--surface, #fff); box-shadow: var(--shadow); opacity: .25; }
.preview-toolbar:hover, .preview-toolbar:focus-within { opacity: 1; }
.preview-fit { display: flex; align-items: center; gap: 6px; color: var(--text); font-size: 12px; }
.preview-fit select { padding: 5px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--text); }
.preview-toolbar > button { padding: 6px 10px; cursor: pointer; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--text); }

.editor-header {
  grid-column: 1 / -1;
  grid-row: 1;
  z-index: 20;
}

.editor-sidebar {
  grid-column: 1;
  grid-row: 2;
  min-height: 0;
  z-index: 10;
}

.editor-panels {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 30;
}

.editor-panels > .editor-inspector, .editor-panels > .editor-ai {
  position: fixed;
  top: 76px;
  right: 12px;
  bottom: auto;
  width: min(360px, calc(100vw - 24px));
  height: calc(100dvh - 88px);
  min-width: min(280px, calc(100vw - 24px));
  min-height: min(240px, calc(100dvh - 24px));
  max-width: calc(100vw - 12px);
  max-height: calc(100dvh - 12px);
  resize: both;
  overflow: auto;
  pointer-events: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow);
}

.editor-panels :deep([data-floating-handle]) {
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.editor-panels :deep(.is-panel-dragging [data-floating-handle]) { cursor: grabbing; }

.editor-workspace {
  position: relative;
  /* 将画布内的选框、Moveable/Selecto 控件限制在工作区层级内。 */
  isolation: isolate;
  z-index: 0;
  display: flex;
  grid-column: 2;
  grid-row: 2;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

@media (max-width: 640px) {
  .editor-layout {
    grid-template-rows: 56px minmax(0, 1fr);
  }
  .editor-panels > .editor-inspector, .editor-panels > .editor-ai {
    top: 68px;
    height: calc(100dvh - 80px);
  }
}
</style>
