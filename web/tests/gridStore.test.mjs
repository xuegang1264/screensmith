import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { useProjectStore } from '../src/stores/projectStore.js'

function createStore() {
  setActivePinia(createPinia())
  return useGridStore()
}

function createModule() {
  return {
    instanceId: 'module-1',
    layout: { x: 0, y: 0, w: 10, h: 10, draggable: true, resizable: false },
    props: { title: '标题' },
    children: [],
  }
}

test('画布从空状态启动，不加载旧业务数据', () => {
  const store = createStore()
  assert.deepEqual(store.modules, [])
  assert.deepEqual(store.layoutItems, [])
})

test('网格双向绑定只同步位置和尺寸，保留模块内容及布局限制', () => {
  const store = createStore()
  store.modules.push(createModule())
  const module = store.modules[0]
  const children = module.children

  store.layoutItems = [{ i: 'module-1', x: 5, y: 8, w: 12, h: 20 }]

  assert.equal(store.modules[0], module)
  assert.equal(module.children, children)
  assert.equal(module.props.title, '标题')
  assert.deepEqual(module.layout, {
    x: 5, y: 8, w: 12, h: 20, draggable: true, resizable: false,
  })
})

test('布局保留锁定和缩放限制，未知模块不会被意外创建', () => {
  const store = createStore()
  const module = createModule()
  module.layout.draggable = false
  store.modules.push(module)

  assert.equal(store.layoutItems[0].static, true)
  assert.equal(store.layoutItems[0].resizable, false)
  store.updateLayout([{ i: 'missing', x: 1, y: 1, w: 1, h: 1 }])
  assert.equal(store.modules.length, 1)
  assert.equal(store.getModuleById('missing'), undefined)
})

test('基础组件添加到当前页，ID 唯一且初始位置不越界', () => {
  const store = createStore()
  const ids = ['rectangle', 'circle', 'text', 'button', 'line'].map((type) => store.addComponent(type))
  assert.equal(new Set(ids).size, 5)
  assert.ok(ids.every(Boolean))
  for (let i = 0; i < store.modules.length; i++) {
    const module = store.modules[i]
    const a = module.layout
    assert.ok(module.name && module.semanticRole)
    assert.equal(module.children[0].parentInstanceId, module.instanceId)
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 60 && a.y + a.h <= 100)

  }
})

test('画布已被占满仍允许叠加，无效组件不修改画布', () => {
  const store = createStore()
  store.modules.push({ ...createModule(), layout: { x: 0, y: 0, w: 60, h: 100 } })
  assert.ok(store.addComponent('rectangle'))
  assert.equal(store.addComponent('unknown'), null)
  assert.equal(store.modules.length, 2)
})

test('选中、文本编辑和删除只影响当前页面，切换时清除选择', () => {
  const store = createStore()
  const projects = useProjectStore()
  const firstPage = projects.activePage.id
  const id = store.addComponent('text')
  assert.equal(store.selectedId, id)
  store.updateText(id, '页面标题')
  assert.equal(store.selectedModule.children[0].props.text, '页面标题')
  projects.addPage('另一个页面')
  assert.equal(store.selectedId, '')
  store.removeModule(id)
  projects.switchPage(firstPage)
  assert.equal(store.modules.length, 1)
  assert.equal(store.modules[0].children[0].props.text, '页面标题')
  store.selectModule(id)
  store.removeModule(id)
  assert.equal(store.modules.length, 0)
  assert.equal(store.selectedId, '')
})

test('上下文包含页面、选中对象和结构信息，返回值不会修改真实画布', () => {
  const store = createStore()
  const id = store.addComponent('button')
  const context = store.getCanvasContext()
  assert.equal(context.selectedElementId, id)
  assert.equal(context.pageId, useProjectStore().activePage.id)
  assert.equal(context.coordinateSpace.type, 'grid')
  assert.equal(context.elements[0].componentType, 'button')
  assert.equal(context.elements[0].semanticRole, 'action')
  context.elements[0].children[0].props.text = '不应写回'
  assert.equal(store.modules[0].children[0].props.text, '按钮')
})


test('移动和缩放允许重叠，置顶置底只改变层序并提供给 AI', () => {
  const store = createStore()
  const first = store.addComponent('rectangle', { x: 0, y: 0 })
  const second = store.addComponent('circle', { x: 30, y: 30 })
  const firstLayout = { ...store.getModuleById(first).layout }
  store.updateLayout([{ i: second, x: 0, y: 0, w: 20, h: 30 }])
  assert.deepEqual(store.getModuleById(first).layout, firstLayout)
  assert.deepEqual(store.getCanvasContext().layerOrder, [first, second])
  store.selectModule(first)
  assert.deepEqual(store.getCanvasContext().layerOrder, [first, second])
  store.setLayer(first, 'front')
  assert.deepEqual(store.getCanvasContext().layerOrder, [second, first])
  store.setLayer(first, 'back')
  assert.deepEqual(store.getCanvasContext().layerOrder, [first, second])
  assert.deepEqual(store.getModuleById(first).layout, firstLayout)
  assert.equal(store.selectedId, first)
})

test('多选去重、过滤无效 ID，删除和层级调整均为可撤销的批量操作', () => {
  const store = createStore()
  const a = store.addComponent('rectangle')
  const b = store.addComponent('text')
  const c = store.addComponent('button')
  store.selectModules([a, b, a, 'missing'])
  assert.deepEqual(store.selectedIds, [a, b])
  store.setLayers(store.selectedIds, 'front')
  assert.deepEqual(store.getCanvasContext().layerOrder, [c, a, b])
  store.undo()
  assert.deepEqual(store.getCanvasContext().layerOrder, [a, b, c])
  store.removeModules([a, b])
  assert.deepEqual(store.selectedIds, [])
  assert.equal(store.modules.length, 1)
  store.undo()
  assert.equal(store.modules.length, 3)
  assert.deepEqual(store.selectedIds, [a, b])
  store.redo()
  assert.equal(store.modules.length, 1)
  store.updateText(c, '新的按钮文字')
  assert.equal(store.canRedo, false)
})

test('批量布局校验原子执行，非法值不污染数据或历史，支持小数与旋转', () => {
  const store = createStore()
  const a = store.addComponent('rectangle')
  const b = store.addComponent('text')
  const initial = JSON.stringify(store.modules)
  assert.equal(store.updateLayout([{ i: a, x: 20 }, { i: b, y: NaN }]), false)
  assert.equal(JSON.stringify(store.modules), initial)
  assert.equal(store.updateLayout([null]), false)
  assert.equal(store.updateLayout([{ i: a, rotation: Infinity }]), false)
  store.updateLayout([{ i: a, x: 1.25, y: 2.5, rotation: 45 }])
  assert.equal(store.getModuleById(a).layout.x, 1.25)
  assert.equal(store.getModuleById(a).layout.rotation, 45)
  store.undo()
  assert.equal(JSON.stringify(store.modules), initial)
})

test('切换页面清理多选和历史，撤销不会影响另一个页面', () => {
  const store = createStore()
  const projects = useProjectStore()
  const page = projects.activePage.id
  store.addComponent('rectangle')
  assert.equal(store.canUndo, true)
  projects.addPage('另一个页面')
  assert.equal(store.canUndo, false)
  assert.deepEqual(store.selectedIds, [])
  store.undo()
  assert.deepEqual(store.modules, [])
  projects.switchPage(page)
  assert.equal(store.modules.length, 1)
  assert.equal(store.canUndo, false)
})
