import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { useProjectStore } from '../src/stores/projectStore.js'
import { screenLayouts } from '../src/components/editor/layouts/catalog.js'
import { componentCatalog } from '../src/components/widgets/catalog.js'
import { validateTemplateDocument } from '../src/utils/canvasTemplates.js'

test('全部预设布局保存并应用模板，保持独立页面、分组和内容', () => {
  setActivePinia(createPinia())
  const grid = useGridStore(), projects = useProjectStore()
  for (const layout of screenLayouts) {
    grid.createPageFromLayout(layout.id)
    const originalPage = projects.activePage
    const original = JSON.stringify(originalPage)
    const doc = grid.exportTemplateDocument()
    const sourceIds = new Set(doc.modules.map(m => m.instanceId))
    const count = projects.activeProject.pages.length
    grid.createPageFromTemplate(layout.name, doc)
    assert.equal(projects.activeProject.pages.length, count + 1)
    assert.notEqual(projects.activePage.id, originalPage.id)
    assert.equal(grid.modules.length, doc.modules.length)
    assert.ok(grid.modules.every(m => !sourceIds.has(m.instanceId)))
    assert.ok(grid.groups.every(g => g.members.every(member => grid.getModuleById(member.elementId))))
    assert.equal(JSON.stringify(originalPage), original)
    assert.equal(grid.canUndo, false)
    assert.deepEqual(grid.modules.map(m => m.children[0].props), doc.modules.map(m => m.children[0].props))
  }
})

test('所有菜单组件均能保存为模板，无效模板在创建页面前拒绝', () => {
  setActivePinia(createPinia())
  const grid = useGridStore(), projects = useProjectStore()
  for (const definition of componentCatalog) grid.addComponent(definition.type)
  assert.equal(grid.exportTemplateDocument().modules.length, componentCatalog.length)
  const doc = grid.exportTemplateDocument(), count = projects.activeProject.pages.length
  doc.modules[0].children[0].stableKey = 'MaliciousRenderer'
  assert.throws(() => grid.createPageFromTemplate('错误模板', doc), /渲染器/)
  assert.equal(projects.activeProject.pages.length, count)
  assert.throws(() => validateTemplateDocument('{"version":1,"modules":[],"groups":[],"__proto__":{}}'), /不安全/)
})
