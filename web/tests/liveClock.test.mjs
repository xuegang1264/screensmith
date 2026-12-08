import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { formatLocalDateTime, startLiveClock } from '../src/utils/liveClock.js'
import { useGridStore } from '../src/stores/gridStore.js'
import { captureAgentContext, executeAgentTools, getAgentCapabilities } from '../src/utils/agentTools.js'

test('时钟本地年月日时分秒补零，跨天和跨年由真实时间计算', () => {
  assert.equal(formatLocalDateTime(new Date(2026, 0, 2, 3, 4, 5)), '2026-01-02 03:04:05')
  assert.equal(formatLocalDateTime(new Date(2026, 11, 31, 23, 59, 60)), '2027-01-01 00:00:00')
})

test('走字对齐整秒，后台延迟或设备时间调整后读真实时钟，停止后不再更新', () => {
  let timestamp = 1750, id = 0
  const tasks = new Map(), values = []
  const clock = startLiveClock(value => values.push(value), {
    now: () => timestamp,
    schedule: (callback, delay) => { const key = ++id; tasks.set(key, { callback, delay }); return key },
    cancel: key => tasks.delete(key),
  })
  assert.deepEqual(values, [1750])
  assert.equal(tasks.values().next().value.delay, 250)
  const tick = tasks.values().next().value.callback
  timestamp = 8500 // 模拟后台挂起后恢复，不能简单累加一秒。
  tick()
  assert.deepEqual(values, [1750, 8500])
  assert.equal(tasks.size, 1)
  assert.equal(tasks.values().next().value.delay, 500)
  timestamp = 1000 // 设备时钟回拨后立即刷新。
  clock.refresh()
  assert.equal(values.at(-1), 1000)
  assert.equal(tasks.size, 1)
  const pending = tasks.values().next().value.callback
  clock.stop()
  assert.equal(tasks.size, 0)
  pending()
  clock.refresh()
  assert.deepEqual(values, [1750, 8500, 1000])
})

test('实时时钟支持AI新增、独立图标文字样式、撤销及模板恢复，不保存当前时间', () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const result = executeAgentTools(grid, [{ id: 'clock-add', name: 'add_component', arguments: { targets: [{ id: 'clock', patch: {
    componentType: 'live-clock', layout: { x: 0, y: 0, w: 20, h: 8 },
    style: { iconSize: 28, iconColor: '#abcdef', textColor: '#123456', fontSize: 24 },
  } }] } }], captureAgentContext(grid).fingerprint)[0]
  assert.ok(result.ok, result.message)
  const id = result.items[0].created_ids[0]
  const module = grid.getModuleById(id)
  assert.equal(module.children[0].stableKey, 'LiveClock')
  assert.equal(module.children[0].props.iconSize, 28)
  const capability = getAgentCapabilities(grid).find(item => item.type === 'live-clock')
  assert.ok(capability.style_schema.properties.iconSource)
  assert.ok(!Object.hasOwn(capability.settings_schema.properties, 'timestamp'))
  const doc = grid.exportTemplateDocument()
  assert.ok(!Object.hasOwn(doc.modules[0].children[0].props, 'timestamp'))
  assert.equal(grid.updateWidgetSettings(id, { timestamp: 0 }), false)
  assert.equal(grid.updateWidgetSettings(id, { iconSize: 1000 }), false)
  assert.equal(grid.updateWidgetSettings(id, { fontSize: 30 }), true)
  grid.undo()
  assert.equal(grid.getModuleById(id).children[0].props.fontSize, 24)
  assert.ok(grid.createPageFromTemplate('时钟模板', doc))
  assert.equal(grid.modules[0].children[0].props.textColor, '#123456')
})
