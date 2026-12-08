import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { useProjectStore } from '../src/stores/projectStore.js'
import { normalizeGroups, layoutCorners, pointInLayout } from '../src/utils/canvasGroups.js'

function setup() { setActivePinia(createPinia()); return useGridStore() }
function frame(grid, x = 0) {
  const id = grid.addComponent('region', { x, y: 10 })
  grid.updateLayout([{ i: id, w: 20, h: 60 }])
  return { id, group: grid.getElementGroup(id) }
}

test('组合关系保留，点击成员只选一个，框选按实际命中选择，模块入口可整体选择', () => {
  const grid = setup()
  const a = grid.addComponent('text', { x: 1, y: 1 })
  grid.updateText(a, '销售趋势')
  const b = grid.addComponent('trend-chart', { x: 1, y: 12 })
  const original = JSON.stringify(grid.modules)
  grid.selectModules([a, b])
  const groupId = grid.groupSelection()
  assert.equal(grid.selectedGroup.name, '销售趋势')
  assert.equal(JSON.stringify(grid.modules), original)
  grid.selectCanvasModule(a)
  assert.deepEqual(grid.selectedIds, [a])
  grid.enterGroup(groupId, b)
  assert.deepEqual(grid.selectedIds, [b])
  grid.selectCanvasModule(a)
  assert.deepEqual(grid.selectedIds, [a])
  grid.exitGroup()
  assert.equal(grid.selectedGroup.id, groupId)
  grid.toggleCanvasModule(a)
  assert.deepEqual(grid.selectedIds, [b])
  grid.toggleCanvasModule(b)
  assert.deepEqual(grid.selectedIds, [])
  grid.selectGroup(groupId)
  grid.ungroup()
  assert.equal(grid.groups.length, 0)
  grid.undo()
  assert.equal(grid.groups[0].id, groupId)
  grid.redo()
  assert.equal(grid.groups.length, 0)
})

test('拖入按实际落点加入最小模块，空白位置保持独立，点击添加遵循内部编辑范围', () => {
  const grid = setup()
  const { group } = frame(grid)
  const chart = grid.addComponent('trend-chart', { x: 1, y: 15 })
  assert.equal(grid.getElementGroup(chart).id, group.id)
  assert.deepEqual(grid.selectedIds, [chart])
  const independent = grid.addComponent('text', { x: 40, y: 80 })
  assert.equal(grid.getElementGroup(independent), undefined)
  grid.enterGroup(group.id, chart)
  const clickAdded = grid.addComponent('user-info')
  assert.equal(grid.getElementGroup(clickAdded).id, group.id)
  assert.equal(grid.selectedId, clickAdded)
  assert.equal(grid.activeGroupId, group.id)
  assert.ok(grid.getModuleById(clickAdded).layout.y >= 10)
  const small = frame(grid, 2)
  grid.updateLayout([{ i: small.id, w: 8, h: 12 }])
  // 新区域在旧模块内部时只是普通成员，不会产生隐式嵌套组合。
  assert.equal(grid.getElementGroup(small.id).id, group.id)
})

test('归属只在拖动结束时更新，同一事务撤销移动和关系，移出及切换模块不留悬挂引用', () => {
  const grid = setup()
  const left = frame(grid)
  const right = frame(grid, 35)
  const id = grid.addComponent('user-info', { x: 2, y: 20 })
  grid.enterGroup(left.group.id, id)
  const before = { ...grid.getModuleById(id).layout }
  grid.beginEdit()
  grid.updateLayout([{ i: id, x: 37 }])
  grid.previewComponentMove([id])
  assert.equal(grid.groupDropTargetId, right.group.id)
  assert.equal(grid.getElementGroup(id).id, left.group.id)
  grid.finishComponentMove([id])
  grid.commitEdit()
  assert.equal(grid.getElementGroup(id).id, right.group.id)
  grid.undo()
  assert.equal(grid.getElementGroup(id).id, left.group.id)
  assert.deepEqual(grid.getModuleById(id).layout, before)
  grid.redo()
  assert.equal(grid.getElementGroup(id).id, right.group.id)
  grid.enterGroup(right.group.id, id)
  grid.beginEdit()
  grid.updateLayout([{ i: id, y: 80 }])
  grid.finishComponentMove([id])
  grid.commitEdit()
  assert.equal(grid.getElementGroup(id), undefined)
  grid.undo()
  assert.equal(grid.getElementGroup(id).id, right.group.id)
  grid.detachMember(id)
  assert.equal(grid.getElementGroup(id), undefined)
  grid.undo()
  assert.equal(grid.getElementGroup(id).id, right.group.id)
  grid.removeModule(right.id)
  assert.equal(grid.getElementGroup(id).anchorId, null)
  grid.removeModule(id)
  assert.equal(grid.getGroupById(right.group.id), undefined)
})

test('所有布局自动分组，页面背景独立，关系与职责进入上下文且可撤销', () => {
  const grid = setup()
  grid.createPageFromLayout('analysis-workbench')
  assert.equal(grid.getChildGroups('').length, 6)
  assert.equal(grid.groups.length, 8)
  for (const module of grid.modules) {
    const group = grid.getElementGroup(module.instanceId)
    if (module.semanticRole === 'page-background') assert.equal(group, undefined)
    else assert.ok(group)
    if (module.layoutSectionId) assert.equal(grid.getGroupPath(group.id)[0].anchorId, module.layoutSectionId)
  }
  const group = grid.groups[1]
  const memberId = group.members[1].elementId
  grid.renameGroup(group.id, '自定义模块')
  grid.setMemberRole(memberId, 'content')
  const context = grid.getCanvasContext()
  assert.equal(context.groups.find(g => g.id === group.id).name, '自定义模块')
  context.groups[0].members.length = 0
  assert.ok(grid.groups[0].members.length)
  assert.equal(grid.setMemberRole(memberId, 'invalid'), false)
  grid.undo()
  assert.equal(grid.getElementGroup(memberId).members.find(m => m.elementId === memberId).role, 'title')
  const oldPage = useProjectStore().activePage.id
  grid.enterGroup(group.id, memberId)
  useProjectStore().addPage('新页')
  assert.equal(grid.activeGroupId, '')
  assert.deepEqual(grid.groups, [])
  useProjectStore().switchPage(oldPage)
  assert.equal(grid.getChildGroups('').length, 6)
  assert.equal(grid.groups.length, 8)
})

test('旧页面按布局标记迁移，显式取消组合后不重新分组；坏关系清理、成员唯一', () => {
  const grid = setup()
  grid.createPageFromLayout('six-panels')
  const migrated = normalizeGroups(undefined, grid.modules, true)
  assert.equal(migrated.length, 7)
  const member = migrated[1].members[1].elementId
  const cleaned = normalizeGroups([
    null, { id: 'a', name: 'A', members: [{ elementId: member, role: 'invalid' }, { elementId: 'missing' }] },
    { id: 'b', name: 'B', members: [{ elementId: member, role: 'content' }] },
    { id: 'c', name: 'C', members: [{ elementId: grid.modules[0].instanceId }] },
  ], grid.modules)
  assert.equal(cleaned.length, 1)
  assert.equal(cleaned[0].members[0].role, 'title')
  assert.deepEqual(normalizeGroups([], grid.modules), [])
})

test('没有背景框的自由组合拖出成员按开始范围判断，不随实时包围框扩大而失效', () => {
  const grid = setup()
  const a = grid.addComponent('user-info', { x: 1, y: 1 })
  const b = grid.addComponent('text', { x: 2, y: 12 })
  grid.selectModules([a, b])
  const groupId = grid.groupSelection()
  grid.enterGroup(groupId, a)
  grid.beginEdit()
  grid.updateLayout([{ i: a, x: 45, y: 70 }])
  grid.finishComponentMove([a])
  grid.commitEdit()
  assert.equal(grid.getElementGroup(a), undefined)
  assert.equal(grid.getElementGroup(b).id, groupId)
  grid.undo()
  assert.equal(grid.getElementGroup(a).id, groupId)
  assert.equal(grid.getModuleById(a).layout.x, 1)
})

test('再次组合保留子模块，选择和进入按层级进行，取消外层只提升直属内容', () => {
  const grid = setup()
  const a = grid.addComponent('text', { x: 1, y: 10 })
  const b = grid.addComponent('user-info', { x: 1, y: 30 })
  grid.selectModules([a, b])
  const left = grid.groupSelection()
  const c = grid.addComponent('text', { x: 35, y: 10 })
  const d = grid.addComponent('user-info', { x: 35, y: 30 })
  grid.selectModules([c, d])
  const right = grid.groupSelection()
  grid.selectModules([a, b, c, d])
  const outer = grid.groupSelection()
  assert.equal(grid.groups.length, 3)
  assert.deepEqual(grid.getChildGroups(outer).map(group => group.id), [left, right])
  assert.equal(grid.getGroupById(outer).members.length, 0)
  grid.selectCanvasModule(a)
  assert.deepEqual(grid.selectedIds, [a])
  assert.equal(grid.getElementGroup(a).id, left)
  grid.selectGroup(outer)
  assert.equal(grid.selectedGroup.id, outer)
  grid.enterGroup(outer, a)
  assert.equal(grid.activeGroupId, outer)
  assert.equal(grid.selectedGroup.id, left)
  assert.deepEqual(grid.selectedIds, [a, b])
  grid.enterGroup(left, a)
  assert.deepEqual(grid.selectedIds, [a])
  assert.deepEqual(grid.getCanvasContext().groupPath.map(g => g.id), [outer, left])
  grid.exitGroup()
  assert.equal(grid.activeGroupId, outer)
  assert.equal(grid.selectedGroup.id, left)
  grid.exitGroup()
  assert.equal(grid.activeGroupId, '')
  assert.equal(grid.selectedGroup.id, outer)
  assert.equal(grid.groupSelection(), null) // 不给单个已选组合反复套壳。
  grid.ungroup(outer)
  assert.equal(grid.groups.length, 2)
  assert.equal(grid.getGroupById(left).parentId, undefined)
  grid.undo()
  assert.equal(grid.getGroupById(left).parentId, outer)
  grid.ungroup(left)
  assert.equal(grid.getElementGroup(a).id, outer)
  assert.ok(grid.getGroupById(right))
  grid.undo()
  grid.enterGroup(left, a)
  grid.detachMember(a)
  assert.equal(grid.getElementGroup(a).id, outer)
  grid.undo()
  grid.detachGroup(left)
  assert.equal(grid.getGroupById(left).parentId, undefined)
  assert.equal(grid.getGroupById(right).parentId, outer)
})

test('父子关系清理循环、缺失父引用和空节点，保留仅包含子模块的父节点', () => {
  const grid = setup()
  const a = grid.addComponent('text')
  const b = grid.addComponent('text')
  const groups = normalizeGroups([
    { id: 'parent', name: '父', members: [] },
    { id: 'child', parentId: 'parent', members: [{ elementId: a }] },
    { id: 'cycle-a', parentId: 'cycle-b', members: [{ elementId: b }] },
    { id: 'cycle-b', parentId: 'cycle-a', members: [] },
    { id: 'empty', parentId: 'missing', members: [] },
  ], grid.modules)
  grid.groups = groups
  assert.deepEqual(grid.getGroupElementIds('parent'), [a])
  assert.deepEqual(grid.getGroupElementIds('cycle-a'), [b])
  assert.ok(!groups.some(group => group.id === 'empty'))
  assert.ok(!grid.getGroupPath('cycle-a').some(group => group.id === 'cycle-b'))
  grid.removeModule(a)
  assert.equal(grid.getGroupById('parent'), undefined)
  assert.equal(grid.getGroupById('child'), undefined)
})

test('组合变换整批拒绝越界、锁定或非法坐标，旋转边框按像素比例判断落点', () => {
  const grid = setup()
  grid.setCanvasSize({ width: 1200, height: 800 })
  const a = grid.addComponent('text', { x: 10, y: 20 })
  const b = grid.addComponent('user-info', { x: 30, y: 40 })
  const before = JSON.stringify(grid.modules)
  assert.equal(grid.updateGroupLayout([{ i: a, x: 12 }, { i: b, x: 59 }]), false)
  assert.equal(grid.updateGroupLayout([{ i: a, rotation: NaN }]), false)
  assert.equal(JSON.stringify(grid.modules), before)
  grid.getModuleById(b).layout.resizable = false
  assert.equal(grid.updateGroupLayout([{ i: a, x: 12 }, { i: b, w: 20 }]), false)
  assert.equal(grid.getModuleById(a).layout.x, 10)
  const layout = { x: 20, y: 30, w: 12, h: 10, rotation: 90 }
  const size = { width: 1200, height: 800 }
  const corners = layoutCorners(layout, size)
  assert.ok(Math.abs(Math.min(...corners.map(p => p.x)) - 24) < 1e-8)
  assert.equal(pointInLayout({ x: 26, y: 23 }, layout, size), true)
  assert.equal(pointInLayout({ x: 21, y: 35 }, layout, size), false)
})

test('子模块成员拖到父模块时有高亮并保留职责，拖出整个父模块则成为独立组件', () => {
  for (const destination of ['parent', 'page']) {
    const grid = setup()
    const a = grid.addComponent('user-info', { x: 2, y: 10 })
    const b = grid.addComponent('text', { x: 2, y: 20 })
    grid.selectModules([a, b])
    const inner = grid.groupSelection()
    const c = grid.addComponent('text', { x: 35, y: 50 })
    grid.selectModules([a, b, c])
    const outer = grid.groupSelection()
    grid.setMemberRole(a, 'decoration')
    grid.enterGroup(inner, a)
    grid.beginEdit()
    grid.updateLayout([{ i: a, x: destination === 'parent' ? 24 : 50, y: destination === 'parent' ? 35 : 85 }])
    grid.previewComponentMove([a])
    assert.equal(grid.groupDropTargetId, destination === 'parent' ? outer : '')
    grid.finishComponentMove([a])
    grid.commitEdit()
    assert.equal(grid.getElementGroup(a)?.id, destination === 'parent' ? outer : undefined)
    if (destination === 'parent') assert.equal(grid.getElementGroup(a).members.find(m => m.elementId === a).role, 'decoration')
    grid.undo()
    assert.equal(grid.getElementGroup(a).id, inner)
    assert.equal(grid.getModuleById(a).layout.x, 2)
  }
})
