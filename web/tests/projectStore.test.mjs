import assert from 'node:assert/strict'
import test, { beforeEach, afterEach } from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { useProjectStore } from '../src/stores/projectStore.js'
import { useGridStore } from '../src/stores/gridStore.js'
import { screenLayouts } from '../src/components/editor/layouts/catalog.js'

const STORAGE_KEY = 'ai-ui-editor-projects-v1'
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
let cache

test('使用全部默认布局后，刷新和切换页面保留预设的分组描述、职责与父子关系', async () => {
  const grid = useGridStore()
  const pages = []
  for (const preset of screenLayouts) {
    const id = grid.createPageFromLayout(preset.id)
    pages.push({ id, groups: JSON.parse(JSON.stringify(grid.groups)), modules: JSON.parse(JSON.stringify(grid.modules)) })
    assert.ok(grid.groups.every(group => group.layoutId === preset.id && group.description))
  }
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  for (const page of pages) {
    useProjectStore().switchPage(page.id)
    assert.deepEqual(restored.groups, page.groups)
    assert.deepEqual(restored.modules, page.modules)
    assert.deepEqual(restored.getCanvasContext().groups.map(({ bounds, ...group }) => group), page.groups)
  }
  // 任意后续编辑及撤销也不能被关系清理丢弃预设元信息。
  const group = restored.groups[1]
  restored.renameGroup(group.id, '调整后的模块名')
  restored.undo()
  assert.deepEqual(restored.groups, pages.at(-1).groups)
})

beforeEach(() => {
  cache = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value) },
  })
  setActivePinia(createPinia())
})

afterEach(async () => {
  await nextTick()
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
  else delete globalThis.localStorage
})

function module(title) {
  return { instanceId: title, layout: { x: 0, y: 0, w: 10, h: 10 }, props: { title }, children: [] }
}

test('每个新项目自带独立页面，切换后恢复各自的选中页面', () => {
  const projects = useProjectStore()
  const grid = useGridStore()
  const firstProject = projects.activeProjectId
  const firstPage = projects.activePage.id
  grid.modules.push(module('第一页内容'))
  const secondPage = projects.addPage('第二页')
  assert.deepEqual(grid.modules, [])
  grid.modules.push(module('第二页内容'))

  const secondProject = projects.addProject('第二个项目')
  assert.equal(projects.activeProject.pages.length, 1)
  assert.deepEqual(grid.modules, [])
  grid.modules.push(module('另一个项目内容'))

  projects.switchProject(firstProject)
  assert.equal(projects.activePage.id, secondPage)
  assert.equal(grid.modules[0].props.title, '第二页内容')
  projects.switchPage(firstPage)
  assert.equal(grid.modules[0].props.title, '第一页内容')
  projects.switchProject(secondProject)
  assert.equal(grid.modules[0].props.title, '另一个项目内容')
})

test('重命名不改变页面内容，空名称和无效选择不影响当前项目', () => {
  const projects = useProjectStore()
  const projectId = projects.activeProjectId
  const pageId = projects.activePage.id
  projects.activePage.modules.push(module('内容'))
  projects.renameProject(projectId, '  新项目名称  ')
  projects.renamePage(pageId, '  新页面名称  ')
  projects.switchProject('missing')
  projects.switchPage('missing')
  projects.renamePage(pageId, '   ')

  assert.equal(projects.activeProjectId, projectId)
  assert.equal(projects.activePage.id, pageId)
  assert.equal(projects.activeProject.name, '新项目名称')
  assert.equal(projects.activePage.name, '新页面名称')
  assert.equal(projects.activePage.modules[0].props.title, '内容')
  assert.equal(projects.addProject(' '), null)
  assert.equal(projects.addPage(' '), null)
})

test('恢复项目、页面选择及深层修改后的画布内容，包括空页面', async () => {
  const projects = useProjectStore()
  const originalProject = projects.activeProjectId
  const emptyPage = projects.activePage.id
  projects.addPage('有内容的页面')
  const grid = useGridStore()
  grid.modules.push(module('内容'))
  grid.updateLayout([{ i: '内容', x: 4, y: 5, w: 20, h: 30 }])
  const contentPage = projects.activePage.id
  projects.addProject('其他项目')
  projects.switchProject(originalProject)
  await nextTick()

  setActivePinia(createPinia())
  const restored = useProjectStore()
  assert.equal(restored.projects.length, 2)
  assert.equal(restored.activeProjectId, originalProject)
  assert.equal(restored.activePage.id, contentPage)
  assert.deepEqual(restored.activePage.modules[0].layout, { x: 4, y: 5, w: 20, h: 30 })
  restored.switchPage(emptyPage)
  assert.deepEqual(restored.activePage.modules, [])
})

test('损坏或结构不完整的存储不会阻止编辑器启动', () => {
  for (const raw of ['{broken', JSON.stringify({ version: 1, projects: [null] }),
    JSON.stringify({ version: 1, projects: [{ id: 'p', name: '项目', pages: [] }] })]) {
    cache.set(STORAGE_KEY, raw)
    setActivePinia(createPinia())
    const projects = useProjectStore()
    assert.equal(projects.projects.length, 1)
    assert.equal(projects.activeProject.pages.length, 1)
    assert.deepEqual(projects.activePage.modules, [])
  }
})

test('存储不可用时保留会话内编辑并标记保存失败', async () => {
  globalThis.localStorage.setItem = () => { throw new Error('Quota exceeded') }
  const projects = useProjectStore()
  projects.addPage('会话页面')
  await nextTick()
  assert.equal(projects.activePage.name, '会话页面')
  assert.equal(projects.storageError, true)
})


test('重叠位置与调整后的层序在刷新后保留，页面之间互不影响', async () => {
  const projects = useProjectStore()
  const grid = useGridStore()
  const page = projects.activePage.id
  const first = grid.addComponent('rectangle', { x: 10, y: 20 })
  const second = grid.addComponent('circle', { x: 10, y: 20 })
  grid.setLayer(first, 'front')
  grid.updateLayout([{ i: first, rotation: 30, x: 10.25 }])
  projects.addPage('空白页')
  assert.deepEqual(grid.modules, [])
  projects.switchPage(page)
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  assert.deepEqual(restored.getCanvasContext().layerOrder, [second, first])
  assert.equal(restored.getModuleById(first).layout.rotation, 30)
  for (const element of restored.modules) {
    assert.equal(element.layout.x, element.instanceId === first ? 10.25 : 10)
    assert.equal(element.layout.y, 20)
  }
})

test('布局新页与区域文字修改可持久化并刷新恢复', async () => {
  const grid = useGridStore()
  const pageId = grid.createPageFromLayout('map-three-columns')
  const regionId = grid.modules[1].instanceId
  grid.updateText(regionId, '运行总览')
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  assert.equal(useProjectStore().activePage.id, pageId)
  assert.equal(restored.modules.filter(module => module.componentType === 'region').length, 8)
  assert.ok(restored.modules.some(module => module.componentType === 'rectangle' && module.layoutSectionId))
  assert.equal(restored.getModuleById(regionId).children[0].props.text, '运行总览')
  assert.equal(restored.getModuleById(regionId).name, '运行总览')
  assert.equal(restored.modules.filter((module) => module.semanticRole === 'map-placeholder').length, 1)
})

test('自定义 Vue 组件的注册名、示例数据与尺寸在刷新后恢复', async () => {
  const grid = useGridStore()
  const chartId = grid.addComponent('trend-chart', { x: 5, y: 10 })
  grid.updateLayout([{ i: chartId, w: 30, h: 40 }])
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore().getModuleById(chartId)
  assert.equal(restored.componentType, 'trend-chart')
  assert.equal(restored.children[0].stableKey, 'DashboardChart')
  assert.deepEqual(restored.children[0].props.values, [120, 182, 151, 234, 290, 330, 310])
  assert.equal(restored.layout.w, 30)
  assert.equal(restored.layout.h, 40)
})

test('基础组件的边框、背景图片与文字样式刷新后恢复', async () => {
  const grid = useGridStore()
  const id = grid.addComponent('text')
  const styles = { fill: '#112233', stroke: '#ffffff', borderWidth: 2, borderStyle: 'solid',
    backgroundImage: 'data:image/png;base64,iVBORw0KGgo=', backgroundSize: 'contain', backgroundPosition: 'top',
    backgroundRepeat: 'repeat-x', backgroundOpacity: 0.5, opacity: 0.8, borderRadius: 12,
    color: '#abcdef', fontSize: 32, fontWeight: '700', textAlign: 'center' }
  assert.ok(grid.updateBasicStyle(id, styles))
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore().getModuleById(id)
  for (const [key, value] of Object.entries(styles)) assert.equal(restored.children[0].props[key], value)
})

test('删除当前页切换到下一页，删除末页切换到前一页，清除旧画布选择及历史', () => {
  const projects = useProjectStore()
  const grid = useGridStore()
  const first = projects.activePage.id
  const middle = projects.addPage('中间页')
  grid.addComponent('text')
  const last = projects.addPage('末页')
  grid.addComponent('circle')
  projects.switchPage(middle)
  grid.addComponent('button')
  assert.ok(grid.canUndo)
  assert.ok(projects.removePage(middle))
  assert.equal(projects.activePage.id, last)
  assert.equal(grid.modules[0].componentType, 'circle')
  assert.deepEqual(grid.selectedIds, [])
  assert.equal(grid.canUndo, false)
  assert.ok(projects.removePage(last))
  assert.equal(projects.activePage.id, first)
  assert.deepEqual(grid.modules, [])
  assert.equal(projects.removePage(first), false)
  assert.equal(projects.activeProject.pages.length, 1)
})

test('删除非当前页保持当前画布状态，删除结果持久化，其他项目不受影响', async () => {
  const projects = useProjectStore()
  const grid = useGridStore()
  const firstProject = projects.activeProjectId
  const removed = projects.activePage.id
  const current = projects.addPage('保留页面')
  const element = grid.addComponent('rectangle')
  assert.ok(projects.removePage(removed))
  assert.equal(projects.activePage.id, current)
  assert.equal(grid.selectedId, element)
  assert.equal(grid.canUndo, true)
  projects.addProject('第二个项目')
  assert.equal(projects.removePage(current), false)
  assert.equal(projects.activeProject.pages.length, 1)
  projects.switchProject(firstProject)
  await nextTick()
  setActivePinia(createPinia())
  const restored = useProjectStore()
  assert.equal(restored.activePage.id, current)
  assert.equal(restored.activeProject.pages.length, 1)
  assert.equal(restored.activePage.modules[0].instanceId, element)
  assert.equal(restored.activeProject.pages.some(page => page.id === removed), false)
})

test('删除明确绑定原项目，确认期间切换项目也不会误删其他项目页面', () => {
  const projects = useProjectStore()
  const originalProject = projects.activeProjectId
  const originalPage = projects.activePage.id
  const remaining = projects.addPage('保留页面')
  const otherProject = projects.addProject('另一个项目')
  const otherPage = projects.activePage.id
  assert.ok(projects.removePage(originalPage, originalProject))
  assert.equal(projects.activeProjectId, otherProject)
  assert.equal(projects.activePage.id, otherPage)
  projects.switchProject(originalProject)
  assert.equal(projects.activePage.id, remaining)
})


test('Element Plus 组件的交互状态随页面保存并在刷新后恢复', async () => {
  const grid = useGridStore()
  const values = [['select', 'c'], ['date-picker', '2026-12-01'], ['carousel', 2], ['tabs', 'notice']]
  const ids = values.map(([type, value]) => {
    const id = grid.addComponent(type)
    grid.updateWidgetValue(id, value)
    return id
  })
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  values.forEach(([type, value], index) => {
    const module = restored.getModuleById(ids[index])
    assert.equal(module.componentType, type)
    assert.equal(module.children[0].props.modelValue, value)
  })
})


test('组件设置的图片、选项、图表数据与控件配置在刷新后恢复', async () => {
  const grid = useGridStore()
  const configurations = [
    ['carousel', { interval: 1500, autoplay: true, slides: [{ title: '图片', description: '', image: 'data:image/png;base64,YWJj' }] }],
    ['select', { options: [{ label: '华东', value: 'east' }], filterable: false }],
    ['trend-chart', { dataPoints: [{ label: '一月', value: 42 }] }],
    ['data-table', { stripe: true, columns: [{ prop: 'name', label: '名称' }], rows: [{ name: '测试' }] }],
  ]
  const ids = configurations.map(([type, patch]) => {
    const id = grid.addComponent(type)
    assert.equal(grid.updateWidgetSettings(id, patch), true)
    return id
  })
  const expected = ids.map(id => JSON.parse(JSON.stringify(grid.getModuleById(id).children[0].props)))
  await nextTick()
  setActivePinia(createPinia())
  ids.forEach((id, index) => assert.deepEqual(useGridStore().getModuleById(id).children[0].props, expected[index]))
})


test('简洁布局的基础元素、归属关系与样式可保存并刷新恢复', async () => {
  const grid = useGridStore()
  const pageId = grid.createPageFromLayout('analysis-workbench')
  const card = grid.modules.find(module => module.componentType === 'rectangle' && module.layoutSectionId)
  const button = grid.modules.find(module => module.componentType === 'button')
  assert.ok(card && button)
  assert.ok(grid.updateBasicStyle(card.instanceId, { fill: '#123456', borderRadius: 8 }))
  assert.ok(grid.updateText(button.instanceId, '自定义操作'))
  const before = JSON.parse(JSON.stringify(grid.modules))
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  assert.equal(useProjectStore().activePage.id, pageId)
  assert.deepEqual(restored.modules, before)
  for (const module of restored.modules.filter(module => module.layoutSectionId)) {
    assert.equal(restored.getModuleById(module.layoutSectionId).componentType, 'region')
  }
})

test('模块关系、名称与成员职责刷新恢复，取消组合后不会被旧布局标记重新分组', async () => {
  const grid = useGridStore()
  grid.createPageFromLayout('six-panels')
  const groupId = grid.groups[1].id
  const memberId = grid.groups[1].members[1].elementId
  grid.renameGroup(groupId, '测试模块')
  grid.setMemberRole(memberId, 'content')
  grid.ungroup(grid.groups[2].id)
  const expected = JSON.parse(JSON.stringify(grid.groups))
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  assert.deepEqual(restored.groups, expected)
  assert.equal(restored.getElementGroup(memberId).name, '测试模块')
  assert.equal(restored.activeGroupId, '')
  assert.deepEqual(restored.selectedIds, [])
})

test('没有 groups 的旧布局页面自动恢复模块关系，独立的页面背景不加入组合', async () => {
  const grid = useGridStore()
  grid.createPageFromLayout('six-panels')
  await nextTick()
  const snapshot = JSON.parse(cache.get(STORAGE_KEY))
  const page = snapshot.projects[0].pages.find(p => p.id === useProjectStore().activePage.id)
  delete page.groups
  cache.set(STORAGE_KEY, JSON.stringify(snapshot))
  setActivePinia(createPinia())
  const restored = useGridStore()
  assert.equal(restored.groups.length, 7)
  assert.equal(restored.getElementGroup(restored.modules[0].instanceId), undefined)
  assert.ok(restored.modules.filter(m => m.layoutSectionId).every(m => restored.getElementGroup(m.instanceId)?.anchorId === m.layoutSectionId))
})

test('嵌套组合和旋转几何刷新恢复，父模块即使没有直属组件也保留', async () => {
  const grid = useGridStore()
  const a = grid.addComponent('text', { x: 5, y: 20 })
  const b = grid.addComponent('user-info', { x: 5, y: 40 })
  grid.selectModules([a, b])
  const inner = grid.groupSelection()
  const c = grid.addComponent('user-info', { x: 40, y: 20 })
  const d = grid.addComponent('text', { x: 40, y: 40 })
  grid.selectModules([c, d])
  const other = grid.groupSelection()
  grid.selectModules([a, b, c, d])
  const outer = grid.groupSelection()
  assert.ok(outer)
  assert.equal(grid.updateGroupLayout([{ i: a, rotation: 15 }, { i: b, rotation: 15 }, { i: c, rotation: 15 }, { i: d, rotation: 15 }]), true)
  const expectedGroups = JSON.parse(JSON.stringify(grid.groups))
  const expectedModules = JSON.parse(JSON.stringify(grid.modules))
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  assert.deepEqual(restored.groups, expectedGroups)
  assert.deepEqual(restored.modules, expectedModules)
  assert.equal(restored.getGroupById(inner).parentId, outer)
  assert.equal(restored.getGroupById(other).parentId, outer)
  assert.equal(restored.getGroupById(outer).members.length, 0)
  restored.selectCanvasModule(b)
  assert.deepEqual(restored.selectedIds, [b])
  restored.selectGroup(outer)
  assert.equal(restored.selectedGroup.id, outer)
})


test('基础组合指标卡及隐藏部位样式刷新后恢复', async () => {
  const grid = useGridStore()
  grid.insertComponent('metric-card')
  const group = grid.selectedGroup
  const iconId = group.members.find(m => m.part === 'icon').elementId
  grid.updateBasicStyle(iconId, { imageSource: 'https://example.com/icon.png', opacity: .7 })
  grid.arrangeMetricGroup(group.id, 'classic')
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  assert.equal(restored.groups[0].semanticRole, 'metric-composition')
  assert.equal(restored.groups[0].members.length, 6)
  assert.equal(restored.arrangeMetricGroup(group.id, 'icon-left'), true)
  assert.equal(restored.getModuleById(iconId).children[0].props.opacity, .7)
  assert.equal(restored.getModuleById(iconId).children[0].props.imageSource, 'https://example.com/icon.png')
})


test('有数据行为的基础组合刷新后恢复定义、成员、排列与分区', async () => {
  const grid = useGridStore()
  grid.insertComponent('tabs', { x: 2, y: 2 })
  const parent = grid.selectedGroup.id
  grid.enterGroup(parent)
  grid.insertDataComposition('progress-gauge', { x: 3, y: 10 })
  const progress = grid.selectedGroup.id
  grid.updateCompositionSettings(progress, { value: 32, total: 80 })
  grid.updateCompositionLayout(progress, { mode: 'free' })
  const groups = JSON.parse(JSON.stringify(grid.groups)), modules = JSON.parse(JSON.stringify(grid.modules))
  await nextTick()
  setActivePinia(createPinia())
  const restored = useGridStore()
  assert.deepEqual(restored.groups, groups)
  assert.deepEqual(restored.modules, modules)
  const parentSettings = restored.getGroupById(parent).composition.settings
  restored.activateComposition(parent, parentSettings.pages[1].id, true)
  assert.ok(restored.getGroupById(progress).members.every(member => !restored.isModuleVisible(member.elementId)))
})
