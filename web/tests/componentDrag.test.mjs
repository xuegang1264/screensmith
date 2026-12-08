import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { getComponentDropPosition } from '../src/utils/componentDrag.js'
import { componentCatalog, getInitialComponentSize } from '../src/components/widgets/catalog.js'
import { useGridStore } from '../src/stores/gridStore.js'

const geometry = { left: 64, top: 64, width: 1200, rowHeight: 8 }
const size = { w: 12, h: 18 }

test('拖放按画布相对位置换算网格，组件中心对齐鼠标', () => {
  assert.deepEqual(getComponentDropPosition({ clientX: 664, clientY: 464 }, geometry, size), { x: 24, y: 41 })
})

test('画布滚动与缩放后，落点仍对应逻辑网格坐标', () => {
  const scrolled = { ...geometry, width: 600, scaleY: 0.5, scrollTop: 80 }
  assert.deepEqual(getComponentDropPosition({ clientX: 364, clientY: 264 }, scrolled, size), { x: 24, y: 51 })
})

test('边缘落点自动限制在画布内，无效尺寸不生成落点', () => {
  assert.deepEqual(getComponentDropPosition({ clientX: 64, clientY: 64 }, geometry, size), { x: 0, y: 0 })
  assert.deepEqual(getComponentDropPosition({ clientX: 1264, clientY: 864 }, geometry, size), { x: 48, y: 82 })
  assert.equal(getComponentDropPosition({ clientX: 100, clientY: 100 }, { ...geometry, width: 0 }, size), null)
})

test('拖入组件使用指定落点，重叠时不避让，预览查询不修改画布', () => {
  setActivePinia(createPinia())
  const store = useGridStore()
  const desired = { x: 24, y: 41 }
  assert.deepEqual(store.findComponentPosition('rectangle', desired), desired)
  assert.equal(store.modules.length, 0)
  const first = store.addComponent('rectangle', desired)
  assert.equal(store.getModuleById(first).layout.x, desired.x)
  assert.equal(store.getModuleById(first).layout.y, desired.y)

  const preview = store.findComponentPosition('rectangle', desired)
  assert.equal(store.modules.length, 1)
  const second = store.addComponent('rectangle', desired)
  assert.deepEqual({ x: store.getModuleById(second).layout.x, y: store.getModuleById(second).layout.y }, preview)
  assert.deepEqual(preview, desired)
  assert.equal(store.selectedId, second)
  const a = store.getModuleById(first).layout
  const b = store.getModuleById(second).layout
  assert.equal(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y, true)
})



test('点击与拖入使用组件像素默认尺寸，按画布尺寸换算且贴边不溢出', () => {
  for (const viewport of [{ width: 1200, height: 800 }, { width: 1920, height: 1080 }]) {
    setActivePinia(createPinia())
    const store = useGridStore()
    store.setCanvasSize(viewport)
    for (const definition of componentCatalog.filter(item => item.defaultSize)) {
      const size = store.getComponentSize(definition.type)
      assert.deepEqual(size, getInitialComponentSize(definition.type, viewport))
      const id = store.addComponent(definition.type, { x: 60, y: 100 })
      const layout = store.getModuleById(id).layout
      assert.ok(Math.abs(layout.w / 60 * viewport.width - (definition.defaultSize.width + 10)) < 1e-8)
      assert.ok(Math.abs(layout.h / 100 * viewport.height - (definition.defaultSize.height + 10)) < 1e-8)
      assert.equal(layout.x + layout.w, 60)
      assert.equal(layout.y + layout.h, 100)
      const preview = store.findComponentPosition(definition.type, { x: 60, y: 100 })
      assert.deepEqual(preview, { x: layout.x, y: layout.y })
    }
    assert.equal(store.getComponentSize('select').h / 100 * viewport.height, 42)
    const id = store.selectedId
    const saved = { ...store.selectedModule.layout }
    store.setCanvasSize({ width: 900, height: 600 })
    assert.deepEqual(store.getModuleById(id).layout, saved) // 更新新建尺寸不重写已保存的布局。
  }
})
