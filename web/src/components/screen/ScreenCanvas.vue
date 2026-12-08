<script setup>
import { computed, nextTick, ref, onMounted, onUnmounted, provide, watch } from 'vue'
import { ElLoading, ElMessageBox, ElMessage } from 'element-plus'
import { useGridStore } from '../../stores/gridStore'
import { widgetMap } from '../widgets'
import { componentCatalog } from '../widgets/catalog'
import { COMPONENT_DRAG_TYPE, getComponentDropPosition } from '../../utils/componentDrag'
import { editModuleText } from '../editor/editModuleText.js'
import { fitPreviewViewport } from '../../utils/previewViewport.js'
import { useCanvasInteraction } from '../../composables/useCanvasInteraction'

const props = defineProps({
  pageName: { type: String, default: '未命名页面' },
  layoutEditable: { type: Boolean, default: false },
  previewSize: { type: Object, default: null },
  previewFit: { type: String, default: 'fill' },
})
const emit = defineEmits(['module-contextmenu'])
const vLoading = ElLoading.directive
const gridStore = useGridStore()
const mainRef = ref(null)
const stageRef = ref(null)
const multiSelect = ref(false)
const stageSize = ref({ width: 0, height: 0 })
const previewViewport = ref({ width: 0, height: 0 })
const previewStyle = computed(() => !props.layoutEditable && props.previewSize ? fitPreviewViewport(props.previewSize, previewViewport.value, props.previewFit) : null)
const { cancelGesture } = useCanvasInteraction(stageRef, gridStore, () => props.layoutEditable, () => multiSelect.value, () => { multiSelect.value = false })
function toggleMultiSelect() {
  cancelGesture()
  multiSelect.value = !multiSelect.value
  mainRef.value?.focus({ preventScroll: true })
}
function undo() { cancelGesture(); gridStore.undo() }
function redo() { cancelGesture(); gridStore.redo() }
const hoveredComposition = ref('')
const playbackTimes = new Map()
let playbackTimer
watch(() => props.layoutEditable, () => { multiSelect.value = false; gridStore.resetCompositionRuntime(); playbackTimes.clear() })
function advancePlayback() {
  if (props.layoutEditable) return
  const now = Date.now()
  for (const group of gridStore.groups) {
    const settings = group.composition?.type === 'carousel' ? group.composition.settings : null
    if (!settings?.autoplay || (settings.pauseOnHover && hoveredComposition.value === group.id)) { playbackTimes.set(group.id, now); continue }
    const last = playbackTimes.get(group.id) ?? now
    if (!playbackTimes.has(group.id)) playbackTimes.set(group.id, now)
    if (now - last < settings.interval) continue
    const index = settings.pages.findIndex(page => page.id === gridStore.getCompositionSlot(group))
    const next = index + 1 < settings.pages.length ? index + 1 : settings.loop ? 0 : index
    gridStore.activateComposition(group.id, settings.pages[next].id, true)
    playbackTimes.set(group.id, now)
  }
}
function compositionPointer(id, enter) {
  const group = gridStore.getElementGroup(id)
  if (group?.composition?.type === 'carousel') hoveredComposition.value = enter ? group.id : ''
}
const MAX_ROWS = 100
const rowHeight = computed(() => stageSize.value.height / MAX_ROWS)
provide('widgetMap', widgetMap)
const dropPreview = ref(null)
watch(() => gridStore.draggingType, (type) => { if (!type) { dropPreview.value = null } })

function getDropTarget(event, type) {
  const definition = componentCatalog.find((item) => item.type === type)
  const canvas = stageRef.value
  if (!definition || !canvas) return null
  const rect = canvas.getBoundingClientRect()
  const size = gridStore.getComponentSize(type)
  const position = getComponentDropPosition(event, {
    left: rect.left, top: rect.top,
    width: canvas.clientWidth * (rect.width / canvas.offsetWidth),
    rowHeight: rowHeight.value, scrollTop: canvas.scrollTop,
    scaleY: rect.height / canvas.offsetHeight,
  }, size)
  return position ? { definition, canvas, position, size } : null
}

function onDragOver(event) {
  if (!props.layoutEditable || !Array.from(event.dataTransfer?.types ?? []).includes(COMPONENT_DRAG_TYPE)) return
  event.preventDefault()
  const target = getDropTarget(event, gridStore.draggingType)
  const position = target && gridStore.findComponentPosition(gridStore.draggingType, target.position)
  event.dataTransfer.dropEffect = position ? 'copy' : 'none'
  if (!position) { dropPreview.value = null; return }
  const { definition, canvas, size } = target
  dropPreview.value = {
    label: definition.label,
    style: {
      left: `${canvas.offsetLeft + position.x * canvas.clientWidth / 60}px`,
      top: `${canvas.offsetTop + position.y * rowHeight.value - canvas.scrollTop}px`,
      width: `${size.w * canvas.clientWidth / 60}px`,
      height: `${size.h * rowHeight.value}px`,
    },
  }
}

function onDragLeave(event) {
  const rect = mainRef.value.getBoundingClientRect()
  if (event.clientX >= rect.left && event.clientX < rect.right && event.clientY >= rect.top && event.clientY < rect.bottom) return
  dropPreview.value = null
}

function onDrop(event) {
  if (!props.layoutEditable || !Array.from(event.dataTransfer?.types ?? []).includes(COMPONENT_DRAG_TYPE)) return
  event.preventDefault()
  event.stopPropagation()
  const type = event.dataTransfer.getData(COMPONENT_DRAG_TYPE)
  const target = getDropTarget(event, type)
  const id = target && gridStore.addComponent(type, target.position, { independent: true })
  event.dataTransfer.dropEffect = id ? 'copy' : 'none'
  if (target && !id) ElMessage.warning('无法添加该组件，请重试')
  dropPreview.value = null
  gridStore.endComponentDrag()
}

function onDoubleClick(id) {
  if (!props.layoutEditable || multiSelect.value) return
  editModuleText(gridStore.getModuleById(id), gridStore, ElMessageBox)
}

function itemStyle(item, index) {
  return { zIndex: index + 1, left: `${item.x / 60 * 100}%`, top: `${item.y}%`,
    width: `${item.w / 60 * 100}%`, height: `${item.h}%`,
    transform: `rotate(${item.rotation ?? 0}deg)`,
    // 排列中隐藏的部位仍保留在组内，但不能拦截可见名称/图标的点击。
    visibility: gridStore.isModuleVisible(item.i) ? undefined : 'hidden',
    pointerEvents: gridStore.getElementGroup(item.i)?.semanticRole === 'metric-composition'
      && gridStore.getModuleById(item.i)?.children[0].props.opacity === 0 ? 'none' : undefined }
}

function onKeyDown(event) {
  if (!props.layoutEditable || event.target.closest('input, textarea, select, [contenteditable="true"], [data-canvas-interactive]')) return
  const modifier = event.metaKey || event.ctrlKey
  if (modifier && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    cancelGesture()
    if (event.shiftKey) gridStore.redo()
    else gridStore.undo()
  } else if (modifier && event.key.toLowerCase() === 'y') {
    event.preventDefault()
    cancelGesture()
    gridStore.redo()
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    cancelGesture()
    gridStore.removeModules(gridStore.selectedIds)
  } else if (event.key === 'Escape') {
    cancelGesture()
    multiSelect.value = false
    gridStore.selectCanvasModules([])
  }
}

let observer
function updateSize() {
  if (!stageRef.value) return
  const previewing = !props.layoutEditable && props.previewSize
  previewViewport.value = { width: mainRef.value.clientWidth, height: mainRef.value.clientHeight }
  const { width, height } = previewing ? props.previewSize : { width: stageRef.value.clientWidth, height: stageRef.value.clientHeight }
  if (width !== stageSize.value.width || height !== stageSize.value.height) stageSize.value = { width, height }
  if (!previewing) gridStore.setCanvasSize({ width, height })
}
watch(() => [props.layoutEditable, props.previewSize], () => nextTick(updateSize))
onMounted(() => {
  playbackTimer = setInterval(advancePlayback, 250)
  updateSize()
  observer = new ResizeObserver(updateSize)
  observer.observe(stageRef.value)
  observer.observe(mainRef.value)
})
onUnmounted(() => { observer?.disconnect(); clearInterval(playbackTimer); gridStore.resetCompositionRuntime() })
</script>

<template>
  <section ref="mainRef" :class="{ 'is-window-preview': !layoutEditable && previewSize }" class="screen-canvas" data-canvas-theme="light" :aria-label="`${pageName}画布`" tabindex="0" @pointerdown="!$event.target.closest('input, textarea, select, [contenteditable], [data-canvas-interactive]') && mainRef.focus({ preventScroll: true })" @keydown="onKeyDown" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <div ref="stageRef" class="canvas-stage" :class="{ 'is-multi-select': multiSelect }" :style="previewStyle">
      <div class="canvas-elements">
        <div v-for="(item, index) in gridStore.layoutItems" :key="item.i" class="canvas-item" :data-element-id="item.i" :data-composition-hidden="!gridStore.isModuleVisible(item.i) ? '' : undefined" @mouseenter="compositionPointer(item.i, true)" @mouseleave="compositionPointer(item.i, false)" :data-page-background="gridStore.getModuleById(item.i)?.semanticRole === 'page-background' ? '' : undefined"
          :class="{ 'is-editable': layoutEditable }" :style="itemStyle(item, index)">
          <div
            class="grid-item-container"
            :class="{ 'is-basic': !!gridStore.getModuleById(item.i)?.componentType, 'has-editor-outline': layoutEditable, 'is-selected': layoutEditable && gridStore.selectedIds.includes(item.i) }"
            @dblclick.stop="onDoubleClick(item.i)"
            @click="!layoutEditable && gridStore.handleCompositionClick(item.i, true)"
            @contextmenu="emit('module-contextmenu', $event, item.i)"
          >
            <button v-if="layoutEditable && !multiSelect && gridStore.selectedIds.includes(item.i) && gridStore.getModuleById(item.i)?.layout.draggable !== false"
              :style="{ left: `${Math.max(-18, -item.x / 60 * stageSize.width)}px` }" class="canvas-drag-handle" type="button" aria-label="拖动选中组件" title="拖动组件">⠿</button>
            <component
              :is="widgetMap[gridStore.getModuleById(item.i).children?.[0]?.stableKey]"
              v-if="gridStore.getModuleById(item.i)?.componentType && widgetMap[gridStore.getModuleById(item.i).children?.[0]?.stableKey]"
              v-bind="gridStore.getModuleById(item.i).children[0].props"
              :pressed="gridStore.getCompositionButtonState(item.i)"
              @update:model-value="gridStore.updateWidgetValue(item.i, $event)"
            />
            <div v-else-if="gridStore.getModuleById(item.i)?.componentType" class="missing-widget">
              组件未注册：{{ gridStore.getModuleById(item.i).children?.[0]?.stableKey || '未知组件' }}
            </div>
            <div
              v-else-if="gridStore.getModuleById(item.i)"
              v-loading="gridStore.getModuleById(item.i).runtime?.loading"
              class="grid-item-wrapper"
              :style="gridStore.getModuleById(item.i).style"
            >
              <div v-if="gridStore.getModuleById(item.i).props?.title" class="grid-item-header">
                {{ gridStore.getModuleById(item.i).props.title }}
              </div>
              <div
                class="grid-item-body"
                :style="{ flexDirection: gridStore.getModuleById(item.i).direction || 'row' }"
              >
                <div
                  v-for="child in gridStore.getModuleById(item.i).children"
                  :key="child.instanceId"
                  class="child-wrapper"
                  :style="child.style"
                >
                  <component
                    :is="widgetMap[child.stableKey]"
                    v-if="widgetMap[child.stableKey]"
                    v-bind="{ ...child.props, ...(child.stableKey === 'LayoutNode' && child.children?.length ? { children: child.children } : {}) }"
                    style="width: 100%; height: 100%;"
                  />
                  <div v-else class="child-fallback">
                    <div>{{ child.stableKey }}</div>
                    <pre>{{ JSON.stringify(child.props, null, 2) }}</pre>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div v-if="dropPreview" class="drop-preview" :style="dropPreview.style" aria-hidden="true">
        <span>{{ dropPreview.label }}</span>
      </div>
    </div>
    <div v-if="layoutEditable" class="canvas-toolbar" role="group" aria-label="画布工具栏" @pointerdown.stop>
      <button type="button" aria-label="撤销" title="撤销（Ctrl/Cmd+Z）" :disabled="!gridStore.canUndo" @click="undo">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12" transform="translate(0 -2)" /></svg>
      </button>
      <button type="button" aria-label="重做" title="重做（Ctrl/Cmd+Shift+Z）" :disabled="!gridStore.canRedo" @click="redo">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12" transform="translate(0 -2)" /></svg>
      </button>
      <span class="toolbar-divider" aria-hidden="true" />
      <button type="button" aria-label="多选元素" :aria-pressed="multiSelect" :title="multiSelect ? '松开鼠标选中组件后自动退出框选并保留选区；Esc 退出并清空' : '框选元素：按住鼠标左键拖出矩形，选中后自动退出并保留选区'" @click="toggleMultiSelect">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="12" height="12" rx="1" stroke-dasharray="3 3" /><rect x="9" y="9" width="12" height="12" rx="1" /></svg>
      </button>
      <span v-if="multiSelect" class="selection-status" role="status">已选 {{ gridStore.selectedIds.length }} 项</span>
    </div>
    <div v-if="gridStore.modules.length === 0" class="empty-state" role="status">
      <div class="empty-page">
        <h2>{{ pageName }}</h2>
        <p>从左侧组件菜单添加内容</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.screen-canvas {
  position: relative;
  display: flex;
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: var(--space-1);
  box-sizing: border-box;
  overflow: hidden;
  background: #ffffff;
  background-image: none;
}

.screen-canvas.is-window-preview { padding: 0; background: #111827; }
.screen-canvas.is-window-preview .canvas-stage { background: #fff; }

.canvas-stage {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  isolation: isolate;
}

.canvas-toolbar { position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%); z-index: 70; display: flex; align-items: center; gap: 4px; max-width: calc(100% - 16px); padding: 6px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); box-shadow: 0 4px 18px rgb(15 23 42 / 14%); }
.canvas-toolbar button { display: grid; place-items: center; flex-shrink: 0; width: 32px; height: 32px; padding: 6px; border: 0; border-radius: 7px; background: transparent; color: var(--text); cursor: pointer; }
.canvas-toolbar button:hover:not(:disabled), .canvas-toolbar button[aria-pressed=true] { color: var(--accent); background: var(--accent-bg); }
.canvas-toolbar button:disabled { opacity: .35; cursor: default; }
.canvas-toolbar button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.canvas-toolbar svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.toolbar-divider { width: 1px; height: 18px; margin: 0 3px; background: var(--border); }
.selection-status { padding: 0 6px; color: var(--text-muted); font-size: 12px; white-space: nowrap; }
.is-multi-select, .is-multi-select :deep(*) { cursor: crosshair !important; }
.is-multi-select .canvas-item :deep([data-canvas-interactive]) { pointer-events: none; }
.is-multi-select :deep(.moveable-control-box), .is-multi-select :deep(.moveable-control-box *) { pointer-events: none !important; }

.empty-state {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--text-muted);
  pointer-events: none;
}

.empty-page {
  max-width: min(80%, 480px);
  text-align: center;
  overflow-wrap: anywhere;
}

.empty-page h2 {
  margin-bottom: 8px;
  font-family: var(--font-body);
  font-size: 20px;
  font-weight: 500;
}

.empty-page p {
  font-size: 13px;
}

.grid-item-container {
  position: relative;
  width: 100%;
  height: 100%;
  padding: 5px;
  box-sizing: border-box;
}

.has-editor-outline::after { content: ''; position: absolute; inset: 0; z-index: 1; border: 1px dashed #9ca3af; box-sizing: border-box; pointer-events: none; }
.has-editor-outline.is-selected::after { border-color: #409eff; }
.drop-preview { position: absolute; z-index: 40; box-sizing: border-box; border: 2px dashed var(--accent); border-radius: 6px; background: var(--accent-bg); opacity: 0.8; pointer-events: none; }
.drop-preview span { display: inline-block; padding: 2px 6px; color: var(--accent); font-size: 11px; }
.is-basic { padding: 0; }

.missing-widget { display: grid; place-items: center; height: 100%; box-sizing: border-box; border: 1px dashed #9ca3af; color: var(--text-muted); font-size: 12px; overflow-wrap: anywhere; }

.child-fallback {
  width: 100%;
  height: 100%;
}

.canvas-elements { position: absolute; inset: 0; isolation: isolate; }
.canvas-item { position: absolute; }
.canvas-item :deep(button[aria-pressed=true]) { box-shadow: inset 0 -2px 0 #409eff; }
.canvas-item[data-page-background] .grid-item-container { padding: 0; }
.canvas-item.is-editable { touch-action: none; user-select: none; cursor: move; }
.screen-canvas:focus { outline: none; }
:deep(.moveable-control-box) { z-index: 60 !important; }
:deep(.selecto-selection) { z-index: 61 !important; border: 1px solid #409eff; background: rgb(64 158 255 / 12%); pointer-events: none; }

.grid-item-wrapper {
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: var(--shadow);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-card);
  box-sizing: border-box;
}

.canvas-drag-handle { position: absolute; top: 0; left: -18px; z-index: 10; width: 16px; height: 22px; padding: 0; border: 1px solid var(--border); border-radius: 3px; background: var(--surface); color: var(--text-muted); cursor: move; touch-action: none; }

.child-wrapper {
  position: relative;
}

.grid-item-header {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-muted);
  padding: 5px 16px;
  border-bottom: 1px solid var(--border-light);
  flex-shrink: 0;
}

.grid-item-body {
  flex: 1;
  padding: 5px 8px;
  overflow: auto;
  display: flex;
  flex-direction: row;
  gap: 12px;
}

</style>
