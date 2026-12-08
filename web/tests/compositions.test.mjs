import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { instantiateTemplate } from '../src/utils/canvasTemplates.js'
import { getAgentCapabilities, executeAgentTools, captureAgentContext } from '../src/utils/agentTools.js'
import { compositionTypes, normalizeCompositionSettings } from '../src/utils/compositionSchema.js'

function setup(type) {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const id = (type === 'progress-gauge' ? grid.insertDataComposition : grid.insertComponent)(type, { x: 5, y: 10 })
  assert.ok(id)
  return { grid, id, groupId: grid.selectedGroup.id }
}
const part = (grid, id, name) => grid.getModuleById(grid.getGroupById(id).members.find(m => m.part === name).elementId)
const props = module => module.children[0].props
const call = (name, id, patch, suffix = '') => ({ id: name + suffix, name, arguments: { targets: [{ id, patch }] } })

for (const type of compositionTypes) test(`${type} 创建真实基础元素，整体与内部选择、转换和撤销兼容`, () => {
  const { grid, groupId, id } = setup(type)
  assert.ok(grid.modules.every(module => module.children[0].stableKey === 'BasicElement' || (type === 'ranking-list' && module.children[0].stableKey === 'ProgressGauge')))
  grid.selectCanvasModules([])
  grid.selectCanvasModule(id)
  assert.deepEqual(grid.selectedIds, [id])
  grid.enterGroup(groupId, id)
  assert.deepEqual(grid.selectedIds, [id])
  grid.undo(); assert.equal(grid.modules.length, 0)
  grid.redo(); assert.equal(grid.groups[0].composition.type, type)
  grid.selectCanvasModules([])
  const legacy = grid.addComponent(type, { x: 35, y: 40 })
  const count = grid.modules.length
  if (type === 'progress-gauge') {
    assert.equal(grid.convertToComposition(legacy), false)
    assert.equal(grid.getModuleById(legacy).children[0].stableKey, 'ProgressGauge')
    return
  }
  assert.equal(grid.convertToComposition(legacy), true)
  assert.ok(grid.modules.length > count)
  assert.equal(grid.selectedGroup.composition.type, type)
  grid.undo()
  assert.equal(grid.getModuleById(legacy).componentType, type)
})

test('用户头像占位、基本图片与名称编辑反向同步数据，样式互相独立', () => {
  const { grid, groupId } = setup('user-info')
  const avatarId = part(grid, groupId, 'avatar').instanceId
  const nameId = part(grid, groupId, 'name').instanceId
  grid.updateText(nameId, '小王')
  assert.equal(grid.getGroupById(groupId).composition.settings.username, '小王')
  assert.equal(props(part(grid, groupId, 'avatar')).imagePlaceholder, '小')
  assert.equal(grid.updateBasicStyle(avatarId, { imageSource: 'https://example.com/avatar.png' }), true)
  assert.equal(grid.getGroupById(groupId).composition.settings.avatarSource, 'https://example.com/avatar.png')
  grid.updateBasicStyle(nameId, { fontSize: 18, color: '#123456' })
  grid.updateCompositionSettings(groupId, { username: '新名字' })
  assert.equal(props(part(grid, groupId, 'name')).fontSize, 18)
  assert.equal(props(part(grid, groupId, 'name')).color, '#123456')
  grid.updateCompositionLayout(groupId, { direction: 'column' })
  assert.ok(part(grid, groupId, 'name').layout.y > part(grid, groupId, 'avatar').layout.y)
})

test('进度数据联动百分比、说明和填充，自由布局保留轨道与样式，零值不显示填充', () => {
  const { grid, groupId } = setup('progress-gauge')
  const fillId = part(grid, groupId, 'fill').instanceId, trackId = part(grid, groupId, 'track').instanceId
  grid.updateBasicStyle(fillId, { fill: '#f00', borderRadius: 2 })
  grid.updateLayout([{ i: trackId, x: 7, y: 15, w: 12, h: 2 }])
  assert.equal(grid.getGroupById(groupId).composition.layout.mode, 'free')
  grid.updateCompositionSettings(groupId, { value: 25, total: 100, unit: '台' })
  assert.equal(props(part(grid, groupId, 'percentage')).text, '25%')
  assert.equal(props(part(grid, groupId, 'detail')).text, '25 / 100 台')
  assert.equal(part(grid, groupId, 'fill').layout.w, 3)
  assert.equal(part(grid, groupId, 'fill').layout.x, 7)
  assert.equal(props(part(grid, groupId, 'fill')).fill, '#f00')
  const before = JSON.stringify(grid.getCanvasContext())
  assert.equal(grid.updateCompositionSettings(groupId, { total: 0 }), false)
  assert.equal(JSON.stringify(grid.getCanvasContext()), before)
  assert.equal(grid.updateText(part(grid, groupId, 'percentage').instanceId, '99%'), false)
  grid.updateCompositionSettings(groupId, { value: 0 })
  assert.equal(grid.isModuleVisible(fillId), false)
  grid.updateCompositionSettings(groupId, { value: 1000 })
  assert.equal(part(grid, groupId, 'fill').layout.w, 12)
  assert.equal(props(part(grid, groupId, 'percentage')).text, '100%')
})

test('排行榜稳定 ID 排序保留样式，新增行继承模板并同步删除，横排可用', () => {
  const { grid, groupId } = setup('ranking-list')
  const a = part(grid, groupId, 'row:a:label').instanceId
  const b = part(grid, groupId, 'row:b:label').instanceId
  grid.updateBasicStyle(a, { color: '#f00', fontSize: 18 })
  grid.updateCompositionSettings(groupId, { items: [{ id: 'a', label: '一', value: 1 }, { id: 'b', label: '二', value: 100 }, { id: 'new', label: '新增', value: 20 }] })
  assert.equal(part(grid, groupId, 'row:a:label').instanceId, a)
  assert.equal(props(part(grid, groupId, 'row:a:label')).color, '#f00')
  assert.equal(props(part(grid, groupId, 'row:new:label')).fontSize, 18)
  assert.ok(part(grid, groupId, 'row:b:label').layout.y < part(grid, groupId, 'row:a:label').layout.y)
  assert.equal(props(part(grid, groupId, 'row:b:rank')).text, '01')
  assert.equal(grid.getGroupById(groupId).members.some(m => m.part.startsWith('row:c:')), false)
  grid.updateCompositionLayout(groupId, { direction: 'row' })
  assert.ok(part(grid, groupId, 'row:b:label').layout.x < part(grid, groupId, 'row:a:label').layout.x)
  assert.equal(grid.getModuleById(b).instanceId, b)
  grid.updateCompositionSettings(groupId, { items: [] })
  assert.equal(grid.getGroupById(groupId).members.length, 2)
  grid.undo(); assert.ok(part(grid, groupId, 'row:new:label'))
})

for (const type of ['tabs', 'carousel']) test(`${type} 分区可容纳任意元素和子组合，预览切换不污染历史和模板`, () => {
  const { grid, groupId } = setup(type)
  const group = grid.getGroupById(groupId), [first, second] = group.composition.settings.pages
  grid.enterGroup(groupId)
  const textId = grid.insertComponent('text', { x: 6, y: 15 })
  const childId = grid.insertComponent('user-info', { x: 6, y: 18 })
  const childGroup = grid.getElementGroup(childId)
  assert.equal(childGroup.parentId, groupId)
  assert.equal(childGroup.slot, first.id)
  assert.equal(grid.isModuleVisible(textId), true)
  const before = JSON.stringify(grid.exportTemplateDocument()), undoCount = grid.canUndo
  const button = part(grid, groupId, `page:${second.id}:button`)
  grid.handleCompositionClick(button.instanceId, true)
  assert.equal(grid.getCompositionButtonState(button.instanceId), true)
  assert.equal(grid.isModuleVisible(textId), false)
  assert.equal(grid.isModuleVisible(childId), false)
  assert.equal(JSON.stringify(grid.exportTemplateDocument()), before)
  assert.equal(grid.canUndo, undoCount)
  grid.resetCompositionRuntime()
  assert.equal(grid.isModuleVisible(childId), true)
  grid.updateCompositionSettings(groupId, { activeId: second.id })
  grid.undo(); assert.equal(grid.getGroupById(groupId).composition.settings.activeId, first.id)
})

test('分区图片地址反向同步，删除分区后用户额外元素保留为共享成员', () => {
  const { grid, groupId } = setup('tabs')
  const group = grid.getGroupById(groupId), pageId = group.composition.settings.activeId
  const image = part(grid, groupId, `page:${pageId}:image`)
  assert.equal(grid.isModuleVisible(image.instanceId), false)
  grid.updateBasicStyle(image.instanceId, { imageSource: 'https://example.com/background.png' })
  assert.equal(grid.isModuleVisible(image.instanceId), true)
  assert.equal(grid.isModuleVisible(part(grid, groupId, `page:${pageId}:text`).instanceId), false)
  grid.enterGroup(groupId)
  const extra = grid.insertComponent('text', { x: 8, y: 14 })
  const remaining = grid.getGroupById(groupId).composition.settings.pages.filter(p => p.id !== pageId)
  grid.updateCompositionSettings(groupId, { pages: remaining })
  assert.ok(grid.getModuleById(extra))
  assert.equal(grid.getElementGroup(extra).members.find(m => m.elementId === extra).slot, undefined)
  assert.equal(grid.getGroupById(groupId).composition.settings.activeId, remaining[0].id)
})

test('模板定义、布局规则、成员分区和嵌套组合重映射，缺失成员安全降级', () => {
  const { grid, groupId } = setup('tabs')
  grid.enterGroup(groupId)
  grid.insertDataComposition('progress-gauge', { x: 6, y: 15 })
  const saved = grid.exportTemplateDocument(), instantiated = instantiateTemplate(saved)
  assert.equal(instantiated.groups.length, 2)
  assert.ok(instantiated.groups.every(g => g.composition))
  assert.ok(instantiated.groups.every(g => !saved.groups.some(old => old.id === g.id)))
  const parent = instantiated.groups.find(g => !g.parentId), child = instantiated.groups.find(g => g.parentId)
  assert.equal(child.parentId, parent.id)
  assert.equal(child.slot, parent.composition.settings.activeId)
  grid.createPageFromTemplate('组合页面', saved)
  const restored = grid.groups.find(g => g.composition.type === 'progress-gauge')
  grid.removeModule(part(grid, restored.id, 'fill').instanceId)
  assert.equal(grid.getGroupById(restored.id).composition, undefined)
  assert.doesNotThrow(() => grid.exportTemplateDocument())
})

test('AI 组合数据/排列与成员样式工具共同执行，一次撤销，非法数据单目标跳过', () => {
  const { grid, groupId } = setup('progress-gauge')
  const fillId = part(grid, groupId, 'fill').instanceId
  const caps = getAgentCapabilities(grid)
  assert.ok(caps.find(c => c.type === 'composition:progress-gauge').settings_schema.properties.value)
  const before = JSON.stringify(grid.exportTemplateDocument())
  const results = executeAgentTools(grid, [
    call('update_composition_settings', groupId, { value: 80 }),
    call('update_component_style', fillId, { fill: '#ff0000' }),
    call('update_composition_layout', groupId, { mode: 'free' }),
    call('update_composition_settings', groupId, { total: 0 }, '-invalid'),
  ], captureAgentContext(grid).fingerprint)
  assert.ok(results.slice(0, 3).every(r => r.ok))
  assert.equal(results[3].ok, false)
  assert.equal(props(part(grid, groupId, 'percentage')).text, '80%')
  assert.equal(props(part(grid, groupId, 'fill')).fill, '#ff0000')
  grid.undo()
  assert.equal(JSON.stringify(grid.exportTemplateDocument()), before)
})

test('普通背景容器行列布局共用规则，空间不足整批拒绝', () => {
  setActivePinia(createPinia()); const grid = useGridStore()
  const frame = grid.addComponent('region', { x: 2, y: 2 })
  grid.updateLayout([{ i: frame, w: 30, h: 60 }])
  const groupId = grid.getElementGroup(frame).id
  grid.enterGroup(groupId)
  const a = grid.addComponent('text', { x: 3, y: 3 }), b = grid.addComponent('text', { x: 4, y: 5 })
  grid.updateLayout([{ i: a, w: 6, h: 5 }, { i: b, w: 6, h: 5 }])
  assert.equal(grid.updateCompositionLayout(groupId, { mode: 'auto', direction: 'row', gap: 10, padding: 8, align: 'center' }), true)
  assert.ok(grid.getModuleById(b).layout.x > grid.getModuleById(a).layout.x)
  const before = JSON.stringify(grid.getCanvasContext())
  assert.equal(grid.updateCompositionLayout(groupId, { gap: 1000 }), false)
  assert.equal(JSON.stringify(grid.getCanvasContext()), before)
})

test('组合 schema 拒绝重复 ID、空分区、非法地址与无效数值', () => {
  assert.equal(normalizeCompositionSettings('tabs', {}, { pages: [] }), null)
  assert.equal(normalizeCompositionSettings('user-info', {}, { avatarSource: 'javascript:alert(1)' }), null)
  assert.equal(normalizeCompositionSettings('progress-gauge', {}, { value: -1 }), null)
  assert.equal(normalizeCompositionSettings('ranking-list', {}, { items: [{ id: 'a', label: 'a', value: 1 }, { id: 'a', label: 'b', value: 2 }] }), null)
})

test('排行榜显示数量可控，隐藏行仍保留数据与样式', () => {
  const { grid, groupId } = setup('ranking-list')
  grid.updateCompositionSettings(groupId, { visibleCount: 1 })
  assert.equal(grid.getGroupById(groupId).composition.settings.items.length, 5)
  assert.equal(grid.isModuleVisible(part(grid, groupId, 'row:a:label').instanceId), true)
  assert.equal(grid.isModuleVisible(part(grid, groupId, 'row:b:label').instanceId), false)
  grid.updateCompositionSettings(groupId, { visibleCount: 3 })
  assert.equal(grid.isModuleVisible(part(grid, groupId, 'row:b:label').instanceId), true)
})

test('AI 组合布局生成失败时仅跳过该目标，其他有效样式保留', () => {
  const { grid, groupId } = setup('user-info')
  const nameId = part(grid, groupId, 'name').instanceId
  const anchor = grid.getGroupById(groupId).anchorId
  grid.updateLayout([{ i: anchor, w: .5, h: .5 }])
  const results = executeAgentTools(grid, [
    call('update_composition_settings', groupId, { username: '新名字' }),
    call('update_component_style', nameId, { color: '#ff0000' }),
  ], captureAgentContext(grid).fingerprint)
  assert.equal(results[0].ok, false)
  assert.equal(results[1].ok, true)
  assert.equal(props(grid.getModuleById(nameId)).color, '#ff0000')
})

test('同批删除排行榜数据行时，该行前后的独立修改跳过，其他目标正常应用', () => {
  const { grid, groupId } = setup('ranking-list')
  const label = part(grid, groupId, 'row:b:label').instanceId
  const fill = part(grid, groupId, 'row:b:progress').instanceId
  const remaining = grid.getGroupById(groupId).composition.settings.items.filter(item => item.id !== 'b')
  const results = executeAgentTools(grid, [
    call('update_component_style', label, { color: '#ff0000' }),
    call('update_composition_settings', groupId, { items: remaining }),
    call('update_component_style', fill, { progressColor: '#ff0000' }, '-later'),
    call('update_component_style', part(grid, groupId, 'title').instanceId, { color: '#ff0000' }, '-title'),
  ], captureAgentContext(grid).fingerprint)
  assert.equal(results[0].ok, false)
  assert.equal(results[1].ok, true)
  assert.equal(results[2].ok, false)
  assert.equal(results[3].ok, true)
  assert.equal(grid.getModuleById(label), undefined)
  assert.equal(props(part(grid, groupId, 'title')).color, '#ff0000')
  grid.undo(); assert.ok(grid.getModuleById(label))
})
