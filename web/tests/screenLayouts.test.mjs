import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { useProjectStore } from '../src/stores/projectStore.js'
import { screenLayouts, createLayoutModules, createLayoutContent } from '../src/components/editor/layouts/catalog.js'
import { componentCatalog } from '../src/components/widgets/catalog.js'

const overlaps = (a, b) => a.x < b.x + b.w - 1e-8 && a.x + a.w > b.x + 1e-8 && a.y < b.y + b.h - 1e-8 && a.y + a.h > b.y + 1e-8

test('八种预设显式生成分组与说明，全部成员仅归属一次，父子关系和实例 ID 独立', () => {
  for (const preset of screenLayouts) {
    const { modules, groups } = createLayoutContent(preset.id)
    const roots = groups.filter(group => !group.parentId)
    assert.equal(roots.length, preset.regions.length)
    const owners = new Map()
    for (const group of groups) {
      assert.equal(group.layoutId, preset.id)
      assert.ok(group.templateKey && group.name && group.description && group.semanticRole)
      assert.ok(group.members.length)
      if (group.parentId) assert.ok(roots.some(parent => parent.id === group.parentId))
      for (const member of group.members) {
        assert.equal(owners.has(member.elementId), false)
        owners.set(member.elementId, group)
        assert.ok(['background', 'title', 'content', 'decoration'].includes(member.role))
        assert.ok(modules.some(module => module.instanceId === member.elementId))
      }
    }
    for (const module of modules) {
      if (module.semanticRole === 'page-background') assert.equal(owners.has(module.instanceId), false)
      else assert.ok(owners.has(module.instanceId))
    }
    assert.equal(new Set(groups.map(group => group.templateKey)).size, groups.length)
    const second = createLayoutContent(preset.id)
    assert.ok(second.groups.every(group => !groups.some(first => first.id === group.id)))
    assert.deepEqual(second.groups.map(group => group.templateKey), groups.map(group => group.templateKey))
    groups[0].members.length = 0
    assert.ok(second.groups[0].members.length)
  }
  assert.equal(createLayoutContent('missing'), null)
})

test('指标、筛选、主展示和地图的内部小模块有明确职责，不按所有文本都为标题推断', () => {
  const business = createLayoutContent('business-overview')
  const metric = business.groups.find(group => group.templateKey === 'section-1/metric-1')
  assert.equal(metric.name, '累计访问量')
  assert.deepEqual(metric.members.map(member => member.role), ['title', 'content'])
  assert.equal(business.groups.find(group => group.id === metric.parentId).name, '核心指标')
  const filters = createLayoutContent('analysis-workbench')
  for (const name of ['区域筛选', '日期筛选']) {
    const group = filters.groups.find(group => group.name === name)
    assert.equal(group.semanticRole, 'filter')
    assert.deepEqual(group.members.map(member => member.role), ['title', 'content'])
  }
  const overview = createLayoutContent('left-statistics')
  for (const key of ['trend', 'comparison', 'details']) {
    const group = overview.groups.find(group => group.templateKey.endsWith(`/${key}`))
    assert.deepEqual(group.members.map(member => member.role), ['title', 'content'])
  }
  const map = createLayoutContent('map-three-columns')
  const display = map.groups.find(group => group.semanticRole === 'map-placeholder' && group.parentId)
  assert.equal(display.members[0].role, 'content')
  const metrics = map.groups.find(group => group.templateKey.endsWith('/map-metrics'))
  assert.equal(metrics.members.length, 3)
  assert.ok(metrics.members.every(member => member.role === 'content'))
})

test('八种布局生成真实组件与内部精细排版，区域与同层内容互不遮挡，所有内容在区域内', () => {
  assert.equal(screenLayouts.length, 8)
  const allIds = new Set()
  for (const preset of screenLayouts) {
    const modules = createLayoutModules(preset.id)
    assert.ok(modules.length > preset.regions.length + 1)
    const background = modules[0]
    assert.equal(background.semanticRole, 'page-background')
    assert.deepEqual(background.layout, { x: 0, y: 0, w: 60, h: 100, draggable: false, resizable: false })
    const frames = modules.filter(module => module.componentType === 'region')
    assert.equal(frames.length, preset.regions.length)
    assert.deepEqual(frames[0].layout, { x: 0, y: 0, w: 60, h: 10, draggable: true, resizable: true })
    for (const [index, frame] of frames.entries()) {
      for (const other of frames.slice(index + 1)) assert.equal(overlaps(frame.layout, other.layout), false)
      const inner = modules.filter(module => module.layoutSectionId === frame.instanceId)
      if (index) assert.ok(inner.some(module => module.componentType !== 'text'))
      for (const [i, child] of inner.entries()) {
        const a = child.layout, outer = frame.layout
        assert.ok(a.x >= outer.x && a.y >= outer.y && a.w > 0 && a.h > 0)
        assert.ok(a.x + a.w <= outer.x + outer.w + 1e-8 && a.y + a.h <= outer.y + outer.h + 1e-8, child.name)
        for (const other of inner.slice(i + 1)) assert.equal(overlaps(a, other.layout), false, `${preset.name}: ${child.name}/${other.name}`)
      }
    }
    for (const module of modules) {
      const definition = componentCatalog.find(item => item.type === module.componentType)
      assert.ok(definition)
      assert.equal(module.children[0].stableKey, definition.stableKey || 'BasicElement')
      assert.equal(module.children[0].parentInstanceId, module.instanceId)
      assert.equal(allIds.has(module.instanceId), false)
      allIds.add(module.instanceId)
      const a = module.layout
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 60 + 1e-8 && a.y + a.h <= 100 + 1e-8)
    }
  }
})

test('经典布局具备左右各三块和中央地图占位区域，每次实例化独立', () => {
  const first = createLayoutModules('map-three-columns')
  const second = createLayoutModules('map-three-columns')
  assert.equal(first.filter(module => module.componentType === 'region').length, 8)
  assert.equal(first.filter((module) => module.componentType === 'region' && module.name.startsWith('左侧模块')).length, 3)
  assert.equal(first.filter((module) => module.componentType === 'region' && module.name.startsWith('右侧模块')).length, 3)
  assert.equal(first.filter((module) => module.semanticRole === 'map-placeholder').length, 1)
  first[0].layout.w = 1
  first[0].children[0].props.text = '修改标题'
  assert.equal(second[0].layout.w, 60)
  assert.equal(second[1].children[0].props.text, '经典地图大屏')
  assert.notEqual(first[0].instanceId, second[0].instanceId)
})

test('选择布局只在当前项目创建新页，保留旧页内容，重复选择生成不同名称和实例', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const projects = useProjectStore()
  const originalPage = projects.activePage.id
  grid.addComponent('text')
  const originalContent = JSON.stringify(grid.modules)
  const first = grid.createPageFromLayout('map-three-columns')
  assert.equal(projects.activePage.id, first)
  assert.equal(projects.activePage.name, '经典地图大屏')
  assert.equal(grid.modules.length, createLayoutModules('map-three-columns').length)
  assert.deepEqual(grid.selectedIds, [])
  assert.equal(grid.canUndo, false)
  const id = grid.modules[1].instanceId
  grid.updateText(id, '新标题')
  assert.equal(grid.modules[1].name, '新标题')
  grid.undo()
  assert.equal(grid.modules[1].children[0].props.text, '经典地图大屏')
  const firstIds = grid.modules.map((module) => module.instanceId)
  const second = grid.createPageFromLayout('map-three-columns')
  assert.notEqual(second, first)
  assert.equal(projects.activePage.name, '经典地图大屏 2')
  assert.ok(grid.modules.every((module) => !firstIds.includes(module.instanceId)))
  projects.switchPage(originalPage)
  assert.equal(JSON.stringify(grid.modules), originalContent)
  const firstProject = projects.activeProjectId
  projects.addProject('另一个项目')
  grid.createPageFromLayout('six-panels')
  assert.equal(projects.activeProject.pages.length, 2)
  projects.switchProject(firstProject)
  assert.equal(projects.activeProject.pages.length, 3)
})

test('无效布局不新增页面或改动画布', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const projects = useProjectStore()
  grid.addComponent('rectangle')
  const before = JSON.stringify(projects.projects)
  assert.equal(createLayoutModules('unknown'), null)
  assert.equal(grid.createPageFromLayout('unknown'), null)
  assert.equal(JSON.stringify(projects.projects), before)
})


test('全屏背景保持底层且不参与布局变换，可以单独设置背景样式', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  grid.createPageFromLayout('map-three-columns')
  const background = grid.modules[0]
  const id = background.instanceId
  const region = grid.modules[1].instanceId
  grid.setLayer(id, 'front')
  assert.equal(grid.modules[0].instanceId, id)
  grid.setLayer(region, 'back')
  assert.equal(grid.modules[0].instanceId, id)
  grid.updateLayout([{ i: id, x: 10, y: 10, w: 20, h: 20, rotation: 40 }])
  assert.deepEqual(background.layout, { x: 0, y: 0, w: 60, h: 100, draggable: false, resizable: false })
  assert.ok(grid.updateBasicStyle(id, { fill: '#123456', backgroundImage: 'https://example.com/background.png' }))
  assert.equal(grid.modules[0].children[0].props.fill, '#123456')
  assert.equal(grid.getCanvasContext().elements[0].semanticRole, 'page-background')
  grid.undo()
  assert.equal(grid.modules[0].children[0].props.fill, 'transparent')
})


test('全部布局仅生成基础骨架，成员可独立修改、撤销且实例数据互不影响', () => {
  const allowed = new Set(['rectangle', 'line', 'circle', 'button', 'image', 'region', 'text'])
  for (const preset of screenLayouts) {
    assert.ok(createLayoutModules(preset.id).every(module => allowed.has(module.componentType)))
  }
  setActivePinia(createPinia())
  const grid = useGridStore()
  grid.createPageFromLayout('business-overview')
  const card = grid.modules.find(module => module.layoutSectionId && module.componentType === 'rectangle')
  assert.equal(grid.getModuleById(card.layoutSectionId).componentType, 'region')
  const before = JSON.stringify(grid.modules)
  assert.equal(grid.updateBasicStyle(card.instanceId, { fill: '#ff0000' }), true)
  grid.undo()
  assert.equal(JSON.stringify(grid.modules), before)
  const other = createLayoutModules('business-overview').find(module => module.name === card.name)
  card.children[0].props.fill = '#ff0000'
  assert.notEqual(other.children[0].props.fill, '#ff0000')
  assert.notEqual(card.layoutSectionId, other.layoutSectionId)
})

test('八种布局在不同画布尺寸下，模块及内部相邻组件的水平/垂直间距都是 5px', () => {
  const epsilon = 1e-6
  for (const viewport of [{ width: 900, height: 600 }, { width: 1200, height: 800 }, { width: 1920, height: 1080 }]) {
    const pixels = layout => ({ x: layout.x / 60 * viewport.width, y: layout.y / 100 * viewport.height,
      w: layout.w / 60 * viewport.width, h: layout.h / 100 * viewport.height })
    const check = (items, name) => {
      const rects = items.map(module => pixels(module.layout))
      for (const a of rects) for (const horizontal of [true, false]) {
        const distances = rects.filter(b => b !== a).filter(b => horizontal
          ? Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > epsilon && b.x >= a.x + a.w - epsilon
          : Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > epsilon && b.y >= a.y + a.h - epsilon)
          .map(b => horizontal ? b.x - a.x - a.w : b.y - a.y - a.h)
        if (distances.length) assert.ok(Math.abs(Math.min(...distances) - 5) < epsilon, `${name}: ${Math.min(...distances)}`)
      }
    }
    for (const preset of screenLayouts) {
      const modules = createLayoutModules(preset.id, viewport)
      const frames = modules.filter(module => module.componentType === 'region')
      check(frames, preset.name)
      for (const frame of frames) {
        const inner = modules.filter(module => module.layoutSectionId === frame.instanceId)
        check(inner, `${preset.name}/${frame.name}`)
        for (const child of inner) {
          const a = pixels(child.layout), parent = pixels(frame.layout)
          assert.ok(a.w > 0 && a.h > 0)
          assert.ok(a.x >= parent.x + 5 - epsilon && a.y >= parent.y + 5 - epsilon)
          assert.ok(a.x + a.w <= parent.x + parent.w - 5 + epsilon && a.y + a.h <= parent.y + parent.h - 5 + epsilon)
        }
      }
    }
  }
})
