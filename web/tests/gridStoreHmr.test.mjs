import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { acceptHMRUpdate, createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'

// 用实际 store 源码模拟新增 Vue 组件前，仅知道基础组件的旧版本。
const storeUrl = new URL('../src/stores/gridStore.js', import.meta.url)
const oldSource = fs.readFileSync(storeUrl, 'utf8')
  .replace('import { componentCatalog,', 'import { basicComponents as componentCatalog,')
  .replace(/from\s+(['"])(\.[^'"]+)\1/g, (_, quote, specifier) => `from '${new URL(specifier, storeUrl).href}'`)
  .replace("from 'pinia'", `from '${import.meta.resolve('pinia')}'`)
  .replace("from 'vue'", `from '${import.meta.resolve('vue')}'`)
const { useGridStore: useOldStore } = await import('data:text/javascript;base64,' + Buffer.from(oldSource).toString('base64'))

test('保留旧 Pinia 实例时旧添加动作会拒绝自定义组件，HMR 后点击和拖入恢复且原内容保留', () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const existingStore = useOldStore()
  const rectangle = existingStore.addComponent('rectangle')
  assert.equal(existingStore.addComponent('metric-card'), null)
  // 单纯重新导入新定义，Pinia 依然返回存活的旧 store。
  assert.equal(useGridStore(), existingStore)
  assert.equal(useGridStore().addComponent('metric-card'), null)

  const hot = { data: { pinia }, invalidate() { throw new Error('不应整页刷新') } }
  acceptHMRUpdate(useOldStore, hot)({ useGridStore })
  const metric = existingStore.addComponent('metric-card')
  assert.ok(metric)
  assert.equal(existingStore.getModuleById(metric).children[0].stableKey, 'MetricCard')
  existingStore.startComponentDrag('trend-chart')
  assert.equal(existingStore.draggingType, 'trend-chart')
  const chart = existingStore.addComponent('trend-chart', { x: 20, y: 30 })
  assert.ok(chart)
  assert.equal(existingStore.getModuleById(chart).layout.x, 20)
  assert.ok(existingStore.getModuleById(rectangle))
})
