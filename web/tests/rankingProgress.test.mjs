import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { createComponentModule } from '../src/components/widgets/catalog.js'
import { instantiateTemplate } from '../src/utils/canvasTemplates.js'
import { captureAgentContext, executeAgentTools } from '../src/utils/agentTools.js'

function setup() {
  setActivePinia(createPinia())
  const grid = useGridStore()
  grid.insertComponent('ranking-list', { x: 5, y: 10 })
  return { grid, groupId: grid.selectedGroup.id }
}
const member = (grid, id, part) => grid.getModuleById(grid.getGroupById(id).members.find(m => m.part === part).elementId)
const props = module => module.children[0].props
function legacyDocument(grid, id) {
  const doc = grid.exportTemplateDocument(), group = doc.groups.find(g => g.id === id)
  group.composition.version = 1
  for (const item of group.composition.settings.items) {
    const part = `row:${item.id}:progress`, entry = group.members.find(m => m.part === part)
    const native = doc.modules.find(m => m.instanceId === entry.elementId)
    const track = createComponentModule('rectangle', native.layout, 1)
    track.layout = { ...native.layout }
    Object.assign(props(track), { fill: '#123456', borderRadius: 3 })
    const fill = createComponentModule('rectangle', native.layout, 1)
    fill.layout = { ...native.layout, w: native.layout.w / 2 }
    Object.assign(props(fill), { fill: '#ff0000', borderRadius: 3 })
    doc.modules = doc.modules.filter(m => m.instanceId !== native.instanceId)
    doc.modules.push(track, fill)
    group.members = group.members.filter(m => m !== entry)
    group.members.push({ elementId: track.instanceId, part: `row:${item.id}:track`, role: 'decoration' }, { elementId: fill.instanceId, part: `row:${item.id}:fill`, role: 'decoration' })
  }
  return doc
}

test('TOP5 每行使用一个原生基础进度条，比例、零值及排序保留样式和布局', () => {
  const { grid, groupId } = setup()
  const group = grid.getGroupById(groupId)
  assert.equal(group.composition.version, 2)
  assert.equal(group.composition.settings.items.length, 5)
  assert.equal(group.members.filter(m => m.part?.endsWith(':progress')).length, 5)
  assert.equal(group.members.some(m => m.part?.match(/^row:.*:(track|fill)$/)), false)
  const native = member(grid, groupId, 'row:a:progress'), id = native.instanceId
  assert.equal(native.componentType, 'progress-gauge')
  assert.equal(props(native).compact, true)
  assert.equal(props(native).showText, false)
  grid.updateWidgetSettings(id, { progressColor: '#ff0000', trackColor: '#123456', strokeWidth: 6 })
  grid.updateLayout([{ i: id, x: 8, y: 18, w: 10, h: 2 }])
  grid.updateCompositionSettings(groupId, { items: [{ id: 'a', label: 'A', value: 25 }, { id: 'b', label: 'B', value: 100 }, { id: 'zero', label: '零', value: 0 }] })
  assert.equal(member(grid, groupId, 'row:a:progress').instanceId, id)
  assert.equal(props(grid.getModuleById(id)).total, 100)
  assert.equal(props(grid.getModuleById(id)).value, 25)
  assert.equal(props(grid.getModuleById(id)).progressColor, '#ff0000')
  assert.equal(grid.getModuleById(id).layout.x, 8)
  assert.equal(grid.getModuleById(id).layout.w, 10)
  const zero = member(grid, groupId, 'row:zero:progress')
  assert.equal(props(zero).value, 0)
  assert.equal(grid.isModuleVisible(zero.instanceId), true) // 零值仍有轨道。
  assert.equal(props(zero).progressColor, '#ff0000') // 新行继承模板样式。
  grid.updateCompositionLayout(groupId, { mode: 'auto' })
  assert.ok(member(grid, groupId, 'row:b:progress').layout.y < member(grid, groupId, 'row:a:progress').layout.y)
})

test('进度数据由排行绑定，手工和 AI 不能覆盖比例，但样式修改继续成功', () => {
  const { grid, groupId } = setup(), id = member(grid, groupId, 'row:a:progress').instanceId
  assert.equal(grid.updateWidgetSettings(id, { value: 20 }), false)
  assert.equal(grid.updateWidgetSettings(id, { total: 9999 }), false)
  const results = executeAgentTools(grid, [
    { id: 'invalid', name: 'update_component_settings', arguments: { targets: [{ id, patch: { value: 20 } }] } },
    { id: 'style', name: 'update_component_style', arguments: { targets: [{ id, patch: { progressColor: '#ff0000', strokeWidth: 6 } }] } },
  ], captureAgentContext(grid).fingerprint)
  assert.equal(results[0].ok, false)
  assert.equal(results[1].ok, true)
  assert.equal(props(grid.getModuleById(id)).progressColor, '#ff0000')
  const template = instantiateTemplate(grid.exportTemplateDocument())
  const restored = template.groups.find(g => g.composition?.type === 'ranking-list')
  assert.equal(restored.composition.version, 2)
  assert.ok(restored.members.filter(m => m.part?.endsWith(':progress')).every(m => template.modules.find(el => el.instanceId === m.elementId)?.componentType === 'progress-gauge'))
})

test('旧矩形排行榜显式升级保留位置和颜色，一次撤销恢复旧结构', () => {
  const { grid, groupId } = setup()
  grid.createPageFromTemplate('旧排行榜', legacyDocument(grid, groupId))
  const oldId = grid.groups[0].id
  grid.selectGroup(oldId)
  const oldTrack = member(grid, oldId, 'row:a:track'), before = JSON.stringify(grid.exportTemplateDocument())
  const layout = { ...oldTrack.layout }
  assert.equal(grid.getGroupById(oldId).composition.version, 1)
  assert.equal(grid.upgradeRankingProgress(oldId), true)
  const native = member(grid, oldId, 'row:a:progress')
  assert.equal(props(native).trackColor, '#123456')
  assert.equal(props(native).progressColor, '#ff0000')
  assert.deepEqual(native.layout, layout)
  assert.equal(grid.getGroupById(oldId).members.some(m => m.part?.endsWith(':track') || m.part?.endsWith(':fill')), false)
  assert.doesNotThrow(() => grid.exportTemplateDocument())
  grid.undo(); assert.equal(JSON.stringify(grid.exportTemplateDocument()), before)
  grid.redo(); assert.equal(grid.getGroupById(oldId).composition.version, 2)
})
