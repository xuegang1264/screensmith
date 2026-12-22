import fs from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import * as Vue from 'vue'
import { build } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createPinia, setActivePinia } from 'pinia'
import { useGridStore } from '../src/stores/gridStore.js'
import { useProjectStore } from '../src/stores/projectStore.js'
import * as catalog from '../src/components/widgets/catalog.js'
import * as layouts from '../src/components/editor/layouts/catalog.js'
import * as previewViewport from '../src/utils/previewViewport.js'
import * as drag from '../src/utils/componentDrag.js'
import { editModuleText } from '../src/components/editor/editModuleText.js'
import * as backgroundGradient from '../src/utils/backgroundGradient.js'
import * as appearance from '../src/utils/basicAppearance.js'
import * as imageAssets from '../src/utils/imageAssets.js'
import * as chartOptions from '../src/utils/chartOptions.js'
import * as compositionSchema from '../src/utils/compositionSchema.js'
import * as settings from '../src/utils/widgetSettings.js'
import * as chatConversation from '../src/utils/chatConversation.js'
import * as chatUsage from '../src/utils/chatUsage.js'
import * as chatImages from '../src/utils/chatImages.js'
import * as agentTools from '../src/utils/agentTools.js'
import * as elementStyle from '../src/utils/elementStyle.js'
import * as widgetBackground from '../src/utils/widgetBackground.js'
import { floatingPanel } from '../src/utils/floatingPanel.js'
const result = await build({logLevel:'error',build:{write:false,minify:false,lib:{entry:'src/components/widgets/index.js',formats:['es']},rolldownOptions:{external:['vue','element-plus','echarts','pinia']}}})
// Vite 实际构建组件注册表（含 import.meta.glob）；不启动服务器。
// 仅替换依赖浏览器布局的 Element Plus 叶子控件，保留真实包装组件、注册表和事件链。
const leafNames = ['ElProgress', 'ElCarousel', 'ElCarouselItem', 'ElImage', 'ElSelect', 'ElOption', 'ElDatePicker', 'ElTable', 'ElTableColumn', 'ElTabs', 'ElTabPane']
const leafCode = `export * from '${import.meta.resolve('element-plus')}';
import {defineComponent,h} from '${import.meta.resolve('vue')}';
const stub = name => defineComponent({name,inheritAttrs:false,setup(props,{attrs,slots,expose}) {
  expose({setActiveItem(){}});
  return () => h('div', {...attrs,'data-element-plus':name},slots.default?.());
}});
${leafNames.map(name => `export const ${name}=stub('${name}');`).join('\n')}`
const leafUrl = 'data:text/javascript;base64,' + Buffer.from(leafCode).toString('base64')
const code = (Array.isArray(result)?result[0]:result).output.find(x=>x.type==='chunk').code.replace(/from\s+(['"])(vue|element-plus|echarts|pinia)\1/g,(_,q,p)=>`from '${p === 'element-plus' ? leafUrl : import.meta.resolve(p)}'`)
const {widgetMap} = await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
function replaceImports(code) {
  return code.replace(/import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/g, (_, bindings, source) => {
    if (bindings.trim().startsWith('* as ')) return `const ${bindings.trim().slice(5)} = deps[${JSON.stringify(source)}];`
    const named = bindings.trim().startsWith('{')
    return `const ${named ? bindings.replace(/\bas\b/g, ':') : bindings} = deps[${JSON.stringify(source)}];`
  })
}
function sfc(file, deps) {
  const { descriptor } = parse(fs.readFileSync(file, 'utf8'))
  const code = replaceImports(compileScript(descriptor, { id: file, inlineTemplate: true, templateOptions: { compilerOptions: { hoistStatic: false } } }).content).replace('export default', 'return').replaceAll('import.meta.env.BASE_URL', "'/'")
  return new Function('deps', code)({ vue: Vue, ...deps })
}

const elementPlus = { ElLoading:{directive:{}},ElMessageBox:{},ElMessage:{warning(message){throw new Error(message)}} }
const screenInteractions = new WeakMap()
// 自定义 Vue renderer 检查真实 SFC 事件与节点；隔离依赖浏览器布局的手势库。
const Screen=sfc('src/components/screen/ScreenCanvas.vue',{
'element-plus':elementPlus,'../../stores/gridStore':{useGridStore},'../widgets':{widgetMap},'../widgets/catalog':catalog,
'../../utils/previewViewport.js':previewViewport,'../../utils/componentDrag':drag,'../editor/editModuleText.js':{editModuleText},'../../composables/useCanvasInteraction':{useCanvasInteraction:(stageRef, store, editable, multiSelect, onMarqueeComplete)=>{
  screenInteractions.set(store, { multiSelect, onMarqueeComplete })
  return { cancelGesture() {} }
}}})
const icon=Vue.defineComponent({setup:()=>()=>Vue.h('svg')})
const ImageLibrary = sfc('src/components/editor/ImageLibrary.vue', {
  '../../utils/auth.js': { authState: { token: 'test' } },
  '../../utils/imageAssets.js': imageAssets,
  'element-plus': { ...elementPlus, ElMessage: { success() {} }, ElDialog: Vue.defineComponent({ props: ['modelValue'], setup: (props, { slots }) => () => Vue.h('dialog', { open: props.modelValue }, props.modelValue ? slots.default?.() : []) }) },
})
const chatHistoryStore = new Map()
let chatIdCounter = 0
const chatHistoryStub = {
  createChatId: () => `f${String(++chatIdCounter).padStart(31, '0')}`,
  async ensureChatConversation({ projectId, pageId }) {
    const key = `${projectId}:${pageId}`
    if (!chatHistoryStore.has(key)) chatHistoryStore.set(key, { conversation: { id: `chat-${key}` }, messages: [] })
    const entry = chatHistoryStore.get(key)
    return { conversation: { ...entry.conversation }, messages: entry.messages.map(message => ({ ...message })) }
  },
  async appendChatTurn(conversationId, payload) {
    for (const entry of chatHistoryStore.values()) {
      if (entry.conversation.id !== conversationId) continue
      const saved = payload.messages.map((message, index) => ({
        ...message,
        id: `message-${entry.messages.length + index}`,
        images: (message.images || []).map(image => ({ name: image.name, url: '/api/chat/images/test.png' })),
      }))
      entry.messages.push(...saved)
      return { messages: saved }
    }
    return { messages: [] }
  },
  async clearChatConversation(conversationId, nextId) {
    for (const [key, entry] of chatHistoryStore) {
      if (entry.conversation.id !== conversationId) continue
      entry.conversation = { id: nextId || `chat-${key}-cleared` }
      entry.messages = []
      return { conversation: { ...entry.conversation }, messages: [] }
    }
    return { conversation: { id: 'chat-cleared' }, messages: [] }
  },
  conversationUsage(messages) {
    const usage = { calls: [] }
    for (const message of messages || []) for (const call of message?.usage?.calls || []) {
      if (!call) continue
      chatUsage.recordTokenUsage(usage, { type: 'usage', model_call_id: call.id, model: call.model, input_tokens: call.input, output_tokens: call.output, total_tokens: call.total })
    }
    return usage
  },
  restoreUsage: () => ({ calls: [] }),
  toUiMessage: message => ({ ...message, durationMs: message.duration_ms || 0 }),
  buildTurnPayload: ({ turnId, user, assistant }) => ({ turn_id: turnId, messages: [
    { role: 'user', content: user?.content || '', images: [] },
    { role: 'assistant', content: assistant?.content || '', model: assistant?.model || '', status: assistant?.status || '',
      task_id: assistant?.taskId || '', task_status: assistant?.taskStatus || '', duration_ms: assistant?.durationMs || 0, steps: assistant?.steps || [],
      notices: assistant?.notices || [], usage: assistant?.usage || null },
  ] }),
}
const AiChatDialog = sfc('src/components/editor/AiChatDialog.vue', {
  '../../stores/gridStore.js': { useGridStore }, '../../utils/agentTools.js': agentTools,
  '../../stores/projectStore.js': { useProjectStore },
  '../../utils/chatHistory.js': chatHistoryStub,
  '../../utils/chatImages.js': chatImages,
  '../../utils/chatUsage.js': chatUsage,
  '../../utils/chatConversation.js': chatConversation,
  '../../utils/chatMarkdown.js': { renderChatMarkdown: text => text },
  'element-plus': { ElDialog: Vue.defineComponent({
    props: ['modelValue'], emits: ['update:modelValue'],
    setup: (props, { slots }) => () => props.modelValue ? Vue.h('dialog', {}, slots.default?.()) : null,
  }) },
})
const Sidebar=sfc('src/components/editor/EditorSidebar.vue',{
'@element-plus/icons-vue':Object.fromEntries(['Document','Plus','EditPen','Delete','Grid','Collection','Picture','Star','Close','SetUp'].map(n=>[n,icon])),
'../../stores/projectStore':{useProjectStore},'./nameDialog':{promptName:async()=>null},'element-plus':elementPlus,
'../widgets/catalog':catalog,'../../stores/gridStore':{useGridStore},'./layouts/catalog':layouts,'../../utils/previewViewport.js':previewViewport,'../../utils/componentDrag':drag,
'../../utils/chatHistory.js':{deleteChatConversationByPage:async()=>({conversation_id:'deleted-chat'})},
'../../utils/agentTools.js':{deleteAgentConversation:async()=>{}},
'./TemplateLibrary.vue':Vue.defineComponent({ render: () => Vue.h('div', '模板菜单') }),'./ImageLibrary.vue':ImageLibrary,'./AiChatDialog.vue':AiChatDialog})
const SettingField = sfc('src/components/editor/WidgetSettingField.vue', {})
const ChartOptionEditor = sfc('src/components/editor/ChartOptionEditor.vue', { '../../utils/chartOptions.js': chartOptions })
const BackgroundSettings = sfc('src/components/editor/BackgroundSettings.vue', {
  '../../utils/backgroundGradient.js': backgroundGradient,
  'element-plus': { ElColorPicker: Vue.defineComponent({
    props: ['modelValue'], emits: ['change'], setup: (props, { attrs, emit }) =>
      () => Vue.h('input', { ...attrs, value: props.modelValue, onChange: event => emit('change', event.target.value) }),
  }) },
})
const ComponentCssEditor = sfc('src/components/editor/ComponentCssEditor.vue', { '../../utils/elementStyle.js': elementStyle })
const WidgetSettings = sfc('src/components/editor/WidgetSettings.vue', {
  'element-plus': elementPlus,
  '../../stores/gridStore.js': { useGridStore }, '../../stores/projectStore.js': { useProjectStore },
  '../widgets/catalog.js': catalog, '../../utils/widgetSettings.js': settings,
  '../../utils/compositionSchema.js': compositionSchema, './WidgetSettingField.vue': SettingField, './ChartOptionEditor.vue': ChartOptionEditor, './ComponentCssEditor.vue': ComponentCssEditor, './BackgroundSettings.vue': BackgroundSettings,
  '../../utils/widgetBackground.js': widgetBackground, '../../utils/elementStyle.js': elementStyle,
})
const ComponentLayoutSettings = sfc('src/components/editor/ComponentLayoutSettings.vue', { '../../stores/gridStore.js': { useGridStore } })
const CompositionSettings = sfc('src/components/editor/CompositionSettings.vue', { 'element-plus': elementPlus, '../../stores/gridStore.js': { useGridStore } })
const Inspector = sfc('src/components/editor/StyleInspector.vue', {
  'element-plus': { ...elementPlus, ElColorPicker: Vue.defineComponent({
    props: ['modelValue'], emits: ['change'], setup: (props, { attrs, emit }) =>
      () => Vue.h('input', { ...attrs, value: props.modelValue, onChange: event => emit('change', event.target.value) }),
  }) },
  '../../stores/gridStore.js': { useGridStore }, '../../stores/projectStore.js': { useProjectStore },
  './CompositionSettings.vue': CompositionSettings, './WidgetSettings.vue': WidgetSettings, './ComponentLayoutSettings.vue': ComponentLayoutSettings, './BackgroundSettings.vue': BackgroundSettings, '../../utils/widgetSettings.js': settings,
  '../../utils/basicAppearance.js': appearance, '../widgets/catalog.js': catalog, './editModuleText.js': { editModuleText },
})
const Header = sfc('src/components/editor/EditorHeader.vue', {
  './SaveTemplateButton.vue': Vue.defineComponent({ props: ['preview'], setup: p => () => Vue.h('button', { disabled: !p.preview }, '保存为模板') }),
  '../account/AccountMenu.vue': Vue.defineComponent({ setup: () => () => Vue.h('span', '账号操作') }),
  '@element-plus/icons-vue': { Grid: icon, Plus: icon, EditPen: icon },
  '../../stores/gridStore.js': { useGridStore }, '../../stores/projectStore': { useProjectStore },
  './nameDialog': { promptName: async () => null },
})
const previewWarnings = []
const EditorLayout = sfc('src/components/editor/EditorLayout.vue', {
  './EditorHeader.vue': Header, './EditorSidebar.vue': Sidebar, './StyleInspector.vue': Inspector, './AiChatDialog.vue': AiChatDialog,
  '../../utils/floatingPanel.js': { floatingPanel },
  '../../stores/gridStore.js': { useGridStore },
  'element-plus': { ElMessage: { warning: message => previewWarnings.push(message) } },
  './SaveTemplateButton.vue': Vue.defineComponent({ props: ['preview'], setup: p => () => Vue.h('button', { disabled: !p.preview }, '保存为模板') }),
})
function walk(n) { return [n, ...n.children.flatMap(walk)] }
function node(type, text = '') {
  return { type, text, props: {}, style: {}, children: [], parent: null, clientHeight: 800, clientWidth: 1200, offsetHeight: 800, offsetWidth: 1200, offsetLeft: 0, offsetTop: 0, scrollTop: 0,
    get options() { return this.children.filter(child => child.type === 'option') },
    get value() { return this.props.value }, set value(value) { this.props.value = value },
    getBoundingClientRect() { return { left: 64, top: 64, width: this.clientWidth, height: this.clientHeight, right: 64 + this.clientWidth, bottom: 64 + this.clientHeight } },
    querySelector(s) { return walk(this).find(n => n.props.class?.split(' ').includes(s.slice(1))) },
    contains(target) { return walk(this).includes(target) }, addEventListener() {}, removeEventListener() {}, getRootNode() { return { activeElement: null } }, setAttribute() {}, removeAttribute() {}, focus() { this.focused = true },
  }
}
const renderer = Vue.createRenderer({
  createElement: node, createText: t => node('#text', t), createComment: t => node('#comment', t),
  setText(n, t) { n.text = t }, setElementText(n, t) { n.text = t }, patchProp(n, k, old, v) { n.props[k] = v; if (k === 'style') Object.assign(n.style, v) },
  insert(n, p, a) { if (n.parent) { let i = n.parent.children.indexOf(n); if (i >= 0) n.parent.children.splice(i, 1) } n.parent = p; let i = a ? p.children.indexOf(a) : -1; if (i < 0) p.children.push(n); else p.children.splice(i, 0, n) },
  remove(n) { const i = n.parent?.children.indexOf(n); if (i >= 0) n.parent.children.splice(i, 1); n.parent = null },
  parentNode: n => n.parent, nextSibling: n => n.parent?.children[n.parent.children.indexOf(n) + 1],
})

test('画布快捷键不改变组关系，样式栏只编辑选中组件', async () => {
  const originalObserver = globalThis.ResizeObserver
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  setActivePinia(createPinia())
  const grid = useGridStore()
  const a = grid.addComponent('text', { x: 2, y: 2 })
  const b = grid.addComponent('user-info', { x: 2, y: 20 })
  grid.selectModules([a, b])
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h('app', [Vue.h(Screen, { layoutEditable: true }), Vue.h(Inspector)]) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 4; i++) await Vue.nextTick() }
  const button = label => walk(root).find(n => n.type === 'button' && n.text === label)
  const field = id => walk(root).find(n => n.props.id === id)
  try {
    app.mount(root)
    await settle()
    for (const name of ['组合', '取消组合', '置顶', '置底']) assert.equal(button(name), undefined)
    const screen = walk(root).find(n => n.props.class === 'screen-canvas')
    const key = shiftKey => screen.props.onKeydown({ key: 'g', ctrlKey: true, shiftKey, target: { closest() { return null } } })
    key(false)
    assert.equal(grid.groups.length, 0)
    const groupId = grid.groupSelection()
    key(true)
    grid.selectCanvasModule(b)
    await settle()
    assert.ok(grid.getGroupById(groupId))
    assert.deepEqual(grid.selectedIds, [b])
    assert.ok(field('widget-username'))
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (originalObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = originalObserver
  }
})

test('实际菜单点击及原生拖入均能经注册表生成全部自定义和 Element Plus 包装节点', async () => {
  const oldObserver = globalThis.ResizeObserver
  const oldDocument = globalThis.document
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  const root = node('root')
  const errors = []
  setActivePinia(createPinia())
  const panel = Vue.ref('components')
  const app = renderer.createApp({ setup() { return () => Vue.h('app', [
    Vue.h(Sidebar, { modelValue: panel.value, 'onUpdate:modelValue': value => { panel.value = value } }),
    Vue.h(Screen, { layoutEditable: true }),
  ]) } })
  app.config.errorHandler = error => errors.push(error)
  async function settle() { for (let i = 0; i < 4; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    await settle()
    const grid = useGridStore()
    for (const definition of catalog.componentCatalog.filter(item => item.defaultProps)) {
      panel.value = 'components'
      await settle()
      let card = walk(root).find(n => n.props['aria-label'] === `添加${definition.label}`)
      assert.ok(card)
      const count = grid.modules.length
      card.props.onClick()
      await settle()
      assert.equal(panel.value, '')
      assert.equal(grid.groups.length, 0)
      assert.equal(grid.modules.length, count + 1)
      assert.equal(walk(root).filter(n => n.props['data-element-id']).length, count + 1)
      panel.value = 'components'
      await settle()
      card = walk(root).find(n => n.props['aria-label'] === `添加${definition.label}`)
      const transfer = { types: [], dropEffect: '', data: {},
        setData(type, value) { this.data[type] = value; this.types.push(type) },
        getData(type) { return this.data[type] ?? '' },
      }
      card.props.onDragstart({ dataTransfer: transfer })
      const screen = walk(root).find(n => n.props.class === 'screen-canvas')
      const event = { clientX: 664, clientY: 464, dataTransfer: transfer, preventDefault() {}, stopPropagation() {} }
      screen.props.onDragover(event)
      assert.equal(transfer.dropEffect, 'copy')
      screen.props.onDrop(event)
      await settle()
      assert.equal(grid.modules.length, count + 2)
      assert.equal(grid.modules.at(-1).componentType, definition.type)
      assert.equal(walk(root).filter(n => n.props['data-element-id']).length, count + 2)
      assert.equal(walk(root).filter(n => n.props.class === 'missing-widget').length, 0)
      const items = walk(root).filter(n => n.props.class?.split(' ').includes('canvas-item'))
      assert.ok(parseFloat(items.at(-1).style.width) > 0 && parseFloat(items.at(-1).style.height) > 0)
      const latest = grid.modules.at(-1)
      assert.ok(Math.abs(latest.layout.w / 60 * 1200 - (definition.defaultSize.width + 10)) < 1e-8)
      assert.ok(Math.abs(latest.layout.h / 100 * 800 - (definition.defaultSize.height + 10)) < 1e-8)
      assert.equal(walk(root).some(n => n.props.class === 'widget-title' || n.props.class === 'edit-badge'), false)
      assert.ok(walk(root).some(n => n.props['aria-label'] === '拖动选中组件'))

    }
    grid.addComponent('tabs')
    grid.addComponent('carousel')
    await settle()
    for (const [type, name, value, event] of [
      ['select', 'ElSelect', 'b', 'onUpdate:modelValue'],
      ['date-picker', 'ElDatePicker', '2026-12-01', 'onUpdate:modelValue'],
      ['tabs', 'ElTabs', 'details', 'onUpdate:modelValue'],
      ['carousel', 'ElCarousel', 1, 'onChange'],
    ]) {
      const module = grid.modules.find(item => item.componentType === type)
      const control = walk(root).find(n => n.props['data-element-plus'] === name)
      control.props[event](value)
      await settle()
      assert.equal(grid.getModuleById(module.instanceId).children[0].props.modelValue, value)
      grid.undo()
      await settle()
      assert.notEqual(grid.getModuleById(module.instanceId).children[0].props.modelValue, value)
    }
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (oldObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = oldObserver
    if (oldDocument === undefined) delete globalThis.document
    else globalThis.document = oldDocument
  }
})


test('实际样式面板修改同步到画布并支持撤销，本地图片读取不串到其他选中组件', async () => {
  const originalObserver = globalThis.ResizeObserver
  const originalReader = globalThis.FileReader
  const originalPrompt = elementPlus.ElMessageBox.prompt
  const originalDocumentClass = globalThis.Document
  const originalShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  const readers = []
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.FileReader = class { constructor() { readers.push(this) } readAsDataURL() {} }
  setActivePinia(createPinia())
  const grid = useGridStore()
  const id = grid.addComponent('rectangle')
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h('app', [Vue.h(Screen, { layoutEditable: true }), Vue.h(Inspector)]) })
  app.config.errorHandler = error => errors.push(error)
  const field = id => walk(root).find(n => n.props.id === id)
  const settle = async () => { for (let i = 0; i < 4; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    await settle()
    field('style-fill').props.onChange({ target: { value: '#112233' } })
    field('style-border-width').props.onChange({ target: { value: '5' } })
    field('style-border-type').props.onChange({ target: { value: 'solid' } })
    await settle()
    assert.equal(grid.getModuleById(id).children[0].props.fill, '#112233')
    assert.equal(walk(root).find(n => n.props.class?.includes('surface-background')).style.backgroundColor, '#112233')
    const surface = () => walk(root).find(n => n.props.class?.split(' ').includes('surface'))
    assert.equal(surface().style.borderWidth, '5px')
    assert.equal(surface().style.borderStyle, 'solid')
    grid.undo()
    await settle()
    assert.equal(surface().style.borderStyle, 'none')
    field('style-image-url').props['onUpdate:modelValue']('https://example.com/background.png')
    field('style-image-url').props.onChange()
    await settle()
    assert.equal(grid.getModuleById(id).children[0].props.backgroundImage, 'https://example.com/background.png')
    const upload = field('style-image-file').props.onChange({ target: { files: [{ type: 'image/png', size: 100 }], value: 'file' } })
    readers.at(-1).result = 'data:image/png;base64,iVBORw0KGgo='
    readers.at(-1).onload()
    await upload
    await settle()
    assert.equal(grid.getModuleById(id).children[0].props.backgroundImage, 'data:image/png;base64,iVBORw0KGgo=')
    const staleUpload = field('style-image-file').props.onChange({ target: { files: [{ type: 'image/png', size: 100 }], value: 'file' } })
    const other = grid.addComponent('circle')
    await settle()
    readers.at(-1).result = 'data:image/png;base64,YWJj'
    readers.at(-1).onload()
    await staleUpload
    assert.equal(grid.getModuleById(other).children[0].props.backgroundImage, undefined)
    grid.addComponent('text')
    await settle()
    field('style-font-size').props.onChange({ target: { value: '36' } })
    await settle()
    assert.equal(surface().style.fontSize, '14px') // 第一个矩形不受影响。
    assert.equal(grid.selectedModule.children[0].props.fontSize, 36)
    field('style-letter-spacing').props.onChange({ target: { value: '2.5' } })
    await settle()
    assert.equal(grid.selectedModule.children[0].props.letterSpacing, 2.5)
    assert.ok(walk(root).some(n => n.style.letterSpacing === '2.5px'))
    assert.equal(walk(root).some(n => n.props.class === 'selection-toolbar'), false)
    const actions = () => walk(root).find(n => n.props['aria-label'] === '选中组件操作')
    const action = name => walk(actions()).find(n => n.type === 'button' && n.text === name)
    elementPlus.ElMessageBox.prompt = async () => ({ value: '面板中编辑的文字' })
    await action('编辑文字').props.onClick()
    assert.equal(grid.selectedModule.children[0].props.text, '面板中编辑的文字')
    grid.selectModules([id, other])
    await settle()
    assert.equal(field('style-fill'), undefined)
    assert.equal(action('置顶'), undefined)
    const rows = walk(root).filter(n => n.type === 'button' && n.props.draggable)
    const transfer = { setData(type, value) { this[type] = value }, getData(type) { return this[type] } }
    rows.at(-1).props.onDragstart({ dataTransfer: transfer })
    rows[0].props.onDrop({ dataTransfer: transfer, preventDefault() {} })
    assert.equal(grid.modules.at(-1).instanceId, id)
    grid.undo()
    assert.equal(grid.modules[0].instanceId, id)
    action('删除').props.onClick()
    await settle()
    assert.equal(grid.getModuleById(id), undefined)
    assert.equal(grid.getModuleById(other), undefined)
    grid.undo()
    await settle()
    assert.deepEqual(grid.selectedIds, [id, other])
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (originalObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = originalObserver
    elementPlus.ElMessageBox.prompt = originalPrompt
    if (originalDocumentClass === undefined) delete globalThis.Document
    else globalThis.Document = originalDocumentClass
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = originalShadowRoot
    if (originalReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = originalReader
  }
})


test('实际页面菜单删除先确认，取消不改变内容，确认后切换页面且最后一页禁用删除', async () => {
  const originalDocument = globalThis.document
  const originalConfirm = elementPlus.ElMessageBox.confirm
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  setActivePinia(createPinia())
  const projects = useProjectStore()
  const first = projects.activePage.id
  const second = projects.addPage('待删除页面')
  useGridStore().addComponent('rectangle')
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h(Sidebar, { modelValue: 'pages' }) })
  app.config.errorHandler = error => errors.push(error)
  let confirmationCount = 0
  try {
    app.mount(root)
    const remove = () => walk(root).find(n => n.props['aria-label'] === '删除页面：待删除页面')
    elementPlus.ElMessageBox.confirm = async (message) => {
      confirmationCount++
      assert.ok(message.includes('待删除页面') && message.includes('无法撤销'))
      throw 'cancel'
    }
    await remove().props.onClick()
    assert.equal(projects.activePage.id, second)
    assert.equal(useGridStore().modules.length, 1)
    elementPlus.ElMessageBox.confirm = async () => { confirmationCount++ }
    await remove().props.onClick()
    await Vue.nextTick()
    assert.equal(projects.activePage.id, first)
    assert.equal(projects.activeProject.pages.length, 1)
    const remainingDelete = walk(root).find(n => n.props['aria-label']?.startsWith('删除页面：'))
    assert.equal(remainingDelete.props.disabled, true)
    await remainingDelete.props.onClick()
    assert.equal(confirmationCount, 2)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    elementPlus.ElMessageBox.confirm = originalConfirm
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  }
})


test('右侧实际设置表单驱动画布控件、自定义组件与历史，上传结果不会串到其他组件', async () => {
  const originalObserver = globalThis.ResizeObserver
  const originalReader = globalThis.FileReader
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  const readers = []
  globalThis.FileReader = class { constructor() { readers.push(this) } readAsDataURL() {} }
  setActivePinia(createPinia())
  const grid = useGridStore()
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h('app', [Vue.h(Screen, { layoutEditable: true }), Vue.h(Inspector)]) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 4; i++) await Vue.nextTick() }
  const field = id => walk(root).find(n => n.props.id === `widget-${id}`)
  const change = async (id, value, checked = false) => {
    assert.ok(field(id), id)
    field(id).props.onChange({ target: { value, checked } })
    await settle()
  }
  const button = label => walk(root).find(n => n.props['aria-label'] === label)
  const control = name => walk(root).find(n => n.props['data-element-plus'] === name)
  try {
    const carouselId = grid.addComponent('carousel')
    app.mount(root)
    await settle()
    await change('interval', '2500')
    await change('autoplay', '', true)
    assert.equal(control('ElCarousel').props.interval, 2500)
    assert.equal(control('ElCarousel').props.autoplay, true)
    button('添加轮播内容').props.onClick()
    await settle()
    assert.equal(grid.selectedModule.children[0].props.slides.length, 4)
    await change('slides-3-image', 'https://example.com/slide.png')
    assert.equal(control('ElImage').props.src, 'https://example.com/slide.png')
    button('轮播内容第4项上移').props.onClick()
    await settle()
    assert.equal(grid.selectedModule.children[0].props.slides[2].image, 'https://example.com/slide.png')
    grid.undo()
    await settle()
    const upload = field('slides-0-image-file').props.onChange({ target: { value: 'file', files: [{ type: 'image/png', size: 100 }] } })
    readers.at(-1).result = 'data:image/png;base64,YWJj'
    readers.at(-1).onload()
    await upload
    await settle()
    assert.equal(grid.selectedModule.children[0].props.slides[0].image, 'data:image/png;base64,YWJj')
    const staleUpload = field('slides-0-image-file').props.onChange({ target: { value: 'file', files: [{ type: 'image/png', size: 100 }] } })
    const selectId = grid.addComponent('select')
    await settle()
    readers.at(-1).result = 'data:image/png;base64,ZGVm'
    readers.at(-1).onload()
    await staleUpload
    assert.equal(grid.getModuleById(carouselId).children[0].props.slides[0].image, 'data:image/png;base64,YWJj')
    assert.equal(grid.getModuleById(selectId).children[0].props.slides, undefined)
    await change('options-0-label', '华东区域')
    assert.equal(control('ElOption').props.label, '华东区域')
    grid.updateWidgetValue(selectId, 'a')
    button('删除下拉选项第1项').props.onClick()
    await settle()
    assert.equal(grid.selectedModule.children[0].props.modelValue, '')
    grid.undo()
    await settle()
    assert.equal(grid.selectedModule.children[0].props.modelValue, 'a')
    await change('filterable', '', false)
    assert.equal(control('ElSelect').props.filterable, false)
    grid.addComponent('date-picker')
    await settle()
    await change('format', 'YYYY/MM/DD')
    assert.equal(control('ElDatePicker').props.format, 'YYYY/MM/DD')
    grid.addComponent('data-table')
    await settle()
    await change('columns-0-label', '区域名称')
    assert.equal(control('ElTableColumn').props.label, '区域名称')
    await change('rows-0-value', '256')
    assert.equal(control('ElTable').props.data[0].value, 256)
    button('添加表格列').props.onClick()
    await settle()
    assert.ok(field('rows-0-field_1'))
    grid.addComponent('tabs')
    await settle()
    await change('panes-0-content', '更新后的概览')
    assert.ok(walk(root).some(n => n.type === 'p' && n.text === '更新后的概览'))
    await change('type', 'card')
    assert.equal(control('ElTabs').props.type, 'card')
    for (const [type, id, value, key, expected] of [
      ['metric-card', 'value', '42', 'value', '42'],
      ['trend-chart', 'dataPoints-0-value', '900', 'values', [900]],
      ['bar-chart', 'dataPoints-0-label', '新类别', 'labels', ['新类别']],
      ['ranking-list', 'items-0-value', '888', 'items', [{ value: 888 }]],
      ['progress-gauge', 'total', '200', 'total', 200],
    ]) {
      grid.addComponent(type)
      await settle()
      await change(id, value)
      const actual = grid.selectedModule.children[0].props[key]
      if (!Array.isArray(expected)) assert.equal(actual, expected)
      else if (key === 'items') assert.equal(actual[0].value, 888)
      else assert.equal(actual[0], expected[0])
    }
    const chartId = grid.addComponent('trend-chart')
    await settle()
    await change('lineWidth', '6')
    await change('areaFill', '', true)
    assert.equal(grid.selectedModule.children[0].props.lineWidth, 6)
    const jsonInput = () => walk(root).find(n => n.props.id === 'chart-option-json')
    const jsonButton = text => walk(root).find(n => n.type === 'button' && n.text === text)
    jsonInput().props.onInput({ target: { value: '{bad JSON' } })
    jsonButton('应用 JSON').props.onClick()
    await settle()
    assert.ok(walk(root).some(n => n.props.role === 'alert' && n.text.includes('JSON 配置无效')))
    assert.deepEqual(grid.getModuleById(chartId).children[0].props.advancedOption, {})
    const advanced = { xAxis: { axisLabel: { rotate: 45 } }, tooltip: { show: false } }
    jsonInput().props.onInput({ target: { value: JSON.stringify(advanced) } })
    assert.deepEqual(grid.selectedModule.children[0].props.advancedOption, {})
    jsonButton('应用 JSON').props.onClick()
    await settle()
    assert.deepEqual(grid.selectedModule.children[0].props.advancedOption, advanced)
    const effective = walk(root).find(n => n.props['aria-label'] === '最终 ECharts Option')
    assert.equal(JSON.parse(effective.props.value).series[0].lineStyle.width, 6)
    assert.equal(JSON.parse(effective.props.value).xAxis.axisLabel.rotate, 45)
    grid.undo()
    await settle()
    assert.equal(jsonInput().props.value, '{}')
    grid.redo()
    await settle()
    assert.equal(JSON.parse(jsonInput().props.value).tooltip.show, false)
    jsonButton('清除高级配置').props.onClick()
    await settle()
    assert.deepEqual(grid.selectedModule.children[0].props.advancedOption, {})

    const userId = grid.addComponent('user-info')
    await settle()
    await change('username', '小明')
    assert.ok(walk(root).some(n => n.props.title === '小明'))
    const uploadAvatar = () => field('avatarSource-file').props.onChange({ target: { files: [{ type: 'image/png', size: 64 }], value: 'avatar.png' } })
    uploadAvatar()
    const reader = readers.at(-1)
    reader.result = 'data:image/png;base64,YXZhdGFy'
    reader.onload()
    await settle()
    assert.equal(grid.getModuleById(userId).children[0].props.avatarSource, reader.result)
    const avatar = walk(root).find(n => n.type === 'img' && n.props.alt === '小明的头像')
    assert.equal(avatar.props.src, reader.result)
    avatar.props.onError()
    await settle()
    assert.ok(walk(root).some(n => n.props['aria-label'] === '小明的默认头像'))
    grid.undo()
    await settle()
    assert.equal(grid.getModuleById(userId).children[0].props.avatarSource, '')
    grid.redo()
    await settle()
    assert.equal(grid.getModuleById(userId).children[0].props.avatarSource, reader.result)
    uploadAvatar()
    const staleReader = readers.at(-1)
    const otherUserId = grid.addComponent('user-info')
    await settle()
    staleReader.result = 'data:image/png;base64,c3RhbGU='
    staleReader.onload()
    await settle()
    assert.equal(grid.getModuleById(otherUserId).children[0].props.avatarSource, '')
    assert.equal(grid.getModuleById(userId).children[0].props.avatarSource, reader.result)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (originalObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = originalObserver
    if (originalReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = originalReader
  }
})


test('ECharts 配置渲染失败显示错误并恢复上一份成功配置，修正后可继续更新', async () => {
  const originalObserver = globalThis.ResizeObserver
  let observeResize
  globalThis.ResizeObserver = class { constructor(callback) { observeResize = callback } observe() {} disconnect() {} }
  const calls = []
  let disposed = false
  const Chart = sfc('src/components/widgets/Chart.vue', {
    echarts: { registerTheme() {}, init() { return {
      setOption(option) { calls.push(option); if (option.invalid) throw new Error('测试无效配置') },
      clear() {}, resize() {}, dispose() { disposed = true },
    } } }, '../../utils/echartsTheme': { warmEditorialTheme: {} },
  })
  const option = Vue.ref({ series: [{ type: 'line', data: [1] }] })
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h(Chart, { option: option.value }) })
  app.config.errorHandler = error => errors.push(error)
  try {
    app.mount(root)
    observeResize()
    const good = option.value
    option.value = { invalid: true }
    for (let i = 0; i < 3; i++) await Vue.nextTick()
    assert.equal(calls.at(-1), good)
    assert.ok(walk(root).some(n => n.props.role === 'alert' && n.text.includes('测试无效配置')))
    option.value = { series: [{ type: 'bar', data: [2] }] }
    for (let i = 0; i < 3; i++) await Vue.nextTick()
    assert.equal(walk(root).some(n => n.props.role === 'alert'), false)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    assert.equal(disposed, true)
    if (originalObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = originalObserver
  }
})


test('实际布局菜单展示八个入口并生成可渲染的精细组件，新页不覆盖旧内容', async () => {
  const originalDocument = globalThis.document
  const originalObserver = globalThis.ResizeObserver
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  setActivePinia(createPinia())
  const grid = useGridStore()
  const projects = useProjectStore()
  const originalPage = projects.activePage.id
  grid.addComponent('text')
  const originalContent = JSON.stringify(grid.modules)
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h('app', [Vue.h(Sidebar, { modelValue: 'layouts' }), Vue.h(Screen, { layoutEditable: true })]) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 4; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    await settle()
    assert.equal(walk(root).filter(n => n.props.class === 'layout-card').length, 8)
    const button = walk(root).find(n => n.props['aria-label'] === '新建数据分析工作台页面')
    button.props.onClick()
    await settle()
    assert.equal(projects.activePage.name, '数据分析工作台')
    for (const type of ['rectangle', 'text', 'region', 'button']) {
      assert.ok(grid.modules.some(module => module.componentType === type), type)
    }
    assert.equal(walk(root).some(n => n.props.class === 'missing-widget'), false)
    assert.ok(grid.modules.every(module => ['rectangle', 'text', 'region', 'button', 'line', 'circle', 'image'].includes(module.componentType)))
    projects.switchPage(originalPage)
    await settle()
    assert.equal(JSON.stringify(grid.modules), originalContent)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
    if (originalObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = originalObserver
  }
})


test('画布悬浮工具栏连接撤销重做和多选状态，头部保留样式开关与面板焦点恢复', async () => {
  const originalDocument = globalThis.document
  const originalObserver = globalThis.ResizeObserver
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  setActivePinia(createPinia())
  const grid = useGridStore()
  const projects = useProjectStore()
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h(EditorLayout, {}, { default: () => Vue.h(Screen, { layoutEditable: true }) }) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 4; i++) await Vue.nextTick() }
  const header = () => walk(root).find(n => n.type === 'header' && n.props.class?.includes('editor-header'))
  const button = text => walk(header()).find(n => n.type === 'button' && n.text === text)
  const toolbar = () => walk(root).find(n => n.props['aria-label'] === '画布工具栏')
  const tool = label => walk(toolbar()).find(n => n.type === 'button' && n.props['aria-label'] === label)
  const panel = () => walk(root).find(n => n.props.id === 'style-inspector-panel')
  try {
    app.mount(root)
    await settle()
    assert.equal(button('撤销'), undefined)
    assert.equal(button('重做'), undefined)
    assert.equal(tool('撤销').props.disabled, true)
    assert.equal(tool('重做').props.disabled, true)
    assert.equal(walk(toolbar()).filter(n => n.type === 'svg').length, 3)
    assert.equal(tool('多选元素').props['aria-pressed'], false)
    tool('多选元素').props.onClick()
    await settle()
    assert.equal(tool('多选元素').props['aria-pressed'], true)
    assert.equal(walk(root).find(n => n.props.class?.includes('screen-canvas')).focused, true)
    const canvas = walk(root).find(n => n.props.class?.includes('screen-canvas'))
    canvas.props.onKeydown({ key: 'Escape', target: { closest: () => null } })
    await settle()
    assert.equal(tool('多选元素').props['aria-pressed'], false)
    assert.equal(panel().style.display, 'none')
    button('展开样式').props.onClick()
    await settle()
    const id = grid.addComponent('rectangle')
    await settle()
    assert.equal(tool('撤销').props.disabled, false)
    tool('撤销').props.onClick()
    await settle()
    assert.equal(grid.getModuleById(id), undefined)
    assert.equal(tool('重做').props.disabled, false)
    tool('重做').props.onClick()
    await settle()
    assert.ok(grid.getModuleById(id))
    assert.ok(walk(root).some(n => n.props.class === 'canvas-drag-handle'))
    tool('多选元素').props.onClick()
    await settle()
    assert.ok(walk(root).some(n => n.props.class?.includes('is-multi-select')))
    assert.equal(walk(root).some(n => n.props.class === 'canvas-drag-handle'), false)
    assert.ok(tool('多选元素').props.title.includes('退出框选'))
    screenInteractions.get(grid).onMarqueeComplete()
    await settle()
    assert.equal(tool('多选元素').props['aria-pressed'], false)
    assert.equal(walk(root).some(n => n.props.class?.includes('is-multi-select')), false)
    assert.deepEqual(grid.selectedIds, [id])
    assert.ok(walk(root).some(n => n.props.class === 'canvas-drag-handle'))
    const workspace = walk(root).find(n => n.props['aria-label'] === '画布工作区')
    const stage = walk(root).find(n => n.props.class === 'canvas-stage')
    assert.ok(walk(workspace).includes(toolbar()))
    assert.equal(walk(stage).includes(toolbar()), false)
    assert.equal(walk(workspace).includes(panel()), false)
    assert.equal(walk(root).some(n => n.props.class === 'history-toolbar' || n.props.class === 'inspector-toggle'), false)
    assert.equal(walk(panel()).some(n => n.props['aria-label'] === '收起样式面板'), false)
    assert.equal(button('收起样式').props['aria-expanded'], true)
    button('收起样式').props.onClick()
    await settle()
    assert.equal(panel().style.display, 'none')
    assert.equal(button('展开样式').props['aria-expanded'], false)
    button('展开样式').props.onClick()
    await settle()
    assert.notEqual(panel().style.display, 'none')
    const aiButton = walk(root).find(n => n.props['aria-label'] === '打开 AI 对话框')
    const aiPanel = walk(root).find(n => n.props.id === 'ai-chat-panel')
    assert.equal(aiPanel.parent, panel().parent)
    assert.equal(aiPanel.props['aria-modal'], 'false')
    assert.equal(aiPanel.style.display, 'none')
    aiButton.props.onClick()
    await settle()
    assert.notEqual(aiPanel.style.display, 'none')
    assert.equal(panel().style.display, 'none')
    assert.equal(aiButton.props['aria-expanded'], true)
    assert.equal(walk(root).some(n => n.type === 'dialog' || n.props.class?.includes('el-overlay')), false)
    walk(aiPanel).find(n => n.props['aria-label'] === '关闭 AI 助手').props.onClick()
    await settle()
    assert.equal(aiPanel.style.display, 'none')
    assert.notEqual(panel().style.display, 'none')
    assert.equal(aiButton.focused, true)
    aiButton.props.onClick()
    await settle()
    button('展开样式').props.onClick()
    await settle()
    assert.equal(aiPanel.style.display, 'none')
    assert.notEqual(panel().style.display, 'none')
    const event = { key: 'Escape', stopPropagation() {}, preventDefault() {} }
    const handlers = panel().props.onKeydown
    for (const handler of Array.isArray(handlers) ? handlers : [handlers]) handler(event)
    await settle()
    assert.equal(panel().style.display, 'none')
    assert.equal(button('展开样式').focused, true)
    projects.addPage('空白第二页')
    await settle()
    assert.equal(tool('撤销').props.disabled, true)
    assert.equal(tool('重做').props.disabled, true)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
    if (originalObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = originalObserver
  }
})

test('图片菜单加载真实素材目录，切换套装并组合搜索与分类过滤，点击打开预览', async () => {
  const originalFetch = globalThis.fetch
  const originalDocument = globalThis.document
  const originalDocumentClass = globalThis.Document
  const originalShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  const requests = []
  const uploaded = []
  globalThis.fetch = async (url, init) => {
    requests.push(url)
    assert.ok(url.startsWith('/api/collections/'))
    if (init?.method === 'POST') {
      assert.equal(init.headers.Authorization, 'Bearer test')
      if (url.endsWith('/catalog')) return { ok: true, json: async () => ({ ...JSON.parse(init.body), code: JSON.parse(init.body).kind + '-new' }) }
      assert.equal(url, '/api/collections/collection-new/images')
      assert.equal(init.body.get('file').name, 'ink.png')
      assert.equal(init.body.get('category'), 'category-new')
      uploaded.push({ id: 'new-image', name: init.body.get('name'), description: init.body.get('description'), category: init.body.get('category'), url: 'https://api.example.com/ink.png' })
      return { ok: true, json: async () => ({ asset: uploaded[0] }) }
    }
    if (url.endsWith('/collection-new/images')) return { ok: true, json: async () => ({ assets: uploaded }) }
    if (url.endsWith('/catalog')) return { ok: true, json: async () => ({ options: [
      ...imageAssets.imageCollections.map(item => ({ kind: 'collection', code: item.slug, name: item.name })),
      ...imageAssets.imageCategories.map(item => ({ kind: 'category', code: item.value, name: item.label })),
    ] }) }
    const slug = url.split('/')[3]
    const data = JSON.parse(fs.readFileSync(`public/assets/collections/${slug}/manifest.json`, 'utf8'))
    return { ok: true, json: async () => ({ assets: data.assets.map(asset => ({ ...asset, url: `https://api.example.com/api/resources/collections/${slug}/${asset.path}` })) }) }
  }
  setActivePinia(createPinia())
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h(Sidebar, { modelValue: 'images' }) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 8; i++) await Vue.nextTick() }
  const cards = () => walk(root).filter(n => n.props.class === 'asset-card')
  const field = id => walk(root).find(n => n.props.id === id)
  try {
    app.mount(root)
    await settle()
    assert.equal(requests.length, 2)
    assert.equal(cards().length, 28)
    const firstImage = walk(cards()[0]).find(n => n.type === 'img')
    assert.ok(firstImage.props.src.startsWith('https://api.example.com/api/resources/collections/agriculture-teal/'))
    const select = field('image-collection')
    select.props['onUpdate:modelValue']('mushroom-blue')
    select.props.onChange()
    await settle()
    assert.equal(cards().length, 33)
    field('image-category').props['onUpdate:modelValue']('photo')
    await settle()
    assert.equal(cards().length, 2)
    field('image-search').props['onUpdate:modelValue']('红色')
    await settle()
    assert.equal(cards().length, 1)
    assert.ok(cards()[0].props.title.includes('标注框'))
    cards()[0].props.onClick()
    await settle()
    assert.equal(walk(root).find(n => n.type === 'dialog' && n.props.title === cards()[0].props['aria-label'].slice(2)).props.open, true)
    field('image-search').props['onUpdate:modelValue']('不存在的素材')
    await settle()
    assert.equal(cards().length, 0)
    const click = text => walk(root).find(n => n.type === 'button' && (n.props['aria-label'] === text || n.text === text)).props.onClick()
    const submit = () => walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    for (const [button, text] of [['新建套装', '水墨'], ['新建用途分类', '山水底图']]) {
      click(button)
      await settle()
      walk(root).find(n => n.type === 'input' && n.props.maxlength === '80').props['onUpdate:modelValue'](text)
      await submit(); await settle()
    }
    click('上传图片'); await settle()
    const uploadDialog = () => walk(root).find(n => n.type === 'dialog' && n.props.title === '上传图片' && n.props.open)
    walk(uploadDialog()).find(n => n.type === 'select').props['onUpdate:modelValue']('mushroom-blue')
    click('取消'); await settle()
    assert.equal(uploadDialog(), undefined)
    click('上传图片'); await settle()
    assert.ok(walk(uploadDialog()).some(n => n.props.type === 'file'))
    await submit(); await settle()
    assert.equal(uploaded.length, 0)
    walk(root).find(n => n.type === 'input' && n.props.maxlength === '120').props['onUpdate:modelValue']('留白山景')
    walk(root).find(n => n.type === 'textarea').props['onUpdate:modelValue']('浅色首页背景')
    walk(root).find(n => n.props.type === 'file').files = [new File(['fixture'], 'ink.png', { type: 'image/png' })]
    await submit(); await settle()
    assert.equal(cards()[0]?.props['aria-label'], '预览留白山景')
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.fetch = originalFetch
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
    if (originalDocumentClass === undefined) delete globalThis.Document
    else globalThis.Document = originalDocumentClass
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = originalShadowRoot
  }
})


test('AI 对话真实组件发送消息、保留历史，失败输入可重试且不会修改画布', async () => {
  const originalFetch = globalThis.fetch
  const originalDocument = globalThis.document
  const originalDocumentClass = globalThis.Document
  const originalShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  globalThis.document = { activeElement: null }
  const root = node('root')
  const errors = []
  const requests = []
  setActivePinia(createPinia())
  const grid = useGridStore()
  const originalCanvas = JSON.stringify(grid.modules)
  globalThis.fetch = async (url, options) => {
    if (url === '/api/agent/conversations/start') return { ok: true, json: async () => JSON.parse(options.body) }
    assert.equal(url, '/api/agent/edit/stream')
    requests.push(JSON.parse(options.body))
    const events = [
      { type: 'reset' }, { type: 'delta', text: '先分析当前画布的组件。' },
      { type: 'reset' }, { type: 'delta', text: '再检查组件能力。' },
      { type: 'reset' }, { type: 'delta', text: '可以先添加' }, { type: 'delta', text: '标题与指标卡。' },
      { type: 'result', data: { reply: '可以先添加标题与指标卡。', status: 'completed', context_token: JSON.parse(options.body).context_token } },
      { type: 'done' },
    ]
    return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
  }
  const app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 10; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    const input = () => walk(root).find(n => n.type === 'textarea')
    const submit = () => walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    input().focus = () => {}
    input().props['onUpdate:modelValue']('帮我规划页面')
    await submit()
    await settle()
    assert.deepEqual(requests[0].messages, [{ role: 'user', content: '帮我规划页面' }])
    assert.ok(walk(root).some(n => n.props.innerHTML === '可以先添加标题与指标卡。'))
    assert.ok(walk(root).some(n => n.props.innerHTML === '先分析当前画布的组件。'))
    assert.ok(walk(root).some(n => n.props.innerHTML === '再检查组件能力。'))
    input().props['onUpdate:modelValue']('继续')
    await submit()
    await settle()
    assert.equal(requests[1].messages.length, 3)
    assert.equal(requests[1].messages[1].content, '可以先添加标题与指标卡。')
    assert.equal('steps' in requests[1].messages[1], false)
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({ detail: '尚未配置模型服务' }) })
    input().props['onUpdate:modelValue']('失败时保留输入')
    await submit()
    await settle()
    assert.deepEqual(errors, [])
    assert.equal(input().props.value, '失败时保留输入')
    assert.ok(walk(root).some(n => n.props.role === 'alert' && n.text === '尚未配置模型服务'))
    assert.equal(JSON.stringify(grid.modules), originalCanvas)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.fetch = originalFetch
    globalThis.document = originalDocument
    if (originalDocumentClass === undefined) delete globalThis.Document
    else globalThis.Document = originalDocumentClass
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = originalShadowRoot
  }
})


test('基础与自定义组件共用背景表单，透明度、位置和平铺修改可撤销', async () => {
  setActivePinia(createPinia())
  const grid = useGridStore()
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h(Inspector) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 5; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    for (const [type, prefix, colorKey] of [['rectangle', 'style', 'fill'], ['metric-card', 'widget-background', 'backgroundColor']]) {
      const id = grid.addComponent(type)
      await settle()
      const field = suffix => walk(root).find(n => n.props.id === `${prefix}-${suffix}`)
      for (const suffix of ['fill', 'bg-opacity', 'image-url', 'image-file', 'image-size', 'image-position', 'image-repeat']) assert.ok(field(suffix), `${type}: ${suffix}`)
      field('fill').props.onChange({ target: { value: 'rgba(20, 40, 60, 0.5)' } })
      field('bg-opacity').props.onChange({ target: { value: '35' } })
      field('image-position').props.onChange({ target: { value: 'bottom' } })
      field('image-repeat').props.onChange({ target: { value: 'repeat-x' } })
      await settle()
      const values = () => grid.getModuleById(id).children[0].props
      assert.equal(values()[colorKey], 'rgba(20, 40, 60, 0.5)')
      assert.equal(values().backgroundOpacity, .35)
      assert.equal(values().backgroundPosition, 'bottom')
      assert.equal(values().backgroundRepeat, 'repeat-x')
      grid.undo()
      assert.notEqual(values().backgroundRepeat, 'repeat-x')
      grid.redo()
      assert.equal(values().backgroundRepeat, 'repeat-x')
      field('background-type').props.onChange({ target: { value: 'linear' } })
      await settle()
      assert.ok(values().backgroundGradient.startsWith('linear-gradient('))
      field('gradient-angle').props.onChange({ target: { value: '90' } })
      await settle()
      assert.ok(values().backgroundGradient.startsWith('linear-gradient(90deg'))
      field('gradient-color-0').props.onChange({ target: { value: '#abcdef' } })
      await settle()
      assert.ok(values().backgroundGradient.includes('#abcdef'))
      field('background-type').props.onChange({ target: { value: 'radial' } })
      await settle()
      assert.ok(values().backgroundGradient.startsWith('radial-gradient('))
      field('background-type').props.onChange({ target: { value: 'solid' } })
      await settle()
      assert.equal(values().backgroundGradient, '')
      grid.undo()
      await settle()
      assert.ok(values().backgroundGradient.startsWith('radial-gradient('))
    }
    assert.deepEqual(errors, [])
  } finally { app.unmount() }
})


test('AI 真实对话工具执行后总结失败，仍显示已修改且不把输入退回造成重复提交', async () => {
  const originalFetch = globalThis.fetch
  const originalDocumentClass = globalThis.Document
  const originalShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  setActivePinia(createPinia())
  const grid = useGridStore()
  const id = grid.addComponent('metric-card')
  const root = node('root')
  const errors = []
  globalThis.fetch = async (path, options) => {
    if (path === '/api/agent/conversations/start') return { ok: true, json: async () => JSON.parse(options.body) }
    if (path.endsWith('/resume/stream')) return { ok: false, status: 502, json: async () => ({ detail: '总结服务不可用' }) }
    const body = JSON.parse(options.body)
    return { ok: true, json: async () => ({ context_token: body.context_token, session_id: 'sfc-tools-summary-failure', status: 'awaiting_tools', tool_calls: [
      { id: 'sfc-write', name: 'update_component_style', arguments: { targets: [{ id, patch: { backgroundColor: '#112233' } }] } },
    ] }) }
  }
  const app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
  app.config.errorHandler = error => errors.push(error)
  try {
    app.mount(root)
    walk(root).find(n => n.type === 'textarea').props['onUpdate:modelValue']('背景改为蓝色')
    await walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    for (let i = 0; i < 10; i++) await Vue.nextTick()
    assert.equal(grid.getModuleById(id).children[0].props.backgroundColor, '#112233')
    assert.ok(walk(root).some(n => String(n.props.innerHTML || n.text).includes('修改已应用')))
    assert.ok(walk(root).some(n => n.props.role === 'alert' && n.text.includes('避免重复操作')))
    assert.equal(walk(root).find(n => n.type === 'textarea').props.value, '')
    grid.undo()
    assert.equal(grid.getModuleById(id).children[0].props.backgroundColor, 'transparent')
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.fetch = originalFetch
    if (originalDocumentClass === undefined) delete globalThis.Document
    else globalThis.Document = originalDocumentClass
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = originalShadowRoot
  }
})


test('AI 等待补图时允许上传，部分完成结果明确显示未完成状态', async () => {
  const originalFetch = globalThis.fetch
  const originalDocumentClass = globalThis.Document, originalShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  setActivePinia(createPinia())
  const root = node('root'), errors = []
  let token
  globalThis.fetch = async (path, options) => {
    if (path === '/api/agent/conversations/start') return { ok: true, json: async () => JSON.parse(options.body) }
    if (path === '/api/agent/models') return { ok: true, json: async () => ({ models: [], default_model: 'test' }) }
    const body = JSON.parse(options.body)
    token ||= body.context_token
    return { ok: true, json: async () => path.endsWith('/answer/stream')
      ? { context_token: token, status: 'completed', task_status: 'partial', task_id: 'image-task', reply: '仅骨架已完成，内容尚未绘制。' }
      : { context_token: token, status: 'awaiting_user', session_id: 'supplement-image', clarification_id: 'image-question',
        clarification: { question: '请补充原图', options: [] }, reply: '请补充原图' } }
  }
  const app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
  app.config.errorHandler = error => errors.push(error)
  try {
    app.mount(root)
    walk(root).find(n => n.type === 'textarea').props['onUpdate:modelValue']('按原图绘制')
    await walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    for (let i = 0; i < 10; i++) await Vue.nextTick()
    assert.equal(walk(root).find(n => n.type === 'input' && n.props.type === 'file').props.disabled, false)
    walk(root).find(n => n.type === 'textarea').props['onUpdate:modelValue']('继续完成原任务')
    await walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    for (let i = 0; i < 10; i++) await Vue.nextTick()
    assert.ok(walk(root).some(n => String(n.text).includes('部分内容已应用，任务尚未完成')))
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.fetch = originalFetch
    if (originalDocumentClass === undefined) delete globalThis.Document
    else globalThis.Document = originalDocumentClass
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = originalShadowRoot
  }
})

test('全部菜单组件都有统一背景表单并可由 AI 整批修改，实际渲染和一次撤销保持一致', async () => {
  const saved = { observer: globalThis.ResizeObserver, documentClass: globalThis.Document, shadowRoot: globalThis.ShadowRoot }
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  setActivePinia(createPinia())
  const grid = useGridStore()
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h('app', [Vue.h(Screen, { layoutEditable: true }), Vue.h(Inspector)]) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 5; i++) await Vue.nextTick() }
  const targets = []
  try {
    app.mount(root)
    for (const definition of catalog.componentCatalog) {
      const id = grid.addComponent(definition.type)
      await settle()
      const basic = appearance.isBasicKind(definition.type)
      const prefix = basic ? 'style' : 'widget-background'
      for (const suffix of ['fill', 'bg-opacity', 'image-url', 'image-file', 'image-size', 'image-position', 'image-repeat']) {
        assert.ok(walk(root).some(n => n.props.id === `${prefix}-${suffix}`), `${definition.type}: ${suffix}`)
      }
      const capability = agentTools.getAgentCapabilities(grid).find(item => item.type === definition.type)
      assert.ok(capability.style_schema.properties[basic ? 'fill' : 'backgroundColor'])
      targets.push({ id, patch: { [basic ? 'fill' : 'backgroundColor']: '#123456', backgroundOpacity: .5, backgroundGradient: 'linear-gradient(90deg, #123456 0%, #abcdef 100%)', backgroundImage: 'https://example.com/shared-bg.png' } })
    }
    const before = JSON.stringify(grid.modules)
    const result = agentTools.executeAgentTools(grid, [{ id: 'all-backgrounds', name: 'update_component_style', arguments: { targets } }], agentTools.captureAgentContext(grid).fingerprint)
    assert.equal(result[0].ok, true)
    assert.equal(result[0].changed_ids.length, catalog.componentCatalog.length)
    await settle()
    for (const target of targets) {
      const item = walk(root).find(n => n.props['data-element-id'] === target.id)
      assert.ok(walk(item).some(n => n.style.backgroundColor === '#123456'), grid.getModuleById(target.id).componentType)
      assert.ok(walk(item).some(n => n.style.backgroundImage?.includes('shared-bg.png')))
      assert.ok(walk(item).some(n => n.style.backgroundImage?.includes('linear-gradient(90deg')))
      const frame = walk(item).find(n => n.props.class === 'custom-widget')
      if (frame) assert.equal(frame.style['--el-fill-color-blank'], 'transparent')
    }
    grid.undo()
    assert.equal(JSON.stringify(grid.modules), before)
    grid.redo()
    assert.equal(grid.modules.every(module => module.children[0].props.backgroundOpacity === .5), true)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    for (const [key, value] of [['ResizeObserver', saved.observer], ['Document', saved.documentClass], ['ShadowRoot', saved.shadowRoot]]) {
      if (value === undefined) delete globalThis[key]
      else globalThis[key] = value
    }
  }
})


test('Element Plus 实例样式、弹层标识、右侧分区、CSS 草稿与布局输入共享保存和撤销流程', async () => {
  const originalObserver = globalThis.ResizeObserver
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  setActivePinia(createPinia())
  const grid = useGridStore()
  const first = grid.addComponent('select')
  const second = grid.addComponent('select')
  const table = grid.addComponent('data-table')
  grid.updateWidgetSettings(first, { epPopupBackground: '#112233' })
  grid.updateWidgetSettings(second, { epPopupBackground: '#445566' })
  grid.selectModule(second)
  const root = node('root')
  const errors = []
  const app = renderer.createApp({ render: () => Vue.h('app', [Vue.h(Screen, { layoutEditable: true }), Vue.h(Inspector)]) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 4; i++) await Vue.nextTick() }
  const field = id => walk(root).find(n => n.props.id === id)
  const button = text => walk(root).find(n => n.type === 'button' && n.text === text)
  const css = () => walk(root).filter(n => n.type === 'style').map(n => n.props.textContent || '').join('\n')
  try {
    app.mount(root)
    await settle()
    for (const section of ['内容设置', '外观设置', '静态数据设置', '交互行为设置', '高级设置', '布局设置']) {
      assert.ok(walk(root).some(n => n.props['aria-label'] === section), section)
    }
    const selects = walk(root).filter(n => n.props['data-element-plus'] === 'ElSelect')
    const popperClasses = selects.map(n => n.props['popper-class'] || n.props.popperClass)
    assert.equal(popperClasses.length, 2)
    assert.notEqual(popperClasses[0], popperClasses[1])
    assert.ok(popperClasses.every(c => c.startsWith('canvas-theme ep-style-')))
    const scopes = popperClasses.map(c => c.split(' ')[1].replace(/-popper$/, ''))
    assert.ok(css().includes(`.${scopes[0]}-popper`))
    assert.ok(css().includes('#112233'))
    assert.ok(css().includes('#445566'))
    field('widget-epFontSize').props.onChange({ target: { value: '18' } })
    await settle()
    assert.equal(grid.getModuleById(second).children[0].props.epFontSize, 18)
    assert.ok(css().includes('font-size:18px'))
    assert.equal(grid.getModuleById(first).children[0].props.epFontSize, '')
    const invalid = ':scope + body { color:red; }'
    field('component-custom-css').props.onInput({ target: { value: invalid } })
    await settle()
    button('应用 CSS').props.onClick()
    await settle()
    assert.equal(grid.getModuleById(second).children[0].props.customCss, '')
    assert.equal(field('component-custom-css').props.value, invalid)
    assert.ok(walk(root).some(n => n.props.role === 'alert' && n.text.includes('尚未应用')))
    const source = ':popup .el-select-dropdown__item:hover { background-color: #778899; }'
    field('component-custom-css').props.onInput({ target: { value: source } })
    await settle()
    assert.equal(grid.getModuleById(second).children[0].props.customCss, '')
    button('应用 CSS').props.onClick()
    await settle()
    assert.equal(grid.getModuleById(second).children[0].props.customCss, source)
    assert.ok(css().includes(`.${scopes[1]}-popper .el-select-dropdown__item:hover`))
    grid.undo()
    await settle()
    assert.equal(field('component-custom-css').props.value, '')
    assert.ok(!css().includes('#778899'))
    grid.redo()
    await settle()
    assert.equal(field('component-custom-css').props.value, source)
    grid.selectModule(table)
    await settle()
    assert.equal(field('component-custom-css').props.value, '')
    field('widget-epHeaderBackground').props.onChange({ target: { value: '#123456' } })
    await settle()
    assert.ok(css().includes('--el-table-header-bg-color:#123456'))
    const oldX = grid.getModuleById(table).layout.x
    field('component-layout-x').props.onChange({ target: { value: '3' } })
    await settle()
    assert.equal(grid.getModuleById(table).layout.x, 3)
    grid.undo()
    await settle()
    assert.equal(grid.getModuleById(table).layout.x, oldX)
    grid.getModuleById(table).layout.draggable = false
    await settle()
    assert.equal(field('component-layout-x').props.disabled, true)
    const before = JSON.stringify(grid.getModuleById(table).layout)
    field('component-layout-x').props.onChange({ target: { value: '6' } })
    assert.equal(JSON.stringify(grid.getModuleById(table).layout), before)
    grid.removeModule(first)
    await settle()
    assert.ok(!css().includes(`.${scopes[0]}-popper`))
    assert.ok(css().includes(`.${scopes[1]}-popper`))
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (originalObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = originalObserver
  }
})


test('澄清问题展示选项，填入答案后发送到原任务并退出等待状态', async () => {
  const originalFetch = globalThis.fetch
  const savedDocument = globalThis.Document, savedShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  setActivePinia(createPinia())
  const root = node('root'), errors = []
  let token, requests = 0
  globalThis.fetch = async (path, options) => {
    if (path === '/api/agent/conversations/start') return { ok: true, json: async () => JSON.parse(options.body) }
    const body = JSON.parse(options.body)
    requests++
    if (requests === 1) {
      token = body.context_token
      return { ok: true, json: async () => ({ status: 'awaiting_user', session_id: 'sfc-question', clarification_id: 'q1', context_token: token,
        reply: '你要修改哪里？', clarification: { question: '你要修改哪里？', reason: '范围不明确', options: ['仅标题', '整个页面'] } }) }
    }
    assert.equal(path, '/api/agent/edit/sfc-question/answer/stream')
    assert.equal(body.answer, '仅标题')
    return { ok: true, json: async () => ({ status: 'completed', context_token: token, reply: '已收到补充' }) }
  }
  const app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 10; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    const input = () => walk(root).find(n => n.type === 'textarea')
    const submit = () => walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    input().props['onUpdate:modelValue']('修改一下')
    await submit()
    await settle()
    assert.ok(walk(root).some(n => n.props['aria-label'] === '等待你补充信息'))
    walk(root).find(n => n.type === 'button' && n.text === '仅标题').props.onClick()
    await settle()
    assert.equal(input().props.value, '仅标题')
    await submit()
    await settle()
    assert.equal(requests, 2)
    assert.ok(!walk(root).some(n => n.props['aria-label'] === '等待你补充信息'))
    assert.ok(walk(root).some(n => n.props.innerHTML === '已收到补充'))
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.fetch = originalFetch
    if (savedDocument === undefined) delete globalThis.Document
    else globalThis.Document = savedDocument
    if (savedShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = savedShadowRoot
  }
})


test('工具参数解析失败保留过程文字，同时明确显示未执行与错误分类', async () => {
  const originalFetch = globalThis.fetch
  const savedDocument = globalThis.Document, savedShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  setActivePinia(createPinia())
  const grid = useGridStore(), before = JSON.stringify(grid.modules)
  const root = node('root'), errors = []
  globalThis.fetch = async (path, options) => path === '/api/agent/conversations/start'
    ? { ok: true, json: async () => JSON.parse(options.body) }
    : new Response([
    { type: 'phase', phase: 'planning', message: '正在生成方案，尚未执行本轮画布修改' },
    { type: 'delta', text: '现在一并提交修改' },
    { type: 'phase', phase: 'retrying', message: '正在重新生成，本轮未执行' },
    { type: 'error', message: '模型工具参数不是合法 JSON（tool_arguments_json）' },
  ].map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
  const app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
  app.config.errorHandler = error => errors.push(error)
  try {
    app.mount(root)
    walk(root).find(n => n.type === 'textarea').props['onUpdate:modelValue']('修改图表网格线')
    await walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    for (let i = 0; i < 10; i++) await Vue.nextTick()
    assert.ok(walk(root).some(n => n.props.role === 'status' && String(n.text).includes('处理已停止，本次未执行')))
    assert.ok(walk(root).some(n => n.props.role === 'alert' && String(n.text).includes('tool_arguments_json')))
    assert.ok(walk(root).some(n => String(n.props.innerHTML).includes('现在一并提交修改')))
    assert.equal(JSON.stringify(grid.modules), before)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.fetch = originalFetch
    if (savedDocument === undefined) delete globalThis.Document
    else globalThis.Document = savedDocument
    if (savedShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = savedShadowRoot
  }
})


test('编辑模式每个组件始终有辅助轮廓，预览隐藏且保留真实边框', async () => {
  const savedObserver = globalThis.ResizeObserver
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  setActivePinia(createPinia())
  const grid = useGridStore()
  const a = grid.addComponent('text'), b = grid.addComponent('metric-card')
  grid.updateBasicStyle(a, { borderStyle: 'dashed', stroke: '#112233' })
  grid.selectModules([])
  const editable = Vue.ref(true), root = node('root'), errors = []
  const app = renderer.createApp({ render: () => Vue.h(Screen, { layoutEditable: editable.value }) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 5; i++) await Vue.nextTick() }
  const outlines = () => walk(root).filter(n => n.props.class?.split(' ').includes('has-editor-outline'))
  try {
    app.mount(root)
    await settle()
    assert.equal(outlines().length, 2)
    grid.selectModules([b])
    await settle()
    assert.equal(outlines().length, 2)
    const before = JSON.stringify(grid.modules)
    editable.value = false
    await settle()
    assert.equal(outlines().length, 0)
    assert.ok(!walk(root).some(n => n.props.class?.split(' ').includes('is-selected')))
    assert.equal(walk(root).find(n => n.props.class?.split(' ').includes('surface')).style.borderStyle, 'dashed')
    assert.equal(JSON.stringify(grid.modules), before)
    editable.value = true
    await settle()
    assert.equal(outlines().length, 2)
    assert.deepEqual(errors, [])
  } finally { app.unmount(); globalThis.ResizeObserver = savedObserver }
})


test('注册表单校验重复密码，成功后转到登录页并清空密码', async () => {
  const savedDocument = globalThis.Document, savedShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  const route = Vue.reactive({ name: 'register', query: {} }), calls = [], navigation = []
  const Auth = sfc('src/views/Auth.vue', {
    'vue-router': { useRoute: () => route, useRouter: () => ({ replace: async value => { navigation.push(value) } }) },
    '../utils/auth.js': { validateAccount: (user, password, confirm) => password === confirm ? '' : '两次输入的密码不一致',
      register: async (...args) => { calls.push(args) }, login: async () => {} },
  })
  const root = node('root'), errors = []
  const app = renderer.createApp({ render: () => Vue.h(Auth) })
  app.component('RouterLink', Vue.defineComponent({ setup: (_, { slots }) => () => Vue.h('a', slots.default?.()) }))
  app.config.errorHandler = error => errors.push(error)
  try {
    app.mount(root)
    const field = id => walk(root).find(n => n.props.id === id)
    const submit = () => walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    field('auth-username').props['onUpdate:modelValue']('new-user')
    field('auth-password').props['onUpdate:modelValue']('password123')
    field('auth-confirmation').props['onUpdate:modelValue']('different')
    await submit(); await Vue.nextTick()
    assert.equal(calls.length, 0)
    assert.ok(walk(root).some(n => n.props.role === 'alert' && n.text.includes('不一致')))
    field('auth-confirmation').props['onUpdate:modelValue']('password123')
    await submit(); await Vue.nextTick()
    assert.deepEqual(calls, [['new-user', 'password123']])
    assert.equal(navigation[0].name, 'login')
    assert.equal(field('auth-password').props.value, '')
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (savedDocument === undefined) delete globalThis.Document
    else globalThis.Document = savedDocument
    if (savedShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = savedShadowRoot
  }
})


test('账号菜单核对新密码后提交，成功后跳转登录页', async () => {
  const savedDocument = globalThis.Document, savedShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  const calls = [], navigation = []
  const Account = sfc('src/components/account/AccountMenu.vue', {
    'vue-router': { useRouter: () => ({ replace: async value => { navigation.push(value) } }) },
    'element-plus': { ElDialog: Vue.defineComponent({ props: ['modelValue'], setup: (props, { slots }) => () => props.modelValue ? Vue.h('dialog', slots.default?.()) : null }) },
    '../../utils/auth.js': { authState: Vue.reactive({ user: { username: 'editor' } }),
      validateAccount: (_, password, confirm) => password === confirm ? '' : '两次输入的密码不一致',
      changePassword: async (...args) => { calls.push(args) }, logout: async () => {} },
  })
  const root = node('root'), errors = []
  const app = renderer.createApp({ render: () => Vue.h(Account) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 5; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    walk(root).find(n => n.type === 'button' && n.text === '修改密码').props.onClick()
    await settle()
    const field = id => walk(root).find(n => n.props.id === id)
    const submit = () => walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    field('account-old-password').props['onUpdate:modelValue']('old-password')
    field('account-new-password').props['onUpdate:modelValue']('new-password')
    field('account-confirm-password').props['onUpdate:modelValue']('different')
    await submit(); await settle()
    assert.equal(calls.length, 0)
    field('account-confirm-password').props['onUpdate:modelValue']('new-password')
    await submit(); await settle()
    assert.deepEqual(calls, [['old-password', 'new-password']])
    assert.deepEqual(navigation, [{ name: 'login', query: { changed: '1' } }])
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (savedDocument === undefined) delete globalThis.Document
    else globalThis.Document = savedDocument
    if (savedShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = savedShadowRoot
  }
})


test('用户名左侧头像可选择上传，成功后即时显示并在加载失败时回退', async () => {
  const state = Vue.reactive({ user: { id: 7, username: 'editor', avatar_url: '' } })
  const address = `/api/auth/avatars/${'a'.repeat(32)}.png`, uploads = []
  const Account = sfc('src/components/account/AccountMenu.vue', {
    'vue-router': { useRouter: () => ({ replace: async () => {} }) },
    'element-plus': { ElDialog: Vue.defineComponent({ setup: () => () => null }) },
    '../../utils/auth.js': { authState: state, changePassword: async () => {}, logout: async () => {}, validateAccount: () => '',
      uploadAvatar: async file => { uploads.push(file); state.user.avatar_url = address } },
  })
  const root = node('root'), errors = []
  const app = renderer.createApp({ render: () => Vue.h(Account) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 5; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    const input = walk(root).find(n => n.type === 'input' && n.props.type === 'file')
    let opened = false
    input.click = () => { opened = true }
    walk(root).find(n => n.props['aria-label'] === '上传用户头像').props.onClick()
    assert.equal(opened, true)
    const file = { name: 'avatar.png', type: 'image/png', size: 100 }
    const target = { files: [file], value: 'avatar.png' }
    await input.props.onChange({ target }); await settle()
    assert.deepEqual(uploads, [file])
    assert.equal(target.value, '')
    const avatar = walk(root).find(n => n.type === 'img' && n.props.alt === '用户头像')
    assert.equal(avatar.props.src, address)
    assert.ok(walk(root).some(n => n.props.role === 'status' && n.text === '头像已更新'))
    avatar.props.onError(); await settle()
    assert.ok(!walk(root).some(n => n.type === 'img'))
    assert.deepEqual(errors, [])
  } finally { app.unmount() }
})

test('模板菜单加载数据库缩略图，点击后读取JSON并创建独立页面', async () => {
  setActivePinia(createPinia())
  const grid = useGridStore(), projects = useProjectStore()
  grid.addComponent('text')
  const doc = grid.exportTemplateDocument(), sourceId = projects.activePage.id
  const sourceModules = JSON.stringify(grid.modules)
  let applied = false
  const component = sfc('src/components/editor/TemplateLibrary.vue', {
    '../../utils/templates.js': { templatesRevision: Vue.ref(0),
      listTemplates: async () => [{ id: 'a'.repeat(32), name: '蓝色模板', thumbnail_url: 'https://api.example.com/api/template-thumbnails/test.png', description: '示例', tags: ['监控'] }],
      getTemplate: async id => { assert.equal(id, 'a'.repeat(32)); return { name: '蓝色模板', canvas_json: doc } } },
    '../../stores/gridStore.js': { useGridStore }, '../../stores/projectStore.js': { useProjectStore },
    'element-plus': { ElMessage: { success() {}, error(message) { throw new Error(message) } } },
  })
  const root = node('root'), app = renderer.createApp({ render: () => Vue.h(component, { onApplied: () => { applied = true } }) })
  try {
    app.mount(root)
    for (let i = 0; i < 6; i++) await Vue.nextTick()
    assert.equal(walk(root).find(n => n.type === 'img').props.src, 'https://api.example.com/api/template-thumbnails/test.png')
    await walk(root).find(n => n.props.class === 'template-card').props.onClick()
    await Vue.nextTick()
    assert.ok(applied)
    assert.notEqual(projects.activePage.id, sourceId)
    assert.equal(JSON.stringify(projects.activeProject.pages.find(p => p.id === sourceId).modules), sourceModules)
    assert.equal(grid.modules[0].children[0].props.text, doc.modules[0].children[0].props.text)
  } finally { app.unmount() }
})

test('预览后保存模板捕获当前JSON和缩略图，提交用户填写的信息', async () => {
  setActivePinia(createPinia())
  const grid = useGridStore(), projects = useProjectStore()
  grid.addComponent('text')
  const originalDocument = globalThis.document
  const originalDocumentClass = globalThis.Document, originalShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}; globalThis.ShadowRoot = class {}
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL
  const stage = {}
  globalThis.document = { querySelector: selector => { assert.equal(selector, '.canvas-stage'); return stage } }
  URL.createObjectURL = () => 'blob:thumbnail'; URL.revokeObjectURL = () => {}
  let saved
  const component = sfc('src/components/editor/SaveTemplateButton.vue', {
    '../../utils/captureCanvas.js': { captureCanvas: async element => { assert.equal(element, stage); return new Blob(['png'], { type: 'image/png' }) } },
    '../../utils/templates.js': { saveTemplate: async payload => { saved = payload } },
    '../../stores/gridStore.js': { useGridStore }, '../../stores/projectStore.js': { useProjectStore },
    'element-plus': { ElDialog: Vue.defineComponent({ props: ['modelValue'], setup: (p, { slots }) => () => p.modelValue ? Vue.h('dialog', {}, slots.default?.()) : null }),
      ElMessage: { success() {}, error(message) { throw new Error(message) } } },
  })
  const preview = Vue.ref(false)
  const root = node('root'), app = renderer.createApp({ render: () => Vue.h(component, { preview: preview.value }) })
  try {
    app.mount(root)
    assert.equal(walk(root).find(n => n.props.class === 'save-template-button').props.disabled, true)
    preview.value = true; await Vue.nextTick()
    await walk(root).find(n => n.props.class === 'save-template-button').props.onClick()
    await Vue.nextTick()
    assert.ok(walk(root).some(n => n.type === 'img' && n.props.src === 'blob:thumbnail'))
    const inputs = walk(root).filter(n => n.type === 'input' && n.props.type !== 'file')
    inputs[0].props['onUpdate:modelValue']('运维模板')
    inputs[1].props['onUpdate:modelValue']('蓝色，监控')
    await walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    assert.equal(saved.name, '运维模板')
    assert.deepEqual(saved.tags, ['蓝色', '监控'])
    assert.equal(saved.document.modules.length, 1)
    assert.equal(saved.thumbnail.type, 'image/png')
    assert.equal(projects.activePage.modules.length, 1)
  } finally {
    await Vue.nextTick()
    app.unmount(); URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument
    if (originalDocumentClass === undefined) delete globalThis.Document; else globalThis.Document = originalDocumentClass
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot; else globalThis.ShadowRoot = originalShadowRoot
  }
})

test('旧页面使用单组件选择，轮播预览点击、自动播放和悬停均不写入存档', async () => {
  const originalObserver = globalThis.ResizeObserver, originalSetInterval = globalThis.setInterval
  const originalClearInterval = globalThis.clearInterval, originalNow = Date.now
  const timers = []
  let now = 1000
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.setInterval = callback => { timers.push(callback); return timers.length }
  globalThis.clearInterval = () => {}
  Date.now = () => now
  setActivePinia(createPinia())
  const grid = useGridStore(), editable = Vue.ref(true)
  grid.insertDataComposition('progress-gauge', { x: 2, y: 2 })
  const progressId = grid.selectedGroup.id
  const root = node('root'), errors = []
  const app = renderer.createApp({ render: () => Vue.h('app', [Vue.h(Screen, { layoutEditable: editable.value }), Vue.h(Inspector)]) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 4; i++) await Vue.nextTick() }
  try {
    app.mount(root); await settle()
    const config = walk(root).find(n => n.props['aria-label'] === '组合组件配置')
    assert.equal(config, undefined)
    grid.selectCanvasModule(grid.getGroupById(progressId).anchorId)
    await settle()
    assert.equal(grid.selectedIds.length, 1)
    grid.selectCanvasModules([])
    grid.insertComponent('carousel', { x: 30, y: 30 })
    const groupId = grid.selectedGroup.id
    grid.updateCompositionSettings(groupId, { autoplay: true, interval: 1000 })
    const [first, second] = grid.getGroupById(groupId).composition.settings.pages
    editable.value = false; await settle()
    const stored = JSON.stringify(grid.exportTemplateDocument())
    timers[0](); now += 1100; timers[0](); await settle()
    assert.equal(grid.getCompositionSlot(grid.getGroupById(groupId)), second.id)
    const background = grid.getGroupById(groupId).anchorId
    const item = () => walk(root).find(n => n.props['data-element-id'] === background)
    item().props.onMouseenter(); now += 1100; timers[0](); await settle()
    assert.equal(grid.getCompositionSlot(grid.getGroupById(groupId)), second.id)
    item().props.onMouseleave(); now += 1100; timers[0](); await settle()
    assert.equal(grid.getCompositionSlot(grid.getGroupById(groupId)), first.id)
    const buttonId = grid.getGroupById(groupId).members.find(m => m.part === `page:${second.id}:button`).elementId
    const buttonNode = walk(root).find(n => n.props['data-element-id'] === buttonId)
    walk(buttonNode).find(n => n.props.class?.includes('grid-item-container')).props.onClick()
    await settle()
    assert.equal(grid.getCompositionSlot(grid.getGroupById(groupId)), second.id)
    const inactive = grid.getGroupById(groupId).members.find(m => m.part === `page:${first.id}:text`).elementId
    assert.equal(walk(root).find(n => n.props['data-element-id'] === inactive).style.visibility, 'hidden')
    assert.equal(JSON.stringify(grid.exportTemplateDocument()), stored)
    editable.value = true; await settle()
    assert.equal(grid.getCompositionSlot(grid.getGroupById(groupId)), first.id)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.ResizeObserver = originalObserver
    globalThis.setInterval = originalSetInterval
    globalThis.clearInterval = originalClearInterval
    Date.now = originalNow
  }
})

test('窗口预览隐藏编辑器并整张缩放，全屏退出和Esc恢复编辑，不写画布历史', async () => {
  const originalDocument = globalThis.document, originalObserver = globalThis.ResizeObserver
  const listeners = new Map(), observers = []
  const dispatch = name => { for (const handler of listeners.get(name) || []) handler() }
  const doc = { fullscreenElement: null, documentElement: {},
    addEventListener(name, handler) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(handler) },
    removeEventListener(name, handler) { listeners.get(name)?.delete(handler) },
    async exitFullscreen() { doc.fullscreenElement = null; dispatch('fullscreenchange') },
  }
  doc.documentElement.requestFullscreen = async () => { doc.fullscreenElement = doc.documentElement; dispatch('fullscreenchange') }
  globalThis.document = doc
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; observers.push(this) } observe() {} disconnect() {} }
  setActivePinia(createPinia())
  const grid = useGridStore(), root = node('root'), errors = []
  grid.addComponent('text')
  const content = JSON.stringify(grid.modules)
  const app = renderer.createApp({ render: () => Vue.h(EditorLayout, {}, {
    default: ({ preview, previewSize, previewFit }) => Vue.h(Screen, { layoutEditable: !preview, previewSize, previewFit }),
  }) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 6; i++) await Vue.nextTick() }
  const header = () => walk(root).find(n => n.type === 'header')
  const headerButton = name => walk(header()).find(n => n.type === 'button' && n.text === name)
  const toolbar = () => walk(root).find(n => n.props['aria-label'] === '预览操作')
  const stage = () => walk(root).find(n => n.props.class === 'canvas-stage')
  try {
    app.mount(root)
    await settle()
    const design = { ...grid.canvasSize }
    walk(root).find(n => n.props['aria-label'] === '多选元素').props.onClick()
    await settle()
    headerButton('预览画布').props.onClick()
    await settle()
    assert.equal(header().style.display, 'none')
    assert.ok(toolbar())
    assert.equal(walk(root).some(n => n.props['aria-label'] === '画布工具栏'), false)
    assert.ok(!walk(root).some(n => n.props.class?.includes('has-editor-outline')))
    const canvas = walk(root).find(n => n.props.class?.includes('screen-canvas'))
    canvas.clientWidth = 1920; canvas.clientHeight = 1080
    for (const observer of observers) observer.callback()
    await settle()
    assert.equal(stage().props.style.transform, 'scale(1.6, 1.35)')
    assert.equal(stage().props.style.left, '0px')
    assert.equal(stage().props.style.top, '0px')
    const fit = walk(toolbar()).find(n => n.props['aria-label'] === '预览适配方式')
    fit.props['onUpdate:modelValue']('contain')
    await settle()
    assert.equal(stage().props.style.transform, 'scale(1.35)')
    assert.equal(stage().props.style.left, '150px')
    fit.props['onUpdate:modelValue']('fill')
    await settle()
    assert.equal(stage().props.style.top, '0px')
    assert.deepEqual(grid.canvasSize, design)
    await walk(toolbar()).find(n => n.text === '全屏预览').props.onClick()
    await settle()
    assert.equal(doc.fullscreenElement, doc.documentElement)
    assert.ok(toolbar())
    await doc.exitFullscreen() // 模拟浏览器原生 Esc 退出全屏。
    await settle()
    assert.equal(toolbar(), undefined)
    assert.notEqual(header().style.display, 'none')
    assert.equal(walk(root).find(n => n.props['aria-label'] === '多选元素').props['aria-pressed'], false)
    assert.ok(!stage().props.style)
    headerButton('预览画布').props.onClick()
    await settle()
    for (const handler of listeners.get('keydown')) handler({ key: 'Escape', preventDefault() {}, target: { closest: () => null } })
    await settle()
    assert.equal(toolbar(), undefined)
    delete doc.documentElement.requestFullscreen
    await headerButton('全屏预览').props.onClick()
    await settle()
    assert.ok(toolbar())
    assert.ok(previewWarnings.some(message => message.includes('不支持全屏')))
    assert.equal(JSON.stringify(grid.modules), content)
    grid.undo()
    assert.equal(grid.modules.length, 0)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.document = originalDocument
    globalThis.ResizeObserver = originalObserver
  }
})

test('聊天图片上传预览、移除、仅图片发送及失败重试保留附件', async () => {
  const savedDocument = globalThis.Document, savedShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  setActivePinia(createPinia())
  const root = node('root'), errors = []
  const originalFetch = globalThis.fetch, originalReader = globalThis.FileReader, originalImage = globalThis.Image
  globalThis.FileReader = class {
    readAsDataURL() { this.result = 'data:image/png;base64,test'; this.onload() }
  }
  globalThis.Image = class { async decode() {} }
  let fail = true, request
  globalThis.fetch = async (path, options) => {
    if (path === '/api/agent/conversations/start') return { ok: true, json: async () => JSON.parse(options.body) }
    request = JSON.parse(options.body)
    return fail ? { ok: false, status: 502, json: async () => ({ detail: '模型不可用' }) }
      : { ok: true, json: async () => ({ status: 'completed', context_token: request.context_token, reply: '图片分析完成' }) }
  }
  const app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 10; i++) await Vue.nextTick() }
  try {
    app.mount(root)
    const upload = async () => {
      const file = walk(root).find(n => n.type === 'input' && n.props.type === 'file')
      await file.props.onChange({ target: { files: [{ name: '参考.png', type: 'image/png', size: 20 }], value: 'file' } })
      await settle()
    }
    await upload()
    assert.ok(walk(root).some(n => n.type === 'img' && n.props.alt === '参考.png'))
    walk(root).find(n => n.props['aria-label'] === '移除图片 参考.png').props.onClick()
    await settle()
    assert.ok(!walk(root).some(n => n.type === 'img'))
    await upload()
    const submit = () => walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    await submit()
    await settle()
    assert.equal(request.messages[0].content, '请分析这些参考图片。')
    assert.equal(request.images[0].name, '参考.png')
    assert.ok(walk(root).some(n => n.props['aria-label'] === '待发送图片'))
    fail = false
    await submit()
    await settle()
    assert.ok(!walk(root).some(n => n.props['aria-label'] === '待发送图片'))
    assert.ok(walk(root).some(n => n.props.innerHTML === '图片分析完成'))
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    if (savedDocument === undefined) delete globalThis.Document; else globalThis.Document = savedDocument
    if (savedShadowRoot === undefined) delete globalThis.ShadowRoot; else globalThis.ShadowRoot = savedShadowRoot
    globalThis.fetch = originalFetch; globalThis.FileReader = originalReader; globalThis.Image = originalImage
  }
})

test('AI 对话框选择模型、累计用量、失败保留与清空形成完整交互', async () => {
  setActivePinia(createPinia())
  const originalFetch = globalThis.fetch
  const originalDocumentClass = globalThis.Document, originalShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  delete globalThis.__aiEditorChatModel
  let controller, token, requestBody
  let clearFails = true
  let catalog = { default_model: 'default-model', models: [{ id: 'default-model' }, { id: 'chosen-model' }, { id: 'glm-5.4' }] }
  const startedConversations = []
  const requestHeaders = []
  const encode = event => new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)
  globalThis.fetch = async (path, options = {}) => {
    if (path === '/api/agent/conversations/start') {
      startedConversations.push(JSON.parse(options.body).conversation_id)
      return { ok: true, json: async () => JSON.parse(options.body) }
    }
    if (path === '/api/agent/conversations/clear') {
      const payload = JSON.parse(options.body)
      return { ok: !clearFails, json: async () => ({ conversation_id: payload.next_conversation_id }) }
    }
    if (path === '/api/agent/models') return { ok: true, json: async () => catalog }
    requestHeaders.push(options.headers)
    requestBody = JSON.parse(options.body)
    token = requestBody.context_token
    return new Response(new ReadableStream({ start(value) { controller = value } }), { headers: { 'content-type': 'text/event-stream' } })
  }
  const root = node('root')
  const errors = []
  let app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
  app.config.errorHandler = error => errors.push(error)
  const field = id => walk(root).find(n => n.props.id === id)
  const text = () => walk(root).map(n => n.text).join(' ')
  const settle = async () => { await new Promise(resolve => setImmediate(resolve)); await Vue.nextTick() }
  const send = () => walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  try {
    app.mount(root)
    await settle()
    assert.equal(startedConversations.length, 1)
    assert.equal(field('ai-chat-model').type, 'select')
    assert.equal(field('ai-chat-model').props.value, 'default-model')
    assert.deepEqual(field('ai-chat-model').children.filter(n => n.type === 'option').map(n => n.props.value),
      ['default-model', 'chosen-model', 'glm-5.4'], '只显示网关返回的模型')
    field('ai-chat-model').props.onChange({ target: { value: 'chosen-model' } })
    field('ai-chat-input').props['onUpdate:modelValue']('你好')
    const first = send()
    await settle()
    assert.equal(requestBody.model_name, 'chosen-model')
    assert.equal(field('ai-chat-model').props.disabled, true)
    const stopButton = walk(root).find(n => n.type === 'button' && n.text === '停止')
    assert.ok(stopButton, '发送中应把发送按钮切换为停止')
    assert.equal(stopButton.props.disabled, false)
    const usage = { type: 'usage', model_call_id: 'ui-call-1', model: 'chosen-model', input_tokens: 100, output_tokens: 20, total_tokens: 120 }
    controller.enqueue(encode(usage))
    controller.enqueue(encode(usage))
    controller.enqueue(encode({ type: 'result', data: { status: 'completed', context_token: token, reply: '你好' } }))
    controller.enqueue(encode({ type: 'done' }))
    controller.close()
    await first
    await settle()
    assert.match(text(), /当前对话累计：120 Token/)
    assert.match(text(), /本轮耗时/)
    assert.ok(walk(root).some(n => n.type === 'button' && n.text === '发送'), '结束后恢复发送按钮')
    assert.match(text(), /本条回复：120 Token/)
    assert.match(text(), /chosen-model/)
    assert.equal(field('ai-chat-model').props.disabled, false)
    field('ai-chat-input').props['onUpdate:modelValue']('继续')
    const second = send()
    await settle()
    controller.enqueue(encode({ ...usage, model_call_id: 'ui-call-2', input_tokens: 50, output_tokens: 10, total_tokens: 60 }))
    controller.enqueue(encode({ type: 'error', message: '后续模型失败' }))
    controller.close()
    await second
    await settle()
    assert.match(text(), /当前对话累计：180 Token/)
    assert.match(text(), /后续模型失败/)
    app.unmount()
    app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
    app.config.errorHandler = error => errors.push(error)
    app.mount(root)
    await settle()
    assert.match(text(), /当前对话累计：180 Token/)
    assert.equal(startedConversations.length, 2, '重新挂载后为同一对话重新登记日志')
    field('ai-chat-input').props['onUpdate:modelValue']('刷新后继续')
    const third = send()
    await settle()
    assert.equal(requestBody.messages[0].content, '你好')
    assert.equal(requestBody.messages.at(-1).content, '刷新后继续')
    assert.equal(new Set(requestHeaders.map(headers => headers['X-Conversation-ID'])).size, 1)
    assert.equal(new Set(requestHeaders.map(headers => headers['X-Turn-ID'])).size, 3)
    assert.equal(requestHeaders.at(-1)['X-Conversation-ID'], requestHeaders[0]['X-Conversation-ID'])
    controller.enqueue(encode({ type: 'result', data: { status: 'completed', context_token: token, reply: '继续回答' } }))
    controller.enqueue(encode({ type: 'done' }))
    controller.close()
    await third
    await settle()
    await walk(root).find(n => n.type === 'button' && n.text === '清空对话').props.onClick()
    await settle()
    assert.match(text(), /当前对话累计：180 Token/)
    assert.match(text(), /清空对话未完成/)
    clearFails = false
    await walk(root).find(n => n.type === 'button' && n.text === '清空对话').props.onClick()
    await settle()
    assert.match(text(), /当前对话累计：尚无用量记录/)
    assert.equal(field('ai-chat-model').props.value, 'chosen-model')
    app.unmount()
    app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: true }) })
    app.config.errorHandler = error => errors.push(error)
    app.mount(root)
    await settle()
    assert.equal(startedConversations.length, 3, '清空后重新挂载会登记新对话日志')
    assert.notEqual(startedConversations.at(-1), startedConversations[0])
    field('ai-chat-model').props.onChange({ target: { value: 'glm-5.4' } })
    field('ai-chat-input').props['onUpdate:modelValue']('使用 GLM')
    const glmTurn = send()
    await settle()
    assert.equal(requestBody.model_name, 'glm-5.4')
    assert.notEqual(requestHeaders.at(-1)['X-Conversation-ID'], requestHeaders[0]['X-Conversation-ID'])
    controller.enqueue(encode({ type: 'result', data: { status: 'completed', context_token: token, reply: 'GLM 回复' } }))
    controller.enqueue(encode({ type: 'done' }))
    controller.close()
    await glmTurn
    await walk(root).find(n => n.type === 'button' && n.text === '刷新模型').props.onClick()
    await settle()
    assert.equal(field('ai-chat-model').props.value, 'glm-5.4', '刷新目录保留当前模型')
    assert.ok(field('ai-chat-model').children.some(n => n.type === 'option' && n.props.value === 'glm-5.4'))
    catalog = { default_model: 'default-model', models: [{ id: 'new-model' }] }
    await walk(root).find(n => n.type === 'button' && n.text === '刷新模型').props.onClick()
    await settle()
    assert.equal(field('ai-chat-model').props.value, 'new-model', '旧选择不在新目录时改选可用模型')
    assert.deepEqual(field('ai-chat-model').children.filter(n => n.type === 'option').map(n => n.props.value), ['new-model'])
    catalog = { default_model: 'default-model', models: [], warning: '暂时无法获取模型列表' }
    await walk(root).find(n => n.type === 'button' && n.text === '刷新模型').props.onClick()
    await settle()
    assert.equal(field('ai-chat-model').props.value, '')
    assert.equal(field('ai-chat-model').props.disabled, true)
    assert.match(text(), /暂时无法获取模型列表/)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.fetch = originalFetch
    delete globalThis.__aiEditorChatModel
    if (originalDocumentClass === undefined) delete globalThis.Document
    else globalThis.Document = originalDocumentClass
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot
    else globalThis.ShadowRoot = originalShadowRoot
  }
})

test('空白对话先初始化日志再发送，初始化失败保留输入，面板开关不重复清日志', async () => {
  setActivePinia(createPinia())
  const originalFetch = globalThis.fetch
  const savedDocument = globalThis.Document, savedShadowRoot = globalThis.ShadowRoot
  globalThis.Document = class {}
  globalThis.ShadowRoot = class {}
  const paths = [], errors = []
  let finishStart
  let failing = true
  globalThis.fetch = async (path, options = {}) => {
    paths.push(path)
    if (path === '/api/agent/conversations/start') {
      if (failing) return await new Promise(resolve => { finishStart = () => resolve({ ok: false, json: async () => null }) })
      return { ok: true, json: async () => JSON.parse(options.body) }
    }
    if (path === '/api/agent/models') return { ok: true, json: async () => ({ models: [] }) }
    return { ok: true, json: async () => ({ status: 'completed', context_token: JSON.parse(options.body).context_token, reply: '已回答' }) }
  }
  const visible = Vue.ref(true), root = node('root')
  const app = renderer.createApp({ render: () => Vue.h(AiChatDialog, { modelValue: visible.value }) })
  app.config.errorHandler = error => errors.push(error)
  const settle = async () => { for (let i = 0; i < 15; i++) await Vue.nextTick() }
  const send = () => walk(root).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
  try {
    app.mount(root)
    walk(root).find(n => n.type === 'textarea').props['onUpdate:modelValue']('继续测试')
    const first = send()
    await settle()
    assert.deepEqual(paths, ['/api/agent/conversations/start'], '初始化完成前不发模型目录或编辑请求')
    finishStart()
    await first
    await settle()
    assert.equal(walk(root).find(n => n.type === 'textarea').props.value, '继续测试')
    assert.ok(walk(root).some(n => n.props.role === 'alert' && n.text.includes('日志初始化失败')))
    failing = false
    await send()
    await settle()
    assert.ok(paths.includes('/api/agent/edit/stream'))
    assert.equal(paths.filter(path => path.endsWith('/conversations/start')).length, 2)
    visible.value = false
    await settle()
    visible.value = true
    await settle()
    assert.equal(paths.filter(path => path.endsWith('/conversations/start')).length, 2)
    assert.deepEqual(errors, [])
  } finally {
    app.unmount()
    globalThis.fetch = originalFetch
    if (savedDocument === undefined) delete globalThis.Document; else globalThis.Document = savedDocument
    if (savedShadowRoot === undefined) delete globalThis.ShadowRoot; else globalThis.ShadowRoot = savedShadowRoot
  }
})
