import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { instantiateTemplate } from '../src/utils/canvasTemplates.js'
import { normalizeGroups } from '../src/utils/canvasGroups.js'
import { getAgentCapabilities, captureAgentContext, executeAgentTools } from '../src/utils/agentTools.js'

const setup = () => { setActivePinia(createPinia()); return useGridStore() }
const member = (grid, group, part) => grid.getModuleById(group.members.find(m => m.part === part).elementId)

test('新指标卡由六个基础元素组成，整体选择、内部编辑与撤销重做保持关系', () => {
  const grid = setup()
  grid.insertComponent('metric-card', { x: 2, y: 3 })
  const group = grid.selectedGroup
  assert.equal(grid.modules.length, 6)
  assert.ok(grid.modules.every(m => m.children[0].stableKey === 'BasicElement'))
  const value = member(grid, group, 'value')
  grid.selectCanvasModules([])
  grid.selectCanvasModule(value.instanceId)
  assert.deepEqual(grid.selectedIds, [value.instanceId])
  grid.enterGroup(group.id, value.instanceId)
  assert.deepEqual(grid.selectedIds, [value.instanceId])
  grid.updateText(value.instanceId, '98,765')
  grid.updateBasicStyle(value.instanceId, { fontSize: 48, fontFamily: 'monospace', fontStyle: 'italic', letterSpacing: 2 })
  assert.equal(value.children[0].props.fontSize, 48)
  assert.equal(member(grid, group, 'unit').children[0].props.fontSize, 14)
  grid.undo(); assert.equal(grid.getModuleById(value.instanceId).children[0].props.fontSize, 32)
  grid.undo(); assert.equal(grid.getModuleById(value.instanceId).children[0].props.text, '1,280')
  grid.undo(); assert.equal(grid.modules.length, 0)
  grid.redo(); assert.equal(grid.modules.length, 6)
  assert.equal(grid.groups[0].members.length, 6)
})

test('切换排列保留内容与样式，模板实例重映射组和成员，损坏组合降级', () => {
  const grid = setup()
  grid.insertComponent('metric-card')
  const group = grid.selectedGroup
  const icon = member(grid, group, 'icon')
  grid.updateBasicStyle(icon.instanceId, { imageSource: 'https://example.com/icon.png', imageFit: 'fill', opacity: .6 })
  assert.equal(grid.arrangeMetricGroup(group.id, 'classic'), true)
  assert.equal(icon.children[0].props.opacity, 0)
  const document = grid.exportTemplateDocument()
  const next = instantiateTemplate(document)
  assert.notEqual(next.groups[0].id, group.id)
  assert.ok(next.groups[0].members.every(m => next.modules.some(el => el.instanceId === m.elementId)))
  assert.equal(next.groups[0].semanticRole, 'metric-composition')
  grid.createPageFromTemplate('组合测试', document)
  const restored = grid.groups[0]
  grid.arrangeMetricGroup(restored.id, 'icon-right')
  const restoredIcon = member(grid, restored, 'icon')
  assert.equal(restoredIcon.children[0].props.opacity, .6)
  assert.equal(restoredIcon.children[0].props.imageSource, 'https://example.com/icon.png')
  const partial = normalizeGroups(grid.groups, grid.modules.filter(m => m.instanceId !== restoredIcon.instanceId))
  assert.equal(partial[0].semanticRole, undefined)
})

test('旧指标卡按原位置转换，保留字体背景和父组合，转换可撤销', () => {
  const grid = setup()
  const id = grid.addComponent('metric-card', { x: 3, y: 4 })
  grid.updateWidgetSettings(id, { title: '访问量', value: '12345', unit: '次', valueFontFamily: 'monospace', valueFontSize: 45, backgroundColor: '#123456' })
  const sibling = grid.addComponent('text')
  grid.selectModules([id, sibling]); const parentId = grid.groupSelection()
  assert.equal(grid.convertMetricCard(id), true)
  const group = grid.selectedGroup
  assert.equal(group.parentId, parentId)
  assert.equal(member(grid, group, 'value').children[0].props.fontSize, 45)
  assert.equal(member(grid, group, 'background').children[0].props.fill, '#123456')
  assert.equal(member(grid, group, 'background').layout.x, 3)
  assert.doesNotThrow(() => grid.exportTemplateDocument())
  grid.undo()
  assert.equal(grid.modules.length, 2)
  assert.equal(grid.modules[0].componentType, 'metric-card')
})

test('基础图片和文本向 AI 暴露同一套校验能力', () => {
  const grid = setup()
  grid.insertComponent('metric-card')
  const caps = getAgentCapabilities(grid)
  assert.ok(caps.find(c => c.type === 'image').style_schema.properties.imageSource)
  assert.ok(caps.find(c => c.type === 'text').style_schema.properties.fontFamily)
  const icon = member(grid, grid.selectedGroup, 'icon')
  assert.equal(grid.updateBasicStyle(icon.instanceId, { imageSource: 'javascript:alert(1)' }), false)
  assert.equal(grid.updateBasicStyle(icon.instanceId, { imageFit: 'contain', imageSource: 'https://example.com/asset.png' }), true)
  assert.equal(grid.getCanvasContext().groups[0].members.find(m => m.part === 'icon').elementId, icon.instanceId)
})


test('AI 使用真实成员 ID 更新内容、图片和独立样式，结果可整体撤销', () => {
  const grid = setup()
  grid.insertComponent('metric-card')
  const group = grid.selectedGroup
  const value = member(grid, group, 'value'), icon = member(grid, group, 'icon')
  const before = JSON.stringify(grid.modules)
  const results = executeAgentTools(grid, [
    { id: 'value-content', name: 'update_component_settings', arguments: { targets: [{ id: value.instanceId, patch: { text: '98,765' } }] } },
    { id: 'value-style', name: 'update_component_style', arguments: { targets: [{ id: value.instanceId, patch: { color: '#ffffff', fontSize: 28 } }] } },
    { id: 'icon', name: 'update_component_style', arguments: { targets: [{ id: icon.instanceId, patch: { imageSource: 'https://example.com/icon.png', imageFit: 'contain' } }] } },
  ], captureAgentContext(grid).fingerprint)
  assert.ok(results.every(result => result.ok))
  assert.equal(value.children[0].props.text, '98,765')
  assert.equal(icon.children[0].props.imageSource, 'https://example.com/icon.png')
  grid.undo()
  assert.equal(JSON.stringify(grid.modules), before)
})
