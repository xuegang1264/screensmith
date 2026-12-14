<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { Document, Plus, EditPen, Delete, Grid, Collection, Picture, Star, Close, SetUp } from '@element-plus/icons-vue'
import { useProjectStore } from '../../stores/projectStore'
import { promptName } from './nameDialog'
import { ElMessage, ElMessageBox } from 'element-plus'
import { componentGroups } from '../widgets/catalog'
import { useGridStore } from '../../stores/gridStore'
import { screenLayouts, getLayoutPreview } from './layouts/catalog'
import { COMPONENT_DRAG_TYPE } from '../../utils/componentDrag'
import TemplateLibrary from './TemplateLibrary.vue'
import ImageLibrary from './ImageLibrary.vue'
import { deleteChatConversationByPage } from '../../utils/chatHistory.js'
import { deleteAgentConversation } from '../../utils/agentTools.js'

const projectStore = useProjectStore()
const gridStore = useGridStore()
const props = defineProps({ modelValue: { type: String, default: '' }, aiVisible: { type: Boolean, default: false } })
const emit = defineEmits(['update:modelValue', 'open-ai'])
const sidebarRef = ref(null)
const aiButton = ref(null)
defineExpose({ focusAiButton: () => aiButton.value?.focus() })
const navButtons = {}

const sections = [
  { key: 'pages', label: '页面', icon: Document },
  { key: 'components', label: '组件', icon: Grid },
  { key: 'layouts', label: '布局', icon: SetUp },
  { key: 'templates', label: '模板', icon: Collection },
  { key: 'icons', label: '图标', icon: Star },
  { key: 'images', label: '图片', icon: Picture },
]
const activeSection = computed(() => sections.find((section) => section.key === props.modelValue))

async function closePanel(restoreFocus = false) {
  const button = navButtons[props.modelValue]
  emit('update:modelValue', '')
  if (restoreFocus) {
    await nextTick()
    button?.focus()
  }
}

function onPointerDown(event) {
  if (!props.modelValue || sidebarRef.value?.contains(event.target)) return
  // 命名弹窗通过 Teleport 渲染在侧栏之外，操作弹窗时保留当前面板。
  if (event.target.closest?.('.el-overlay')) return
  closePanel()
}
onMounted(() => document.addEventListener('pointerdown', onPointerDown))
onUnmounted(() => document.removeEventListener('pointerdown', onPointerDown))

async function addPage() {
  const name = await promptName('新建页面', `页面 ${projectStore.activeProject.pages.length + 1}`)
  if (name) projectStore.addPage(name)
}

async function renamePage(page) {
  const name = await promptName('重命名页面', page.name)
  if (name) projectStore.renamePage(page.id, name)
}

async function deletePage(page) {
  const projectId = projectStore.activeProjectId
  if (projectStore.activeProject.pages.length <= 1) return
  try {
    await ElMessageBox.confirm(`删除页面“${page.name}”及其中的所有组件？此操作无法撤销。`, '删除页面', {
      type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消', closeOnClickModal: false,
    })
    if (!projectStore.removePage(page.id, projectId)) ElMessage.warning('页面未删除，每个项目至少需要保留一个页面')
    else {
      deleteChatConversationByPage(projectId, page.id)
        .then(result => result?.conversation_id ? deleteAgentConversation(result.conversation_id) : null)
        .catch(() => ElMessage.warning('页面已删除，但对话日志清理失败'))
    }
  } catch (action) {
    if (action !== 'cancel' && action !== 'close') throw action
  }
}

function addComponent(type) {
  if (!gridStore.addComponent(type, undefined, { independent: true })) {
    ElMessage.warning('无法添加该组件，请重试')
    return
  }
  closePanel(true)
}

function applyLayout(layoutId) {
  if (!gridStore.createPageFromLayout(layoutId)) {
    ElMessage.warning('无法创建布局页面，请重试')
    return
  }
  closePanel(true)
}

function previewRegionStyle(region) {
  return { left: `${region.x / 60 * 100}%`, top: `${region.y}%`,
    width: `${region.w / 60 * 100}%`, height: `${region.h}%` }
}

function onComponentDragStart(event, type) {
  if (!event.dataTransfer) return
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData(COMPONENT_DRAG_TYPE, type)
  gridStore.startComponentDrag(type)
}

function onComponentDragEnd(event) {
  gridStore.endComponentDrag()
  if (event.dataTransfer?.dropEffect === 'copy') closePanel()
}
</script>

<template>
  <aside ref="sidebarRef" class="sidebar" @keydown.esc.prevent.stop="closePanel(true)">
    <nav class="rail" aria-label="编辑器侧边菜单">
      <button
        v-for="section in sections"
        :key="section.key"
        :ref="(element) => { navButtons[section.key] = element }"
        class="rail-button"
        type="button"
        :class="{ active: modelValue === section.key }"
        :aria-expanded="modelValue === section.key"
        :aria-controls="modelValue === section.key ? 'editor-resource-panel' : undefined"
        :title="section.label"
        @click="emit('update:modelValue', modelValue === section.key ? '' : section.key)"
      >
        <component :is="section.icon" aria-hidden="true" />
        <span>{{ section.label }}</span>
      </button>
      <button ref="aiButton" class="rail-button ai-button" type="button" title="AI 助手" aria-label="打开 AI 对话框"
        aria-haspopup="dialog" :aria-expanded="aiVisible" aria-controls="ai-chat-panel" @click="closePanel(); emit('open-ai')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z" />
          <path d="m20 2 .6 1.4L22 4l-1.4.6L20 6l-.6-1.4L18 4l1.4-.6L20 2Z" />
        </svg>
        <span>AI 助手</span>
      </button>
    </nav>

    <section v-if="activeSection" id="editor-resource-panel" class="resource-panel" :aria-label="`${activeSection.label}面板`">
      <div class="panel-heading">
        <h2>{{ activeSection.label }}<span v-if="modelValue === 'pages'" class="page-count">{{ projectStore.activeProject.pages.length }}</span></h2>
        <div class="panel-actions">
          <button v-if="modelValue === 'pages'" class="icon-button" type="button" title="新建页面" aria-label="新建页面" @click="addPage">
            <Plus aria-hidden="true" />
          </button>
          <button class="icon-button" type="button" title="收起面板" aria-label="收起面板" @click="closePanel(true)">
            <Close aria-hidden="true" />
          </button>
        </div>
      </div>
      <template v-if="modelValue === 'pages'">
        <p class="project-caption" :title="projectStore.activeProject.name">{{ projectStore.activeProject.name }}</p>
        <ul class="page-list">
          <li v-for="(page, index) in projectStore.activeProject.pages" :key="page.id" :class="{ selected: projectStore.activePage.id === page.id }">
            <button
              class="page-button"
              type="button"
              :aria-current="projectStore.activePage.id === page.id ? 'page' : undefined"
              :title="page.name"
              @click="projectStore.switchPage(page.id)"
            >
              <Document aria-hidden="true" />
              <span class="page-name">{{ page.name }}</span>
              <span class="page-number">{{ String(index + 1).padStart(2, '0') }}</span>
            </button>
            <button class="icon-button rename-page" type="button" :aria-label="`重命名页面：${page.name}`" title="重命名页面" @click="renamePage(page)">
              <EditPen aria-hidden="true" />
            </button>
            <button class="icon-button delete-page" type="button" :aria-label="`删除页面：${page.name}`"
              :disabled="projectStore.activeProject.pages.length <= 1"
              :title="projectStore.activeProject.pages.length <= 1 ? '每个项目至少保留一个页面' : '删除页面'"
              @click="deletePage(page)">
              <Delete aria-hidden="true" />
            </button>
          </li>
        </ul>
      </template>
      <div v-else-if="modelValue === 'components'" class="component-library">
        <p class="library-hint">拖到画布放置，或点击添加</p>
        <section v-for="group in componentGroups" :key="group.id" class="component-group" :aria-label="group.label">
          <h3>{{ group.label }}</h3>
          <p class="component-group-description">{{ group.description }}</p>
          <div class="component-grid">
            <button v-for="component in group.components" :key="component.type" class="component-card" type="button" draggable="true" :aria-label="`添加${component.label}`" :title="component.description || component.label" @dragstart="onComponentDragStart($event, component.type)" @dragend="onComponentDragEnd" @click="addComponent(component.type)">
              <span class="component-preview" :class="`preview-${component.type}`" aria-hidden="true">
                <span v-if="component.previewText" class="custom-preview-label">{{ component.previewText }}</span>
                <span v-else-if="component.type === 'text'">Aa</span>
                <span v-else-if="component.type === 'button'">按钮</span>
                <span v-else-if="component.type === 'region'">区域</span>
              </span>
              <span>{{ component.label }}</span>
            </button>
          </div>
        </section>
      </div>
      <div v-else-if="modelValue === 'layouts'" class="layout-library">
        <p class="library-hint">选择布局新建页面，仅包含基础图形、图片占位、按钮和区域标签；可自行添加图表与高级组件。</p>
        <div class="layout-list">
          <button v-for="layout in screenLayouts" :key="layout.id" class="layout-card" type="button"
            :aria-label="`新建${layout.name}页面`" @click="applyLayout(layout.id)">
            <span class="layout-preview" aria-hidden="true">
              <span v-for="(region, index) in getLayoutPreview(layout, gridStore.canvasSize)" :key="index" class="layout-preview-region"
                :class="{ 'is-map': region.role === 'map-placeholder', 'is-detail': region.previewKind === 'widget', 'is-text': region.previewKind === 'text' }" :style="previewRegionStyle(region)">{{ region.label }}</span>
            </span>
            <span class="layout-name">{{ layout.name }}</span>
            <span class="layout-description">{{ layout.description }}</span>
          </button>
        </div>
      </div>
      <TemplateLibrary v-else-if="modelValue === 'templates'" @applied="closePanel(true)" />
      <ImageLibrary v-else-if="modelValue === 'images'" />
      <p v-else class="resource-placeholder">暂无{{ activeSection.label }}</p>
    </section>
  </aside>
</template>

<style scoped>
.sidebar {
  position: relative;
  min-width: 0;
  background: var(--surface);
  border-right: 1px solid var(--border);
  box-sizing: border-box;
}

.rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  height: 100%;
  padding: 14px 6px;
  box-sizing: border-box;
  overflow-y: auto;
}

button {
  border: 1px solid transparent;
  border-radius: var(--radius-btn);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
button:hover { background: var(--bg); color: var(--text); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
button svg { width: 18px; height: 18px; flex-shrink: 0; }

.rail-button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 50px;
  min-height: 56px;
  padding: 8px 2px;
  flex-shrink: 0;
  font-size: 11px;
  line-height: 1.2;
}
.ai-button { margin-top: auto; color: var(--accent); }

.rail-button.active { background: var(--accent-bg); color: var(--accent); }

.resource-panel {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 100%;
  width: 260px;
  max-width: calc(100vw - 64px);
  padding: 16px 12px;
  box-sizing: border-box;
  overflow-y: auto;
  background: var(--surface);
  border-right: 1px solid var(--border);
  box-shadow: 8px 0 24px rgba(0, 0, 0, 0.06);
}

.panel-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-left: 8px; }
h2 { font-family: var(--font-body); font-size: 13px; font-weight: 600; }
.page-count { margin-left: 8px; color: var(--text-muted); font-size: 11px; font-weight: 400; }
.panel-actions { display: flex; gap: 4px; }
.icon-button { display: grid; place-items: center; width: 28px; height: 28px; padding: 5px; flex-shrink: 0; }
.icon-button svg { width: 14px; height: 14px; }
.project-caption { margin: 8px 8px 16px; font-size: 11px; color: var(--text-muted); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.page-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 4px; }
.page-list li { display: flex; align-items: center; border-radius: var(--radius-btn); }
.page-list li.selected { background: var(--accent-bg); }
.page-list li.selected .page-button { color: var(--accent); font-weight: 600; }
.page-button { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; min-height: 40px; padding: 8px; text-align: left; font-size: 13px; }
.page-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.page-number { color: var(--text-muted); font-size: 10px; }
.rename-page { margin-right: 4px; }
.delete-page { margin-right: 4px; }
.delete-page:not(:disabled):hover { color: var(--el-color-danger); }
.icon-button:disabled { opacity: 0.4; cursor: not-allowed; }
.resource-placeholder { padding: 36px 8px; color: var(--text-muted); font-size: 12px; text-align: center; }
.library-hint { margin: 14px 8px; color: var(--text-muted); font-size: 12px; }
.component-group { margin-bottom: 20px; }
.component-group h3 { margin: 12px 4px; font-size: 12px; font-weight: 500; color: var(--text-muted); }
.component-group-description { margin: -6px 4px 10px; color: var(--text-muted); font-size: 11px; line-height: 1.6; }
.custom-preview-label { white-space: nowrap; font-size: 12px; color: var(--accent); }
.component-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.component-card { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; min-height: 100px; padding: 14px 8px; border-color: var(--border-light); font-size: 12px; }
.component-card:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-bg); }
.component-card { cursor: grab; user-select: none; }
.component-card:active { cursor: grabbing; }
.component-preview { display: grid; place-items: center; width: 44px; height: 30px; color: var(--accent); }
.preview-rectangle { box-sizing: border-box; border: 1px dashed #9ca3af; border-radius: 4px; }
.preview-circle { box-sizing: border-box; width: 30px; border: 1px dashed #9ca3af; border-radius: 50%; }
.preview-text { font-size: 26px; font-weight: 500; line-height: 1; }
.preview-button { width: 56px; height: 26px; box-sizing: border-box; border: 1px dashed #9ca3af; color: var(--text); border-radius: 4px; font-size: 10px; }
.preview-region { box-sizing: border-box; width: 56px; height: 34px; border: 1px dashed #9ca3af; border-radius: 4px; font-size: 10px; color: var(--text-muted); }
.preview-line::after { content: ''; width: 44px; height: 0; border-top: 1px dashed #9ca3af; }
.layout-list { display: flex; flex-direction: column; gap: 12px; }
.layout-card { display: flex; flex-direction: column; align-items: stretch; gap: 8px; width: 100%; padding: 10px; border-color: var(--border-light); text-align: left; }
.layout-card:hover { border-color: var(--accent); }
.layout-preview { position: relative; display: block; width: 100%; aspect-ratio: 16 / 9; }
.layout-preview-region { position: absolute; display: grid; place-items: center; box-sizing: border-box; border: 1px dashed #9ca3af; border-radius: 2px; font-size: 8px; color: var(--text-muted); overflow: hidden; }
.layout-preview-region.is-map { color: var(--accent); border-color: var(--accent); }
.layout-name { color: var(--text); font-size: 13px; font-weight: 500; }
.layout-description { color: var(--text-muted); font-size: 11px; line-height: 1.5; }
</style>

<style scoped>
.layout-preview-region.is-detail { background: var(--accent-bg); border-color: var(--accent); border-style: solid; opacity: .6; }
.layout-preview-region.is-text { background: var(--text-muted); border: 0; opacity: .3; }
</style>
