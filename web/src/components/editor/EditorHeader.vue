<script setup>
import { ref } from 'vue'
import SaveTemplateButton from './SaveTemplateButton.vue'
import AccountMenu from '../account/AccountMenu.vue'
import { useGridStore } from '../../stores/gridStore.js'
import { Grid, Plus, EditPen } from '@element-plus/icons-vue'

import { useProjectStore } from '../../stores/projectStore'
import { promptName } from './nameDialog'

const props = defineProps({ inspectorVisible: { type: Boolean, default: true }, preview: { type: Boolean, default: false } })
const emit = defineEmits(['update:inspectorVisible', 'update:preview', 'fullscreen-preview'])
const grid = useGridStore()
const styleToggleRef = ref(null)
defineExpose({ focusStyleToggle: () => styleToggleRef.value?.focus() })

const projectStore = useProjectStore()

async function addProject() {
  const name = await promptName('新建项目', `项目 ${projectStore.projects.length + 1}`)
  if (name) projectStore.addProject(name)
}

async function renameProject() {
  const project = projectStore.activeProject
  const name = await promptName('重命名项目', project.name)
  if (name) projectStore.renameProject(project.id, name)
}

function printCanvasInfo() {
  // 上下文为深拷贝快照，后续编辑不会改变已打印的内容。
  console.log('当前画布完整信息', grid.getCanvasContext())
}
</script>

<template>
  <header class="header">
    <div class="brand">
      <span class="brand-icon"><Grid aria-hidden="true" /></span>
      <h1>画布编辑器</h1>
    </div>
    <div class="project-control">
      <label for="project-select" class="project-label">项目</label>
      <select
        id="project-select"
        :value="projectStore.activeProjectId"
        @change="projectStore.switchProject($event.target.value)"
      >
        <option v-for="project in projectStore.projects" :key="project.id" :value="project.id">
          {{ project.name }}
        </option>
      </select>
      <button class="icon-button" type="button" title="重命名项目" aria-label="重命名项目" @click="renameProject">
        <EditPen aria-hidden="true" />
      </button>
      <button class="new-project" type="button" aria-label="新建项目" title="新建项目" @click="addProject">
        <Plus aria-hidden="true" /><span>新建项目</span>
      </button>
    </div>
    <span class="page-path" :title="projectStore.activePage.name">/ {{ projectStore.activePage.name }}</span>
    <span v-if="projectStore.storageError" class="storage-error" role="status">保存失败，请勿刷新</span>
    <span v-else-if="projectStore.storageSaving" class="storage-error" role="status">正在保存…</span>
    <div class="canvas-controls" role="group" aria-label="画布编辑操作">
      <button type="button" :aria-pressed="props.preview" @click="emit('update:preview', !props.preview)">{{ props.preview ? '退出预览' : '预览画布' }}</button>
      <button type="button" @click="emit('fullscreen-preview')">全屏预览</button>
      <SaveTemplateButton :preview="props.preview" />
      <button type="button" aria-label="打印画布信息" title="在浏览器控制台打印当前页面的完整画布数据" @click="printCanvasInfo">打印画布信息</button>
      <span class="interaction-hint">单击选择 · 工具栏开启多选</span>
      <button ref="styleToggleRef" class="style-toggle" type="button" :aria-label="props.inspectorVisible ? '收起样式面板' : '展开样式面板'"
        :aria-expanded="props.inspectorVisible" aria-controls="style-inspector-panel" @click="emit('update:inspectorVisible', !props.inspectorVisible)">{{ props.inspectorVisible ? '收起样式' : '展开样式' }}</button>
    </div>
    <AccountMenu />
  </header>
</template>

<style scoped>
.header {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  overflow-x: auto;
  padding: 0 24px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  box-sizing: border-box;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.brand-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--accent);
  color: var(--surface);
}

.brand-icon svg { width: 19px; height: 19px; }

h1 {
  font-family: var(--font-body);
  font-size: 16px;
  font-weight: 600;
  white-space: nowrap;
}

.project-control {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-left: 20px;
  border-left: 1px solid var(--border);
}

.project-label { font-size: 12px; color: var(--text-muted); flex-shrink: 0; }
.project-control select { width: 170px; min-width: 80px; text-overflow: ellipsis; }
.page-path { font-size: 13px; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.storage-error { font-size: 12px; color: var(--text-muted); }

button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex-shrink: 0;
  height: 32px;
  border: 1px solid var(--border);
  border-radius: var(--radius-btn);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

button svg { width: 15px; height: 15px; }
button:hover { color: var(--accent); background: var(--accent-bg); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.icon-button { width: 32px; }
.new-project { padding: 0 10px; }

.canvas-controls { display: flex; align-items: center; gap: 6px; flex-shrink: 0; margin-left: auto; }
.canvas-controls button { padding: 0 10px; }
button:disabled { opacity: .4; cursor: default; }
.interaction-hint { font-size: 11px; color: var(--text-muted); white-space: nowrap; margin: 0 8px; }


select {
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-btn);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}

select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

@media (max-width: 1400px) {
  .interaction-hint { display: none; }
}

@media (max-width: 1050px) {
  .page-path { display: none; }
}

@media (max-width: 760px) {
  .brand h1 { display: none; }
  .header { padding: 0 10px; gap: 10px; }
  .project-control { padding-left: 10px; gap: 4px; }
  .project-control select { width: 120px; }
  .project-label { display: none; }
  .new-project span { display: none; }
  .new-project { width: 32px; padding: 0; }
  .storage-error { flex-shrink: 0; white-space: nowrap; }
}

@media (max-width: 420px) {
  .brand { display: none; }
  .project-control { padding-left: 0; border: 0; flex-shrink: 0; }
  .project-control select { width: 90px; }
}
</style>
