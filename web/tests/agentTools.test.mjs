import test from 'node:test'
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { useProjectStore } from '../src/stores/projectStore.js'
import { captureAgentContext, executeAgentTools, getAgentCapabilities, runAgentTurn } from '../src/utils/agentTools.js'
import { authState } from '../src/utils/auth.js'

const call = (name, id, patch, callId = name) => ({ id: callId, name, arguments: { targets: [{ id, patch }] } })
const setup = () => { setActivePinia(createPinia()); return useGridStore() }

test('新模板按当前账号检索；参考只返回摘要，套用复制到空页且可撤销', async () => {
  const grid = setup()
  const originalId = grid.addComponent('text')
  const document = grid.exportTemplateDocument()
  const original = JSON.stringify(document)
  grid.undo()
  const id = crypto.randomUUID().replaceAll('-', '')
  const template = { id, name: '水墨园区', canvas_json: document }
  const previousFetch = globalThis.fetch, previousToken = authState.token
  const notices = []
  let token, step = 0
  authState.token = 'private-test-token'
  const json = body => ({ ok: true, json: async () => body })
  globalThis.fetch = async (path, options) => {
    if (path.startsWith('/api/templates')) {
      assert.equal(options.headers.Authorization, 'Bearer private-test-token')
      if (path.includes('?')) {
        assert.equal(new URL(path, 'http://test').searchParams.get('q'), '园区')
        return json({ templates: [{ id, name: template.name, description: '浅色', tags: ['水墨'] }] })
      }
      assert.equal(path, `/api/templates/${id}`)
      return json(template)
    }
    const body = JSON.parse(options.body)
    assert.ok(!options.body.includes('private-test-token'))
    token ||= body.context_token
    const pending = toolCall => json({ status: 'awaiting_tools', session_id: 'new-resource-test', context_token: token, batch_id: 'batch' + step, tool_calls: [toolCall] })
    step++
    if (step === 1) return pending({ name: 'search_templates', id: 'search', arguments: { query: '园区' } })
    if (step === 2) return pending({ name: 'get_template', id: 'detail', arguments: { id: body.results[0].resource.templates[0].id } })
    if (step === 3) {
      assert.equal(grid.modules.length, 0)
      assert.equal(body.canvas_context, undefined)
      assert.equal(body.results[0].resource.elements[0].type, 'text')
      assert.ok(!options.body.includes(originalId))
      return pending(call('apply_template', id, {}))
    }
    assert.equal(body.results[0].ok, true)
    assert.notEqual(body.results[0].items[0].created_ids[0], originalId)
    return json({ status: 'completed', context_token: token, reply: '完成' })
  }
  try {
    await runAgentTurn({ grid, messages: [{ role: 'user', content: '基于园区模板做一版' }], onEvent: event => notices.push(event) })
    assert.equal(grid.modules.length, 1)
    assert.ok(notices.some(event => event.message?.includes('水墨园区')))
    assert.equal(executeAgentTools(grid, [call('apply_template', id, {})], captureAgentContext(grid).fingerprint, [], template)[0].ok, false)
    assert.equal(JSON.stringify(document), original)
    grid.undo(); assert.equal(grid.modules.length, 0)
  } finally { globalThis.fetch = previousFetch; authState.token = previousToken }
})

test('继续携带原图任务引用，明确回传未完成状态；上传新图开启新任务', async () => {
  const grid = setup(), context = grid.getCanvasContext()
  const taskContext = { id: 'drawing-memory', pageId: context.pageId, projectId: context.projectId }
  const originalFetch = globalThis.fetch
  let requests = 0
  const states = []
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body)
    requests++
    if (requests === 1) {
      assert.equal(body.task_id, taskContext.id)
      assert.equal(body.continue_task, true)
      assert.deepEqual(body.images, [])
    } else {
      assert.equal(body.task_id, undefined)
      assert.equal(body.continue_task, undefined)
      assert.equal(body.images.length, 1)
    }
    return { ok: true, json: async () => ({ context_token: body.context_token, task_id: 'new-task', task_status: 'blocked',
      status: 'completed', reply: '内容尚未完成' }) }
  }
  try {
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '请你继续' }], taskContext, onTaskState: state => states.push(state) }), '内容尚未完成')
    assert.deepEqual(states[0], { id: 'new-task', status: 'blocked', pageId: context.pageId, projectId: context.projectId })
    await runAgentTurn({ grid, messages: [{ role: 'user', content: '按新图还原' }], images: [{ name: '新图', data_url: 'data:image/png;base64,test' }], taskContext })
  } finally { globalThis.fetch = originalFetch }
})

test('指标拆分连续执行新增与旧文本去重，最终恰有三个独立样式文本，逐批可撤销', async () => {
  const grid = setup()
  const source = grid.addComponent('text')
  grid.updateText(source, '育秧面积 200 亩')
  const before = grid.getCanvasContext()
  const originalFetch = globalThis.fetch
  let count = 0, token
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body)
    token ||= body.context_token
    count++
    const common = { session_id: 'split-metric-roundtrip', context_token: token, batch_mode: 'initial', batch_id: `split-${count}` }
    if (count === 1) return { ok: true, json: async () => ({ ...common, status: 'awaiting_tools', tool_calls: [{
      id: 'add-parts', name: 'add_component', arguments: { targets: [
        { id: 'value', patch: { componentType: 'text', layout: { x: 1, y: 5, w: 5, h: 3 },
          settings: { text: '200' }, style: { fontSize: 22, fontWeight: '700', color: '#77F4FF' } } },
        { id: 'unit', patch: { componentType: 'text', layout: { x: 6, y: 5, w: 3, h: 3 },
          settings: { text: '亩' }, style: { fontSize: 12, color: '#BCF1F2' } } },
      ] },
    }] }) }
    assert.ok(body.results.every(result => result.ok))
    if (count === 2) {
      assert.equal(body.results[0].items.flatMap(item => item.created_ids).length, 2)
      assert.equal(body.canvas_context.elements.find(element => element.instanceId === source).children[0].props.text, '育秧面积 200 亩')
      return { ok: true, json: async () => ({ ...common, status: 'awaiting_tools', tool_calls: [
        call('update_component_settings', source, { text: '育秧面积' }, 'name-content'),
        call('update_component_style', source, { fontSize: 16, color: '#FFFFFF' }, 'name-style'),
      ] }) }
    }
    assert.deepEqual(body.canvas_context.elements.map(element => element.children[0].props.text).sort(), ['200', '亩', '育秧面积'].sort())
    return { ok: true, json: async () => ({ ...common, status: 'completed', reply: '三个文本已拆分并去重' }) }
  }
  try {
    const result = await runAgentTurn({ grid, messages: [{ role: 'user', content: '把数值、单位和指标名称拆成三个文本并单独设置样式' }] })
    assert.equal(result, '三个文本已拆分并去重')
    assert.equal(count, 3)
    assert.equal(grid.modules.length, 3)
    const texts = grid.modules.map(module => module.children[0].props)
    assert.deepEqual(texts.map(props => props.text).sort(), ['200', '亩', '育秧面积'].sort())
    assert.deepEqual(texts.map(props => props.fontSize), [16, 22, 12])
    assert.deepEqual(texts.map(props => props.color), ['#FFFFFF', '#77F4FF', '#BCF1F2'])
    grid.undo()
    assert.equal(grid.getModuleById(source).children[0].props.text, '育秧面积 200 亩')
    assert.equal(grid.modules.length, 3)
    grid.undo()
    assert.deepEqual(grid.getCanvasContext(), before)
  } finally { globalThis.fetch = originalFetch }
})

const deleteCall = ids => ({ id: 'delete', name: 'delete_component', arguments: { targets: ids.map(id => ({ id })) } })

test('AI 真正删除组件，清理分组引用并一次撤销恢复内容、选区和分组', () => {
  const grid = setup()
  grid.insertComponent('metric-card', { x: 1, y: 1 })
  const group = grid.selectedGroup
  const before = JSON.stringify(grid.getCanvasContext())
  const ids = grid.getGroupElementIds(group.id)
  const result = executeAgentTools(grid, [deleteCall([group.id])], captureAgentContext(grid).fingerprint)[0]
  assert.equal(result.ok, true, result.message)
  assert.deepEqual(result.changed_ids, [group.id])
  assert.deepEqual(result.items[0].deleted_ids, ids)
  assert.equal(grid.modules.length, 0)
  assert.equal(grid.groups.length, 0)
  assert.deepEqual(grid.selectedIds, [])
  grid.undo()
  assert.deepEqual(grid.getCanvasContext(), JSON.parse(before))
  grid.redo()
  assert.equal(grid.modules.length, 0)
  assert.equal(grid.groups.length, 0)
})

test('AI 只删除指定成员，保留其他内容；指标组合降级为普通组，布局关联不级联删除', () => {
  const grid = setup()
  grid.insertComponent('metric-card', { x: 1, y: 1 })
  const groupId = grid.selectedGroup.id
  const background = grid.selectedGroup.members.find(member => member.part === 'background').elementId
  const before = JSON.stringify(grid.getCanvasContext())
  const texts = JSON.parse(before).elements.filter(module => module.componentType === 'text')
  const result = executeAgentTools(grid, [deleteCall([background])], captureAgentContext(grid).fingerprint)[0]
  assert.equal(result.ok, true)
  assert.equal(grid.getModuleById(background), undefined)
  assert.equal(grid.modules.length, 5)
  assert.equal(grid.getGroupById(groupId).semanticRole, undefined)
  assert.deepEqual(grid.modules.filter(module => module.componentType === 'text'), texts)
  grid.undo()
  assert.deepEqual(grid.getCanvasContext(), JSON.parse(before))
  grid.createPageFromLayout('six-panels')
  const frame = grid.modules.find(module => grid.modules.some(child => child.layoutSectionId === module.instanceId) && module.semanticRole !== 'page-background')
  const children = grid.modules.filter(module => module.layoutSectionId === frame.instanceId).map(module => module.instanceId)
  grid.selectModules([frame.instanceId])
  assert.equal(executeAgentTools(grid, [deleteCall([frame.instanceId])], captureAgentContext(grid).fingerprint)[0].ok, true)
  assert.ok(children.every(id => grid.getModuleById(id) && !grid.getModuleById(id).layoutSectionId))
})

test('AI 删除拒绝选区外、锁定、缺失和重复目标，有效项仍可应用', () => {
  const grid = setup()
  const good = grid.addComponent('text'), locked = grid.addComponent('text'), outside = grid.addComponent('text')
  grid.getModuleById(locked).layout.draggable = false
  grid.selectModules([good, locked])
  const result = executeAgentTools(grid, [deleteCall([outside, locked, 'missing', good, good])], captureAgentContext(grid).fingerprint)[0]
  assert.deepEqual(result.items.map(item => item.code), ['outside_selection', 'locked_target', 'missing_target', 'completed', 'duplicate_target'])
  assert.deepEqual(result.changed_ids, [good])
  assert.ok(grid.getModuleById(outside))
  assert.ok(grid.getModuleById(locked))
  assert.equal(grid.getModuleById(good), undefined)
  grid.undo()
  assert.ok(grid.getModuleById(good))
})

test('AI 删除嵌套组包含全部后代，重叠组不重复执行；无选区可删除指定目标', () => {
  const grid = setup()
  const a = grid.addComponent('text'), b = grid.addComponent('text'), c = grid.addComponent('text'), outside = grid.addComponent('text')
  grid.selectModules([a, b])
  const child = grid.groupSelection()
  grid.selectModules([a, b, c])
  const parent = grid.groupSelection()
  assert.equal(grid.getGroupById(child).parentId, parent)
  grid.selectModules([])
  const before = grid.getCanvasContext()
  const result = executeAgentTools(grid, [deleteCall([parent, child])], captureAgentContext(grid).fingerprint)[0]
  assert.equal(result.items[0].ok, true)
  assert.deepEqual(new Set(result.items[0].deleted_ids), new Set([a, b, c]))
  assert.equal(result.items[1].code, 'duplicate_target')
  assert.deepEqual(grid.modules.map(module => module.instanceId), [outside])
  assert.equal(grid.groups.length, 0)
  grid.undo()
  assert.deepEqual(grid.getCanvasContext(), before)
})

test('AI 删除仍拦截过期上下文、混批和异常，异常回滚不泄漏删除回执', () => {
  const grid = setup()
  const a = grid.addComponent('text'), b = grid.addComponent('text')
  grid.selectModules([a, b])
  const stale = captureAgentContext(grid).fingerprint
  grid.updateText(a, '保留')
  assert.equal(executeAgentTools(grid, [deleteCall([a])], stale)[0].items[0].code, 'stale_context')
  assert.ok(executeAgentTools(grid, [deleteCall([a]), call('update_component_settings', b, { text: '不执行' })], captureAgentContext(grid).fingerprint).every(result => !result.ok))
  const before = JSON.stringify(grid.getCanvasContext())
  const original = grid.removeModules
  let calls = 0
  grid.removeModules = ids => { if (++calls === 2) throw new Error('模拟异常'); original(ids) }
  const result = executeAgentTools(grid, [deleteCall([a, b])], captureAgentContext(grid).fingerprint)[0]
  assert.equal(JSON.stringify(grid.getCanvasContext()), before)
  assert.ok(result.items.every(item => !item.ok && item.code === 'execution_error' && !item.deleted_ids))
})

test('AI 删除往返回传真实删除ID和缩小选区，多批执行仍保留最初删除范围', async () => {
  const grid = setup()
  const a = grid.addComponent('text'), outside = grid.addComponent('text')
  grid.selectModules([a])
  const originalFetch = globalThis.fetch
  let count = 0, token
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body)
    token ||= body.context_token
    count++
    if (count === 2) {
      assert.deepEqual(body.results[0].items[0].deleted_ids, [a])
      assert.deepEqual(body.canvas_context.selectedElementIds, [])
      assert.ok(!body.canvas_context.elements.some(element => element.instanceId === a))
    }
    if (count === 3) {
      assert.equal(body.results[0].items[0].code, 'outside_selection')
      assert.ok(body.canvas_context.elements.some(element => element.instanceId === outside))
    }
    return { ok: true, json: async () => ({ context_token: token,
      session_id: 'delete-roundtrip', batch_id: `batch-${count}`, batch_mode: 'planned',
      ...(count < 3 ? { status: 'awaiting_tools', tool_calls: [deleteCall([count === 1 ? a : outside])] }
        : { status: 'completed', reply: '已删除选中组件' }) }) }
  }
  try {
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '删除选中组件' }] }), '已删除选中组件')
    assert.equal(grid.getModuleById(a), undefined)
    assert.ok(grid.getModuleById(outside))
  } finally { globalThis.fetch = originalFetch }
})

test('组合模板的 AI 能力与实际创建结构一致，功能容器保留页面状态', () => {
  for (const type of ['metric-card', 'user-info', 'ranking-list', 'tabs', 'carousel']) {
    const grid = setup()
    const capability = getAgentCapabilities(grid).find(cap => cap.type === type)
    const template = ['metric-card', 'user-info', 'ranking-list'].includes(type)
    assert.equal(capability.category, template ? 'template' : 'functional')
    assert.equal(capability.creation_mode, template ? 'composition' : 'interactive-container')
    grid.insertComponent(type, { x: 1, y: 1 })
    const paletteGroup = grid.selectedGroup
    // 行/页数量和业务 ID 来自初始化数据；比较展开后的成员职责与真实元素类型。
    const shape = group => [...new Set(group.members.map(member => JSON.stringify([
      member.part?.replace(/^(row|page):[^:]+:/, '$1:*:'), grid.getModuleById(member.elementId).componentType,
    ])))].sort()
    const paletteShape = shape(paletteGroup)
    const before = grid.exportTemplateDocument()
    const result = executeAgentTools(grid, [call('add_component', `new-${type}`, {
      componentType: type, layout: { x: 30, y: 2, w: 25, h: 50 },
    })], captureAgentContext(grid).fingerprint)[0]
    assert.ok(result.ok, result.message)
    const created = result.items[0].created_ids
    const group = grid.groups.find(item => item.id !== paletteGroup.id && item.members.some(member => created.includes(member.elementId)))
    assert.ok(group)
    assert.deepEqual(shape(group), paletteShape)
    assert.ok(created.every(id => grid.getModuleById(id).componentType !== type), '创建结果应为真实成员，不能再次封装成旧专用组件')
    if (!template) {
      assert.equal(group.composition.type, type)
      assert.ok(group.composition.settings.pages.length > 1)
      assert.ok(group.members.some(member => member.slot === group.composition.settings.activeId))
    }
    grid.undo()
    assert.deepEqual(grid.exportTemplateDocument(), before)
    grid.redo()
    assert.ok(grid.getGroupById(group.id))
  }
  const capabilities = getAgentCapabilities(setup())
  for (const type of ['select', 'date-picker', 'data-table', 'live-clock', 'progress-gauge', 'trend-chart', 'bar-chart']) {
    const capability = capabilities.find(cap => cap.type === type)
    assert.equal(capability.category, 'functional')
    assert.equal(capability.creation_mode, 'element')
  }
})

test('工具批量修改基础样式、自定义背景、内容和布局，整次只需一次撤销', () => {
  const grid = setup()
  const text = grid.addComponent('text')
  const card = grid.addComponent('metric-card')
  const before = JSON.stringify(grid.modules)
  const calls = [
    call('update_component_style', text, { fill: '#112233', color: '#ffffff' }),
    call('update_component_style', card, { backgroundColor: '#334455', backgroundOpacity: .5 }, 'card'),
    call('update_component_settings', text, { text: '销售概览' }),
    call('update_component_layout', card, { x: 0, y: 0, w: 10, h: 20 }),
  ]
  const results = executeAgentTools(grid, calls, captureAgentContext(grid).fingerprint)
  assert.ok(results.every(item => item.ok))
  assert.equal(grid.getModuleById(text).children[0].props.text, '销售概览')
  assert.equal(grid.getModuleById(card).children[0].props.backgroundOpacity, .5)
  assert.equal(grid.getModuleById(card).layout.h, 20)
  const changed = JSON.stringify(grid.modules)
  grid.undo()
  assert.equal(JSON.stringify(grid.modules), before)
  grid.redo()
  assert.equal(JSON.stringify(grid.modules), changed)
})

test('混合批次保留有效目标，未知目标、越界或锁定目标单独跳过', () => {
  const grid = setup()
  const id = grid.addComponent('metric-card')
  const fingerprint = captureAgentContext(grid).fingerprint
  const before = JSON.stringify(grid.modules)
  for (const invalid of [
    call('update_component_style', id, { unknown: true }, 'bad'),
    call('update_component_style', 'missing', { backgroundColor: '#ffffff' }, 'bad'),
    call('update_component_layout', id, { x: 59, w: 10 }, 'bad'),
    call('unknown_component_tool', id, {}, 'bad'),
  ]) {
    const results = executeAgentTools(grid, [call('update_component_style', id, { backgroundColor: '#112233' }), invalid], fingerprint)
    assert.equal(results[0].ok, true)
    assert.equal(results[1].ok, false)
    assert.equal(grid.getModuleById(id).children[0].props.backgroundColor, '#112233')
    grid.undo()
    assert.equal(JSON.stringify(grid.modules), before)
  }
  grid.getModuleById(id).layout.draggable = false
  assert.equal(executeAgentTools(grid, [call('update_component_layout', id, { x: 0 })], captureAgentContext(grid).fingerprint)[0].ok, false)
})

test('页面、选中或内容变更拒绝过期方案，进行手动编辑时不接管事务', () => {
  const grid = setup()
  const id = grid.addComponent('text')
  const captured = captureAgentContext(grid)
  const calls = [call('update_component_style', id, { fill: '#112233' })]
  grid.selectModules([])
  assert.equal(executeAgentTools(grid, calls, captured.fingerprint)[0].ok, false)
  const current = captureAgentContext(grid)
  grid.beginEdit()
  assert.equal(executeAgentTools(grid, calls, current.fingerprint)[0].ok, false)
  grid.cancelEdit()
  useProjectStore().addPage('另一个页面')
  assert.equal(executeAgentTools(grid, calls, captured.fingerprint)[0].ok, false)
})

test('读取上下文省略本地图片内容，能力清单区分基础 fill 和自定义 backgroundColor', () => {
  const grid = setup()
  const id = grid.addComponent('metric-card')
  grid.updateWidgetSettings(id, { backgroundImage: 'data:image/png;base64,YQ==' })
  const context = captureAgentContext(grid).context
  assert.ok(!JSON.stringify(context).includes('data:image/'))
  assert.equal(grid.getModuleById(id).children[0].props.backgroundImage, 'data:image/png;base64,YQ==')
  const capabilities = getAgentCapabilities(grid)
  assert.ok(capabilities.find(c => c.type === 'rectangle').style_schema.properties.fill)
  assert.ok(capabilities.find(c => c.type === 'metric-card').style_schema.properties.backgroundColor)
})

test('完整工具往返：校验执行后回传真实结果，重复任务不能再次修改', async () => {
  const grid = setup()
  const id = grid.addComponent('text')
  const originalFetch = globalThis.fetch
  let count = 0, token, executed
  globalThis.fetch = async (path, options) => {
    const body = JSON.parse(options.body)
    count++
    if (count === 1) {
      token = body.context_token
      assert.ok(body.canvas_context.elements.some(item => item.instanceId === id))
      return { ok: true, json: async () => ({ status: 'awaiting_tools', context_token: token, session_id: 'test-once', tool_calls: [call('update_component_style', id, { fill: '#112233' })] }) }
    }
    assert.equal(path, '/api/agent/edit/test-once/resume/stream')
    assert.equal(body.results[0].ok, true)
    assert.equal(grid.getModuleById(id).children[0].props.fill, '#112233')
    return { ok: true, json: async () => ({ status: 'completed', context_token: token, reply: '已修改' }) }
  }
  try {
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '修改背景' }], onExecuted: results => { executed = results } }), '已修改')
    assert.equal(executed[0].ok, true)
    globalThis.fetch = async (_, options) => ({ ok: true, json: async () => ({ status: 'awaiting_tools', context_token: JSON.parse(options.body).context_token, session_id: 'test-once', tool_calls: [call('update_component_style', id, { fill: '#ffffff' })] }) })
    await assert.rejects(runAgentTurn({ grid, messages: [{ role: 'user', content: '重复' }] }), /重复/)
    assert.equal(grid.getModuleById(id).children[0].props.fill, '#112233')
  } finally { globalThis.fetch = originalFetch }
})


test('执行期间失败会回滚整批，已经符合要求时不创建撤销记录', () => {
  const grid = setup()
  const id = grid.addComponent('text')
  const before = JSON.stringify(grid.modules)
  const original = grid.updateLayout
  grid.updateLayout = () => false
  const result = executeAgentTools(grid, [call('update_component_style', id, { fill: '#112233' }), call('update_component_layout', id, { x: 0, y: 0, w: 12, h: 8 })], captureAgentContext(grid).fingerprint)
  assert.equal(result[0].ok, false)
  assert.equal(JSON.stringify(grid.modules), before)
  assert.equal(grid.hasActiveEdit(), false)
  grid.updateLayout = original
  const noop = executeAgentTools(grid, [call('update_component_style', id, { fill: 'transparent' })], captureAgentContext(grid).fingerprint)
  assert.equal(noop[0].ok, true)
  assert.deepEqual(noop[0].changed_ids, [])
  grid.undo()
  assert.equal(grid.getModuleById(id), undefined)
})


test('同一调用逐目标校验：非法字段不产生半个patch，其他目标继续且可一次撤销', () => {
  const grid = setup()
  const good = grid.addComponent('text'), bad = grid.addComponent('text')
  const before = JSON.stringify(grid.modules)
  const result = executeAgentTools(grid, [{ id: 'partial', name: 'update_component_style', arguments: { targets: [
    { id: good, patch: { fill: '#112233' } },
    { id: bad, patch: { fill: '#334455', color: 'linear-gradient(red, blue)' } },
  ] } }], captureAgentContext(grid).fingerprint)[0]
  assert.equal(result.ok, false)
  assert.deepEqual(result.changed_ids, [good])
  assert.equal(result.items[1].retryable, true)
  assert.match(result.items[1].message, /color/)
  assert.notEqual(grid.getModuleById(bad).children[0].props.fill, '#334455')
  grid.undo()
  assert.equal(JSON.stringify(grid.modules), before)
})

test('多批修复使用新快照且不重放成功目标，逐批撤销', async () => {
  const grid = setup()
  const good = grid.addComponent('text'), bad = grid.addComponent('text')
  const originalFetch = globalThis.fetch
  let count = 0, token
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body)
    count++
    let data
    if (count === 1) {
      token = body.context_token
      data = { status: 'awaiting_tools', batch_id: 'first', tool_calls: [{ id: 'partial', name: 'update_component_style', arguments: { targets: [
        { id: good, patch: { fill: '#112233' } }, { id: bad, patch: { fill: '#334455', color: 'linear-gradient(red, blue)' } },
      ] } }] }
    } else if (count === 2) {
      assert.equal(body.batch_id, 'first')
      assert.deepEqual(body.results[0].changed_ids, [good])
      assert.ok(body.canvas_context)
      data = { status: 'awaiting_tools', batch_id: 'repair', tool_calls: [call('update_component_style', bad, { fill: '#334455' }, 'repair')] }
    } else {
      assert.equal(body.batch_id, 'repair')
      assert.deepEqual(body.results[0].changed_ids, [bad])
      data = { status: 'completed', reply: '已修复' }
    }
    return { ok: true, json: async () => ({ ...data, session_id: 'partial-roundtrip', context_token: token }) }
  }
  try {
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '美化' }] }), '已修复')
    assert.equal(count, 3)
    grid.undo()
    assert.equal(grid.getModuleById(good).children[0].props.fill, '#112233')
    assert.notEqual(grid.getModuleById(bad).children[0].props.fill, '#334455')
    grid.undo()
    assert.notEqual(grid.getModuleById(good).children[0].props.fill, '#112233')
  } finally { globalThis.fetch = originalFetch }
})


test('修复响应等待期间人工修改画布时拒绝旧方案，保留首批成功结果', async () => {
  const grid = setup()
  const good = grid.addComponent('text'), bad = grid.addComponent('text')
  const originalFetch = globalThis.fetch
  let count = 0, token
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body)
    count++
    let data
    if (count === 1) {
      token = body.context_token
      data = { status: 'awaiting_tools', batch_id: 'first', tool_calls: [{ id: 'partial', name: 'update_component_style', arguments: { targets: [
        { id: good, patch: { fill: '#112233' } }, { id: bad, patch: { color: 'linear-gradient(red, blue)' } },
      ] } }] }
    } else if (count === 2) {
      grid.updateText(bad, '人工编辑')
      data = { status: 'awaiting_tools', batch_id: 'repair', tool_calls: [call('update_component_style', bad, { color: '#334455' }, 'repair')] }
    } else {
      assert.equal(body.results[0].items[0].code, 'stale_context')
      assert.equal(body.canvas_context, undefined)
      data = { status: 'completed', reply: '修复因画布变化停止' }
    }
    return { ok: true, json: async () => ({ ...data, session_id: 'manual-during-repair', context_token: token }) }
  }
  try {
    await runAgentTurn({ grid, messages: [{ role: 'user', content: '美化' }] })
    assert.equal(grid.getModuleById(good).children[0].props.fill, '#112233')
    assert.equal(grid.getModuleById(bad).children[0].props.text, '人工编辑')
    assert.notEqual(grid.getModuleById(bad).children[0].props.color, '#334455')
  } finally { globalThis.fetch = originalFetch }
})


test('澄清暂停不执行修改，回答沿用会话与token且画布改变后拒绝旧问题', async () => {
  const grid = setup()
  const id = grid.addComponent('text')
  const originalFetch = globalThis.fetch
  let pending, token, requests = 0
  globalThis.fetch = async (path, options) => {
    const body = JSON.parse(options.body)
    requests++
    if (requests === 1) {
      token = body.context_token
      return { ok: true, json: async () => ({ context_token: token, session_id: 'clarify-turn', clarification_id: 'question-1',
        status: 'awaiting_user', reply: '修改哪里？', clarification: { question: '修改哪里？', options: ['标题', '全页'] } }) }
    }
    assert.equal(path, '/api/agent/edit/clarify-turn/answer/stream')
    assert.equal(body.answer, '标题')
    assert.equal(body.clarification_id, 'question-1')
    return { ok: true, json: async () => ({ context_token: token, status: 'completed', reply: '已了解' }) }
  }
  try {
    const before = JSON.stringify(grid.modules)
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '修改' }], onClarification: value => { pending = value } }), '修改哪里？')
    assert.equal(JSON.stringify(grid.modules), before)
    assert.equal(await runAgentTurn({ grid, continuation: pending, answer: '标题' }), '已了解')
    grid.updateText(id, '人工变更')
    await assert.rejects(runAgentTurn({ grid, continuation: pending, answer: '标题' }), /画布或选中状态已变化/)
    assert.equal(requests, 2)
  } finally { globalThis.fetch = originalFetch }
})


test('AI 文本样式能力声明字间距并通过现有工具应用', () => {
  const grid = setup(), id = grid.addComponent('text')
  const capability = getAgentCapabilities(grid).find(item => item.type === 'text')
  assert.deepEqual(capability.style_schema.properties.letterSpacing, { type: 'number', minimum: -20, maximum: 100 })
  assert.equal(getAgentCapabilities(grid).find(item => item.type === 'rectangle').style_schema.properties.letterSpacing, undefined)
  const results = executeAgentTools(grid, [call('update_component_style', id, { letterSpacing: 4 })], captureAgentContext(grid).fingerprint)
  assert.equal(results[0].ok, true)
  assert.equal(grid.getModuleById(id).children[0].props.letterSpacing, 4)
})

test('AI 可发现指标排列与图标样式字段，并通过现有工具设置真实图标地址', () => {
  const grid = setup(), id = grid.addComponent('metric-card')
  const capability = getAgentCapabilities(grid).find(item => item.type === 'metric-card')
  assert.ok(capability.style_schema.properties.metricLayout.enum.includes('icon-left'))
  assert.equal(capability.style_schema.properties.iconSource.type, 'string')
  const results = executeAgentTools(grid, [call('update_component_style', id, {
    metricLayout: 'icon-left', iconSource: 'https://api.example.com/api/resources/collections/test/icons/device.png', iconSize: 48,
  })], captureAgentContext(grid).fingerprint)
  assert.equal(results[0].ok, true)
  assert.equal(grid.getModuleById(id).children[0].props.metricLayout, 'icon-left')
})


test('AI 能独立设置指标数值、单位、名称和图标样式', () => {
  const grid = setup(), id = grid.addComponent('metric-card')
  const style = getAgentCapabilities(grid).find(item => item.type === 'metric-card').style_schema.properties
  for (const key of ['valueFontSize', 'valueColor', 'unitFontSize', 'unitColor', 'titleFontSize', 'titleLetterSpacing', 'iconOpacity', 'iconRotation', 'valueUnitGap', 'metricTextAlign']) assert.ok(style[key], key)
  const results = executeAgentTools(grid, [call('update_component_style', id, { valueFontSize: 40, valueColor: '#00ccff', unitFontSize: 14, titleColor: '#ffffff', iconOpacity: .7 })], captureAgentContext(grid).fingerprint)
  assert.equal(results[0].ok, true)
  assert.equal(grid.getModuleById(id).children[0].props.unitFontSize, 14)
})


test('AI 新增底部通栏矩形返回真实ID，保留选中状态，支持修改、模板保存与整批撤销', () => {
  const grid = setup()
  const selected = grid.addComponent('text')
  const before = JSON.stringify(grid.modules)
  const result = executeAgentTools(grid, [call('add_component', 'footer', {
    componentType: 'rectangle', name: '底部通栏', layout: { x: 0, y: 90, w: 60, h: 10 }, style: { fill: '#123456', borderStyle: 'none' },
  })], captureAgentContext(grid).fingerprint)[0]
  assert.ok(result.ok, result.message)
  assert.deepEqual(grid.selectedIds, [selected])
  assert.equal(result.items[0].created_ids.length, 1)
  const id = result.items[0].created_ids[0]
  assert.notEqual(id, 'footer')
  assert.equal(grid.getModuleById(id).layout.w, 60)
  assert.equal(grid.getModuleById(id).layout.y, 90)
  assert.equal(grid.getModuleById(id).children[0].props.fill, '#123456')
  const doc = grid.exportTemplateDocument()
  assert.ok(doc.modules.some(module => module.instanceId === id))
  const after = JSON.stringify(grid.modules)
  grid.undo()
  assert.equal(JSON.stringify(grid.modules), before)
  grid.redo()
  assert.equal(JSON.stringify(grid.modules), after)
  assert.ok(executeAgentTools(grid, [call('update_component_style', id, { fill: '#abcdef' })], captureAgentContext(grid).fingerprint)[0].ok)
})

test('AI 新增复用菜单组件结构，所有目录类型均可创建，非法位置与属性只跳过对应项', () => {
  const grid = setup()
  for (const capability of getAgentCapabilities(grid).filter(cap => !cap.type.startsWith('composition:'))) {
    const result = executeAgentTools(grid, [call('add_component', `new-${capability.type}`, {
      componentType: capability.type, layout: { x: 1, y: 1, w: 25, h: 50 },
    })], captureAgentContext(grid).fingerprint)[0]
    assert.ok(result.ok, `${capability.type}: ${result.message}`)
    assert.ok(result.items[0].created_ids.every(id => grid.getModuleById(id)))
  }
  assert.ok(grid.groups.some(group => group.semanticRole === 'metric-composition'))
  const ranking = grid.groups.find(group => group.composition?.type === 'ranking-list')
  assert.equal(ranking.composition.version, 2)
  assert.ok(ranking.members.some(member => member.part?.endsWith(':progress')))
  const result = executeAgentTools(grid, [{ id: 'mixed', name: 'add_component', arguments: { targets: [
    { id: 'bad-layout', patch: { componentType: 'rectangle', layout: { x: 0, y: 99, w: 60, h: 10 } } },
    { id: 'bad-style', patch: { componentType: 'rectangle', layout: { x: 0, y: 90, w: 60, h: 10 }, style: { chartColor: '#123456' } } },
    { id: 'good', patch: { componentType: 'text', layout: { x: 0, y: 90, w: 60, h: 10 }, settings: { text: '底部说明' } } },
  ] } }], captureAgentContext(grid).fingerprint)[0]
  assert.deepEqual(result.items.map(item => item.ok), [false, false, true])
  assert.equal(grid.getModuleById(result.items[2].created_ids[0]).children[0].props.text, '底部说明')
})

test('AI 新增沿用过期上下文拦截和异常整批回滚，不泄漏创建ID', () => {
  const grid = setup()
  const request = call('add_component', 'new', { componentType: 'rectangle', layout: { x: 0, y: 90, w: 60, h: 10 } })
  const stale = captureAgentContext(grid).fingerprint
  grid.addComponent('text')
  assert.equal(executeAgentTools(grid, [request], stale)[0].items[0].code, 'stale_context')
  const before = JSON.stringify(grid.modules)
  const original = grid.addPreparedComponents
  let calls = 0
  grid.addPreparedComponents = draft => ++calls === 2 ? false : original(draft)
  const result = executeAgentTools(grid, [request, call('add_component', 'second', request.arguments.targets[0].patch, 'second')], captureAgentContext(grid).fingerprint)
  assert.equal(JSON.stringify(grid.modules), before)
  assert.ok(result.every(entry => !entry.ok && !entry.items[0].created_ids))
})


test('新增工具经过对话请求、浏览器执行与恢复回传真实ID和最新快照，重复任务不重复创建', async () => {
  const grid = setup()
  const originalFetch = globalThis.fetch
  let token, count = 0, created
  const request = call('add_component', 'footer', { componentType: 'rectangle', layout: { x: 0, y: 90, w: 60, h: 10 } })
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body)
    count++
    if (count === 1) {
      token = body.context_token
      return { ok: true, json: async () => ({ context_token: token, session_id: 'add-roundtrip', batch_id: 'one', status: 'awaiting_tools', tool_calls: [request] }) }
    }
    created = body.results[0].items[0].created_ids[0]
    assert.ok(body.canvas_context.elements.some(module => module.instanceId === created))
    return { ok: true, json: async () => ({ context_token: token, session_id: 'add-roundtrip', status: 'completed', reply: '已新增矩形' }) }
  }
  try {
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '新增底部矩形' }] }), '已新增矩形')
    assert.ok(grid.getModuleById(created))
    const length = grid.modules.length
    globalThis.fetch = async (_, options) => ({ ok: true, json: async () => ({ context_token: JSON.parse(options.body).context_token, session_id: 'add-roundtrip', batch_id: 'one', status: 'awaiting_tools', tool_calls: [request] }) })
    await assert.rejects(runAgentTurn({ grid, messages: [{ role: 'user', content: '重复任务' }] }), /重复/)
    assert.equal(grid.modules.length, length)
  } finally { globalThis.fetch = originalFetch }
})

test('参考图片随初始请求发送，不写入画布数据', async () => {
  const grid = setup()
  const before = JSON.stringify(grid.modules)
  const originalFetch = globalThis.fetch
  const images = [{ name: '参考.png', data_url: 'data:image/png;base64,test' }]
  globalThis.fetch = async (path, options) => {
    const body = JSON.parse(options.body)
    assert.equal(path, '/api/agent/edit/stream')
    assert.deepEqual(body.images, images)
    return { ok: true, json: async () => ({ context_token: body.context_token, status: 'completed', reply: '分析完成' }) }
  }
  try {
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '分析图片' }], images }), '分析完成')
    assert.equal(JSON.stringify(grid.modules), before)
  } finally { globalThis.fetch = originalFetch }
})

test('整屏计划支持四批独立新增，不把后续计划目标当作错误修复', async () => {
  const grid = setup()
  const originalFetch = globalThis.fetch
  let token, step = 0
  const created = []
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(options.body)
    token ||= body.context_token
    if (body.results) {
      assert.ok(body.results.every(result => result.ok))
      const id = body.results[0].items[0].created_ids[0]
      assert.ok(body.canvas_context.elements.some(element => element.instanceId === id))
      created.push(id)
    }
    const data = step < 4 ? { status: 'awaiting_tools', batch_mode: 'planned', batch_id: `section-${step}`,
      tool_calls: [call('add_component', `section-${step}`, {
        componentType: 'text', layout: { x: step * 10, y: 1, w: 8, h: 5 }, settings: { text: `区域${step}` },
      }, `planned-${step}`)] } : { status: 'completed', reply: '四个区域已执行' }
    step++
    return { ok: true, json: async () => ({ ...data, context_token: token, session_id: 'four-planned-batches' }) }
  }
  try {
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '完成整个大屏' }] }), '四个区域已执行')
    assert.equal(created.length, 4)
    assert.equal(new Set(created).size, 4)
    for (const id of created) assert.ok(grid.getModuleById(id))
    grid.undo()
    assert.equal(grid.getModuleById(created[3]), undefined)
    assert.ok(grid.getModuleById(created[2]))
  } finally { globalThis.fetch = originalFetch }
})

test('图表AI能力说明公开可用于环形图的advancedOption', () => {
  const capability = getAgentCapabilities(setup()).find(item => item.type === 'bar-chart')
  assert.match(capability.settings_schema.properties.advancedOption.description, /环形图/)
  assert.match(capability.settings_schema.properties.advancedOption.description, /xAxis/)
})

test('窗口尺寸改变不废弃逻辑坐标任务，真实内容变化仍被拦截', () => {
  const grid = setup()
  const request = call('add_component', 'new-panel', { componentType: 'rectangle', layout: { x: 0, y: 90, w: 60, h: 10 } })
  const captured = captureAgentContext(grid)
  grid.setCanvasSize({ width: 1600, height: 900 })
  assert.equal(captureAgentContext(grid).fingerprint, captured.fingerprint)
  assert.ok(executeAgentTools(grid, [request], captured.fingerprint)[0].ok)
  assert.equal(executeAgentTools(grid, [request], captured.fingerprint)[0].items[0].code, 'stale_context')
})

test('AI 共享全部预设几何，应用、替换和撤销保留分组且防止混批和过期执行', async () => {
  const { getLayoutPresets, createLayoutContent } = await import('../src/components/editor/layouts/catalog.js')
  const grid = setup()
  const presets = getLayoutPresets(grid.canvasSize)
  assert.equal(presets.length, 8)
  for (const preset of presets) {
    assert.ok(preset.regions.every(region => Array.isArray(region.details)))
    const result = executeAgentTools(grid, [call('apply_layout_preset', preset.id, { mode: 'empty' })], captureAgentContext(grid).fingerprint)[0]
    assert.equal(result.ok, true, result.message)
    assert.deepEqual(result.items[0].created_ids, grid.modules.map(module => module.instanceId))
    const expected = createLayoutContent(preset.id, grid.canvasSize)
    assert.deepEqual(grid.modules.map(module => module.layout), expected.modules.map(module => module.layout))
    assert.ok(grid.groups.length)
    grid.undo()
    assert.equal(grid.modules.length, 0)
    assert.equal(grid.groups.length, 0)
  }
  const id = grid.addComponent('text')
  const before = JSON.stringify({ modules: grid.modules, groups: grid.groups })
  const apply = call('apply_layout_preset', presets[0].id, { mode: 'empty' })
  assert.equal(executeAgentTools(grid, [apply], captureAgentContext(grid).fingerprint)[0].ok, false)
  assert.equal(executeAgentTools(grid, [call('apply_layout_preset', 'missing', { mode: 'replace' })], captureAgentContext(grid).fingerprint)[0].ok, false)
  const replace = call('apply_layout_preset', presets[0].id, { mode: 'replace' })
  assert.ok(executeAgentTools(grid, [replace, call('update_component_settings', id, { text: '不应执行' })], captureAgentContext(grid).fingerprint).every(result => !result.ok))
  const stale = captureAgentContext(grid).fingerprint
  grid.updateText(id, '已改变')
  assert.equal(executeAgentTools(grid, [replace], stale)[0].ok, false)
  grid.undo()
  assert.equal(executeAgentTools(grid, [replace], captureAgentContext(grid).fingerprint)[0].ok, true)
  assert.equal(grid.getModuleById(id), undefined)
  grid.undo()
  assert.equal(JSON.stringify({ modules: grid.modules, groups: grid.groups }), before)
})

test('布局工具往返携带八个预设和新画布，应用后可按真实ID继续填充', async () => {
  const grid = setup()
  const originalFetch = globalThis.fetch
  let count = 0
  let token, freshId
  globalThis.fetch = async (path, options) => {
    const body = JSON.parse(options.body)
    count++
    let data
    if (count === 1) {
      token = body.context_token
      assert.equal(body.layout_presets.length, 8)
      assert.ok(body.layout_presets.every(preset => preset.regions.every(region => Array.isArray(region.details))))
      data = { status: 'awaiting_tools', batch_id: 'skeleton', tool_calls: [call('apply_layout_preset', 'six-panels', { mode: 'empty' })] }
    } else if (count === 2) {
      assert.equal(body.results[0].ok, true)
      assert.equal(body.results[0].items[0].created_ids.length, body.canvas_context.elements.length)
      freshId = body.canvas_context.elements.find(element => element.semanticRole === 'header').instanceId
      data = { status: 'awaiting_tools', batch_id: 'content', tool_calls: [call('update_component_settings', freshId, { text: '农业大屏' })] }
    } else {
      assert.equal(body.results[0].ok, true)
      data = { status: 'completed', reply: '已应用布局并填充标题' }
    }
    return { ok: true, json: async () => ({ ...data, context_token: token, session_id: 'layout-roundtrip', batch_mode: 'planned' }) }
  }
  try {
    const reply = await runAgentTurn({ grid, messages: [{ role: 'user', content: '选用六宫格生成农业大屏' }] })
    assert.equal(reply, '已应用布局并填充标题')
    assert.equal(grid.getModuleById(freshId).children[0].props.text, '农业大屏')
    grid.undo()
    assert.notEqual(grid.getModuleById(freshId).children[0].props.text, '农业大屏')
    grid.undo()
    assert.equal(grid.modules.length, 0)
  } finally { globalThis.fetch = originalFetch }
})

test('切换模型传入新任务，请求往返保留 usage 事件与原始模型选择', async () => {
  const grid = setup()
  const originalFetch = globalThis.fetch
  const events = []
  globalThis.fetch = async (path, options) => {
    const body = JSON.parse(options.body)
    assert.equal(body.model_name, 'chosen-model')
    const packet = data => `data: ${JSON.stringify(data)}\n\n`
    return new Response(packet({ type: 'usage', model_call_id: 'call-a', model: 'chosen-model', input_tokens: 20, output_tokens: 5, total_tokens: 25 })
      + packet({ type: 'result', data: { status: 'completed', context_token: body.context_token, reply: 'OK' } }) + packet({ type: 'done' }),
    { headers: { 'content-type': 'text/event-stream' } })
  }
  try {
    assert.equal(await runAgentTurn({ grid, messages: [{ role: 'user', content: '你好' }], modelName: 'chosen-model', onEvent: event => events.push(event) }), 'OK')
    assert.equal(events.find(event => event.type === 'usage').total_tokens, 25)
  } finally { globalThis.fetch = originalFetch }
})
