import { acceptHMRUpdate, defineStore } from 'pinia'
import { projectPersistence } from '../utils/projectPersistence.js'
import { computed, ref, watch } from 'vue'
import { normalizeGroups } from '../utils/canvasGroups.js'

const createId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
const cleanName = (name) => typeof name === 'string' ? name.trim().slice(0, 80) : ''
const createPage = (name = '页面 1') => ({ id: createId(), name, modules: [], groups: [] })

function createProject(name) {
  const page = createPage()
  return { id: createId(), name, pages: [page], activePageId: page.id }
}

export const useProjectStore = defineStore('projects', () => {
  const saved = projectPersistence.read()
  const projects = ref(saved?.projects ?? [createProject('未命名项目')])
  for (const project of projects.value) for (const page of project.pages) {
    page.groups = normalizeGroups(page.groups, page.modules, !Array.isArray(page.groups))
  }
  const activeProjectId = ref(projects.value.some((project) => project.id === saved?.activeProjectId)
    ? saved.activeProjectId : projects.value[0].id)
  const storageError = ref(false)
  const storageSaving = ref(false)
  let saveRequest = 0
  const activeProject = computed(() => projects.value.find((project) => project.id === activeProjectId.value))
  const activePage = computed(() => activeProject.value.pages.find((page) => page.id === activeProject.value.activePageId))

  watch([projects, activeProjectId], () => {
    const request = ++saveRequest
    storageSaving.value = true
    projectPersistence.save({ version: 1, projects: projects.value, activeProjectId: activeProjectId.value })
      .then(success => {
        if (request !== saveRequest) return
        storageError.value = !success
        storageSaving.value = false
      })
  }, { deep: true })

  function switchProject(id) {
    if (projects.value.some((project) => project.id === id)) activeProjectId.value = id
  }

  function addProject(name) {
    const title = cleanName(name)
    if (!title) return null
    const project = createProject(title)
    projects.value.push(project)
    activeProjectId.value = project.id
    return project.id
  }

  function renameProject(id, name) {
    const project = projects.value.find((item) => item.id === id)
    const title = cleanName(name)
    if (project && title) project.name = title
  }

  function switchPage(id) {
    if (activeProject.value.pages.some((page) => page.id === id)) activeProject.value.activePageId = id
  }

  function addPage(name) {
    const title = cleanName(name)
    if (!title) return null
    const page = createPage(title)
    activeProject.value.pages.push(page)
    activeProject.value.activePageId = page.id
    return page.id
  }

  function renamePage(id, name) {
    const page = activeProject.value.pages.find((item) => item.id === id)
    const title = cleanName(name)
    if (page && title) page.name = title
  }

  function removePage(id, projectId = activeProjectId.value) {
    const project = projects.value.find((item) => item.id === projectId)
    if (!project || project.pages.length <= 1) return false
    const index = project.pages.findIndex((page) => page.id === id)
    if (index < 0) return false
    // 先选中仍然存在的相邻页，避免同步 watcher 读取到不存在的 activePage。
    if (project.activePageId === id) {
      project.activePageId = (project.pages[index + 1] ?? project.pages[index - 1]).id
    }
    project.pages.splice(index, 1)
    return true
  }

  return { projects, activeProjectId, activeProject, activePage, storageError, storageSaving,
    switchProject, addProject, renameProject, switchPage, addPage, renamePage, removePage }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useProjectStore, import.meta.hot))
}
