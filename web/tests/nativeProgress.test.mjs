import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { instantiateTemplate } from '../src/utils/canvasTemplates.js'
import { captureAgentContext, executeAgentTools, getAgentCapabilities } from '../src/utils/agentTools.js'
const setup = () => { setActivePinia(createPinia()); return useGridStore() }

test('菜单插入独立 Element Plus 进度元素，配置和 AI 共用校验、撤销及模板保存', () => {
  const grid = setup(), id = grid.insertComponent('progress-gauge')
  assert.equal(grid.modules.length, 1)
  assert.equal(grid.groups.length, 0)
  assert.equal(grid.getModuleById(id).children[0].stableKey, 'ProgressGauge')
  const capability = getAgentCapabilities(grid).find(c => c.type === 'progress-gauge')
  assert.ok(capability.style_schema.properties.progressColor)
  assert.ok(capability.style_schema.properties.progressType)
  assert.ok(capability.style_schema.properties.customCss)
  const before = JSON.stringify(grid.exportTemplateDocument())
  const result = executeAgentTools(grid, [
    { id: 'data', name: 'update_component_settings', arguments: { targets: [{ id, patch: { value: 30, total: 60 } }] } },
    { id: 'style', name: 'update_component_style', arguments: { targets: [{ id, patch: { progressType: 'circle', progressColor: '#ff0000', trackColor: 'rgba(0,0,0,.2)', strokeWidth: 12, showDetail: false, epFontSize: 18, epTextColor: '#ffffff', customCss: '.el-progress__text { font-weight: 700; }' } }] } },
  ], captureAgentContext(grid).fingerprint)
  assert.ok(result.every(r => r.ok))
  const document = instantiateTemplate(grid.exportTemplateDocument())
  assert.equal(document.modules[0].children[0].props.progressType, 'circle')
  assert.equal(document.modules[0].children[0].props.total, 60)
  assert.equal(grid.updateWidgetSettings(id, { strokeWidth: 0 }), false)
  assert.equal(grid.updateWidgetSettings(id, { progressColor: 'url(javascript:alert(1))' }), false)
  grid.undo(); assert.equal(JSON.stringify(grid.exportTemplateDocument()), before)
})

test('矩形组合可转换为原生基础进度条，保留数据与颜色并可一次撤销', () => {
  const grid = setup()
  grid.insertDataComposition('progress-gauge', { x: 5, y: 10 })
  const group = grid.selectedGroup, fill = group.members.find(m => m.part === 'fill').elementId
  grid.updateBasicStyle(fill, { fill: '#ff0000' })
  grid.updateCompositionSettings(group.id, { value: 15, total: 60, unit: '台' })
  const before = JSON.stringify(grid.exportTemplateDocument())
  const id = grid.convertCompositionToProgress(group.id)
  assert.ok(id)
  assert.equal(grid.modules.length, 1)
  assert.equal(grid.groups.length, 0)
  const props = grid.getModuleById(id).children[0].props
  assert.equal(props.value, 15)
  assert.equal(props.total, 60)
  assert.equal(props.progressColor, '#ff0000')
  assert.doesNotThrow(() => grid.exportTemplateDocument())
  grid.undo(); assert.equal(JSON.stringify(grid.exportTemplateDocument()), before)
  grid.redo(); assert.equal(grid.modules.length, 1)
})

test('转换嵌套进度条保留分区归属，额外成员不被删除', () => {
  const grid = setup()
  grid.insertComponent('tabs')
  const parent = grid.selectedGroup.id
  grid.enterGroup(parent)
  grid.insertDataComposition('progress-gauge', { x: 2, y: 2 })
  const group = grid.selectedGroup
  const native = grid.convertCompositionToProgress(group.id)
  assert.ok(native)
  const owner = grid.getElementGroup(native)
  assert.equal(owner.id, parent)
  assert.equal(owner.members.find(m => m.elementId === native).slot, owner.composition.settings.activeId)
  grid.enterGroup(parent)
  grid.insertDataComposition('progress-gauge', { x: 20, y: 20 })
  const extraGroup = grid.selectedGroup.id
  grid.enterGroup(extraGroup)
  const extra = grid.addComponent('text')
  assert.ok(grid.convertCompositionToProgress(extraGroup))
  assert.ok(grid.getModuleById(extra))
  assert.equal(grid.getGroupById(extraGroup).composition, undefined)
  assert.doesNotThrow(() => grid.exportTemplateDocument())
})
