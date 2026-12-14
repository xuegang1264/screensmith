import { createConversationId, getReferenceTaskRequest } from './chatConversation.js'
import { getLayoutPresets, createLayoutContent } from '../components/editor/layouts/catalog.js'
import { gradientDescription } from './backgroundGradient.js'
import { prepareComponentAddition } from './componentCreation.js'
import { compositionTypes, compositionSettingsSchema, normalizeCompositionSettings, normalizeCompositionLayout, isRankingProgressDataPatch } from './compositionSchema.js'
import { compositionTextPatch } from './compositions.js'
import { getElementStyleParts } from './elementStyle.js'
import { readAgentStream } from './agentStream.js'
import { templateReadTools, readAgentTemplate } from './agentTemplates.js'
import { getTemplate } from './templates.js'
import { instantiateTemplate } from './canvasTemplates.js'
import { authState } from './auth.js'
import { componentCatalog, componentCategories, editableTextTypes } from '../components/widgets/catalog.js'
import { getBasicAppearance, isBasicKind, normalizeBasicAppearance } from './basicAppearance.js'
import { widgetSettings, getWidgetFields, getWidgetFieldSection, normalizeWidgetSettings } from './widgetSettings.js'

const objectSchema = properties => ({ type: 'object', properties, additionalProperties: false })
const numberSchema = (minimum, maximum) => ({ type: 'number', minimum, maximum })
const enumSchema = values => ({ type: 'string', enum: values })
const isStyleField = field => getWidgetFieldSection(field) === 'appearance' || ['css', 'chart-json'].includes(field.type)
const basicEnums = {
  borderStyle: ['solid', 'dashed', 'dotted', 'none'], backgroundSize: ['cover', 'contain', 'auto', 'fill'],
  backgroundPosition: ['center', 'top', 'bottom', 'left', 'right'], backgroundRepeat: ['no-repeat', 'repeat', 'repeat-x', 'repeat-y'],
  imageFit: ['contain', 'cover', 'fill'], fontStyle: ['normal', 'italic'], fontFamily: ['system-ui', 'sans-serif', 'serif', 'monospace', 'Microsoft YaHei', 'PingFang SC'], fontWeight: ['300', '400', '500', '600', '700', '800', '900'], textAlign: ['left', 'center', 'right'],
}
const ranges = { borderWidth: [0, 40], borderRadius: [0, 500], opacity: [0, 1], backgroundOpacity: [0, 1], fontSize: [8, 200], letterSpacing: [-20, 100], lineHeight: [.5, 5], padding: [0, 100] }
const rawFieldSchema = field => {
  if (field.type === 'style-number') return { anyOf: [numberSchema(field.min, field.max), { type: 'string', enum: [''] }], description: `${field.label}，空字符串恢复默认` }
  if (field.type === 'gradient') return { type: 'string', maxLength: 2000 }
  if (field.type === 'css') return { type: 'string', maxLength: 10000, description: field.description }
  if (field.type === 'checkbox') return { type: 'boolean' }
  if (field.type === 'number') return numberSchema(field.min, field.max)
  if (field.type === 'optional-number') return { type: 'string', maxLength: 100 }
  if (field.type === 'select') return enumSchema(field.options.map(item => item.value))
  if (field.type === 'color' && !field.alpha && !field.style) return { type: 'string', pattern: field.clearable ? '^(?:#[0-9a-fA-F]{6}|transparent)$' : '^#[0-9a-fA-F]{6}$' }
  if (field.type === 'chart-json') return { type: 'object', description: 'ECharts高级JSON，支持series.type=pie和radius数组实现环形图。series数组整体替换；饼图同时设置xAxis:[]、yAxis:[]、grid:[]，legend.data须匹配扇区名称。' }
  if (field.type === 'list' && field.key === 'rows') return { type: 'array', maxItems: 200, items: { type: 'object', additionalProperties: { type: ['string', 'number'] } } }
  if (field.type === 'list') return { type: 'array', maxItems: 200, items: { ...objectSchema(Object.fromEntries(field.fields.map(item => [item.key, fieldSchema(item)]))), required: field.fields.filter(item => item.type !== 'checkbox' && item.key !== 'minWidth').map(item => item.key) } }
  return { type: 'string', maxLength: field.type === 'image' ? 3000000 : 10000 }
}

const fieldSchema = field => ({ ...rawFieldSchema(field), description: field.description || rawFieldSchema(field).description || `${field.label}${field.style ? '，空字符串恢复默认' : ''}${field.type === 'color' && !field.alpha && !field.style ? '；仅支持六位十六进制颜色，例如 #00ccff，不接受 rgba 或渐变' : ''}` })

export function getAgentCapabilities(grid) {
  const capabilities = componentCatalog.map(definition => {
    const kind = definition.type
    const category = componentCategories.find(item => item.id === definition.category).label
    const metadata = { category: definition.category, creation_mode: definition.creationMode }
    if (isBasicKind(kind)) {
      const defaults = getBasicAppearance(kind)
      const style = Object.fromEntries(Object.entries(defaults)
        .filter(([key, value]) => normalizeBasicAppearance(kind, { [key]: value }))
        .map(([key]) => [key, key === 'backgroundGradient' ? { type: 'string', maxLength: 2000, description: gradientDescription } : basicEnums[key] ? enumSchema(basicEnums[key]) : ranges[key] ? numberSchema(...ranges[key]) : { type: 'string', maxLength: ['backgroundImage', 'imageSource'].includes(key) ? 3000000 : 1000 }]))
      return { type: kind, ...metadata, description: `${definition.label}：${category}，背景色字段是 fill`, style_schema: objectSchema(style), settings_schema: objectSchema(editableTextTypes.includes(kind) ? { text: { type: 'string', maxLength: 10000 } } : {}) }
    }
    const current = grid.modules.find(module => module.componentType === kind)?.children?.[0]?.props || definition.defaultProps || {}
    const fields = ['trend-chart', 'bar-chart'].includes(kind) ? widgetSettings[kind] || [] : getWidgetFields(kind, current)
    const properties = Object.fromEntries(fields.map(field => [field.key, fieldSchema(field)]))
    const parts = getElementStyleParts(kind)
    const partDescription = parts.length ? `。可编辑部位：${parts.map(part => `${part.label}(${part.selector})`).join('、')}。普通字段优先；高级 CSS 仅影响当前实例。` : ''
    const creation = definition.creationMode === 'composition' ? '新增后展开为可独立编辑的基础组合；新增参数只用于初始化，后续按画布中的成员或组能力编辑。'
      : definition.creationMode === 'interactive-container' ? '新增为保留交互行为的组合容器，内部元素可编辑；切换状态使用组数据。'
        : '新增为独立功能元素。'
    return { type: kind, ...metadata, description: `${definition.label}：${category}。${creation}${definition.description || ''}${partDescription}`, settings_schema: objectSchema(properties), style_schema: objectSchema(Object.fromEntries(Object.entries(properties).filter(([key]) => fields.some(field => field.key === key && isStyleField(field))))) }
  })
  return [...capabilities, ...compositionTypes.map(type => ({ type: `composition:${type}`, category: componentCatalog.find(item => item.type === type).category,
    creation_mode: 'group', description: `${type} 已有组合的组级编辑能力，不可作为新增类型；组级数据或布局使用 update_composition_settings/update_composition_layout，目标 id 为 groups 中组 ID；内部样式仍使用成员 elementId。`, settings_schema: compositionSettingsSchema(type), style_schema: objectSchema({ mode: enumSchema(['auto', 'free']), direction: enumSchema(['row', 'column']), gap: numberSchema(0, 100), padding: numberSchema(0, 100), align: enumSchema(['start', 'center', 'end', 'stretch']) }) }))]
}

function documentFingerprint(context) {
  // Stage dimensions are view state; resizing never changes saved logical geometry.
  const { canvasSize, ...document } = context
  return JSON.stringify(document)
}

export function captureAgentContext(grid) {
  const original = grid.getCanvasContext()
  return {
    fingerprint: documentFingerprint(original),
    context: JSON.parse(JSON.stringify(original, (_, value) => typeof value === 'string' && value.startsWith('data:image/') ? '[本地图片，内容已省略，请勿用作图片地址]' : value)),
  }
}

const plainObject = value => value && Object.getPrototypeOf(value) === Object.prototype
const sameKeys = (value, allowed) => Object.keys(value).every(key => allowed.includes(key))

function invalidPatchMessage(module, current, patch, name) {
  const basic = isBasicKind(module.componentType)
  const fields = basic ? [] : getWidgetFields(module.componentType, { ...current, ...patch })
  const normalize = value => basic
    ? (name === 'update_component_style' ? normalizeBasicAppearance(module.componentType, value) : null)
    : normalizeWidgetSettings(module.componentType, current, value)
  let invalid = Object.entries(patch).filter(([key, value]) => !normalize({ [key]: value }))
  if (!invalid.length) return `组件「${module.name || module.componentType}」的属性组合不兼容，整项目标已跳过；字段：${Object.keys(patch).join('、')}`
  return invalid.map(([key, value]) => {
    const field = fields.find(f => f.key === key)
    let hint = '请使用该组件能力中声明的属性和取值'
    if (key === 'backgroundGradient') hint = gradientDescription
    else if (key === 'customCss') hint = field?.description || '请使用实例范围内支持的 CSS 子集'
    else if (field?.type === 'color' && !field.alpha && !field.style) hint = '请使用六位十六进制颜色，例如 #00ccff；不接受 rgba、渐变或三位色值'
    else if (['fill', 'stroke', 'color', 'backgroundColor'].includes(key) || field?.type === 'color') hint = '此字段是颜色，不是背景图像；可使用 #RRGGBB 或受支持的颜色值，不能使用 linear-gradient'
    else if (basicEnums[key] || field?.type === 'select') hint = `允许值：${(basicEnums[key] || field.options.map(o => o.value)).map(v => JSON.stringify(v)).join('、')}`
    else if (['number', 'style-number'].includes(field?.type)) hint = `需要 ${field.min}～${field.max} 的数字${field.type === 'style-number' ? '，或用空字符串恢复默认' : ''}`
    else if (field?.type === 'image' || key === 'backgroundImage') hint = '请使用有效图片地址或已有本地图片；该字段不接受渐变表达式'
    else if (field?.type === 'list') hint = '列表项必须包含能力声明要求的字段，且标识不能重复；请检查整组数据'
    const preview = typeof value === 'string' && value.startsWith('data:') ? '[本地图片]' : JSON.stringify(value)?.slice(0, 100)
    return `组件「${module.name || module.componentType}」(${module.instanceId})，字段 ${key}=${preview} 无效。${hint}`
  }).join('；').slice(0, 1800)
}

export function executeAgentTools(grid, calls, fingerprint, deletionScope = grid.selectedIds, template = null) {
  if (!Array.isArray(calls) || !calls.length || calls.length > 20) throw new Error('工具调用格式无效')
  const itemFor = (target, index, extra) => ({ target_index: index, target_id: typeof target?.id === 'string' ? target.id : '',
    fields: plainObject(target?.patch) ? Object.keys(target.patch) : [], ok: false, changed: false, retryable: false, ...extra })
  const resultFor = call => ({ tool_call_id: call?.id || '', tool_name: call?.name || '', ok: false, message: '', changed_ids: [], items: [] })
  const finalize = result => {
    result.ok = result.items.length > 0 && result.items.every(item => item.ok)
    result.changed_ids = [...new Set(result.items.filter(item => item.changed).map(item => item.target_id))]
    const failed = result.items.filter(item => !item.ok)
    result.message = failed.length
      ? `已应用 ${result.items.filter(item => item.changed).length} 项，跳过 ${failed.length} 项。${failed[0].message}`.slice(0, 2000)
      : result.changed_ids.length ? '有效修改已应用，本批可一次撤销' : '目标已符合要求，无需修改'
    return result
  }
  const failure = (message, code, extra = {}) => calls.map(call => {
    const result = resultFor(call)
    result.items = (Array.isArray(call?.arguments?.targets) ? call.arguments.targets : []).map((target, index) => itemFor(target, index, { code, message, ...extra }))
    return { ...finalize(result), ok: false, message }
  })
  if (grid.hasActiveEdit()) return failure('画布正在进行其他编辑，本批已停止，请结束当前操作后重试', 'manual_edit')
  if (documentFingerprint(grid.getCanvasContext()) !== fingerprint) {
    let reason = '画布内容'
    try {
      const before = JSON.parse(fingerprint), after = grid.getCanvasContext()
      if (before.pageId !== after.pageId || before.projectId !== after.projectId) reason = '当前页面'
      else if (JSON.stringify(before.selectedElementIds) !== JSON.stringify(after.selectedElementIds)) reason = '选中状态'
    } catch {}
    return failure(`${reason}已变化，本批已停止，不会自动重试`, 'stale_context', { stale_reason: reason === '当前页面' ? 'page' : reason === '选中状态' ? 'selection' : 'content' })
  }
  if (new Set(calls.map(call => call?.id)).size !== calls.length) return failure('工具调用 ID 重复，本批已停止', 'duplicate_call')
  const total = calls.reduce((n, call) => n + (Array.isArray(call?.arguments?.targets) ? call.arguments.targets.length : 0), 0)
  if (total > 100) return failure('本批目标操作超过 100 项，已停止', 'target_limit')
  if (calls.some(call => call.name === 'apply_template') && (calls.length !== 1 || total !== 1)) return failure('套用模板必须独占批次', 'invalid_call')
  if (calls.some(call => call.name === 'apply_layout_preset') && (calls.length !== 1 || calls[0]?.arguments?.targets?.length !== 1)) return failure('应用布局须独占批次且只包含一个预设，应用后读取新画布再编辑', 'invalid_call')
  if (calls.some(call => call.name === 'delete_component') && calls.length !== 1) return failure('删除工具须独占批次，可在一个调用中列出多个目标', 'invalid_call')
  const simulated = new Map(grid.modules.map(module => [module.instanceId, JSON.parse(JSON.stringify(module.children[0].props))]))
  const layouts = new Map(grid.modules.map(module => [module.instanceId, { ...module.layout }]))
  const simulatedGroups = new Map(grid.groups.filter(g => g.composition).map(g => [g.id, JSON.parse(JSON.stringify(g.composition))]))
  const removedByComposition = new Set()
  const deleted = new Set()
  const steps = [], results = []
  for (const call of calls) {
    const result = resultFor(call)
    results.push(result)
    const targets = call?.arguments?.targets
    if (!plainObject(call) || typeof call.id !== 'string' || !call.id || !sameKeys(call, ['id', 'name', 'arguments', 'validation_errors'])
      || !['apply_template', 'apply_layout_preset', 'add_component', 'delete_component', 'update_component_style', 'update_component_settings', 'update_component_layout', 'update_composition_settings', 'update_composition_layout'].includes(call.name)
      || !plainObject(call.arguments) || !sameKeys(call.arguments, ['targets']) || !Array.isArray(targets) || !targets.length) {
      result.items = (Array.isArray(targets) ? targets : []).map((target, index) => itemFor(target, index, { code: 'invalid_call', message: '工具名称或参数格式无效，本调用已跳过' }))
      result.message = '工具名称或参数格式无效，本调用已跳过'
      continue
    }
    for (const [index, target] of targets.entries()) {
      const item = itemFor(target, index, { code: 'validation_error', retryable: true, message: '' })
      result.items.push(item)
      try {
        if (!plainObject(target) || !sameKeys(target, ['id', 'patch']) || typeof target.id !== 'string' || !target.id || target.id.length > 200
          || (['apply_template', 'delete_component'].includes(call.name)
            ? ('patch' in target && (!plainObject(target.patch) || Object.keys(target.patch).length))
            : (!plainObject(target.patch) || !Object.keys(target.patch).length))) throw new Error('目标组件或 patch 格式无效')
        const preflight = call.validation_errors?.find(error => error.target_index === index)
        if (preflight) {
          Object.assign(item, { code: preflight.code, retryable: !!preflight.retryable, message: preflight.message })
          continue
        }
        if (call.name === 'delete_component') {
          item.retryable = false
          const ids = [...new Set(grid.getModuleById(target.id) ? [target.id] : grid.getGroupElementIds(target.id))]
          if (!ids.length || ids.some(id => !grid.getModuleById(id))) { item.code = 'missing_target'; throw new Error('目标组件或组合已不存在') }
          if (ids.some(id => deleted.has(id))) { item.code = 'duplicate_target'; throw new Error('同批删除目标重复或组合成员重叠，已跳过') }
          if (deletionScope.length && ids.some(id => !deletionScope.includes(id))) { item.code = 'outside_selection'; throw new Error('删除目标超出本轮初始选区，已跳过') }
          if (ids.some(id => {
            const module = grid.getModuleById(id)
            return module.semanticRole === 'page-background' || module.layout.draggable === false
          })) { item.code = 'locked_target'; throw new Error('不能删除锁定组件或页面背景，已跳过') }
          ids.forEach(id => deleted.add(id))
          Object.assign(item, { ok: true, changed: true, code: 'completed', message: '组件已删除' })
          steps.push({ item, apply: () => {
            grid.removeModules(ids)
            if (ids.some(id => grid.getModuleById(id))) return false
            item.deleted_ids = ids
            return true
          } })
          continue
        }
        if (call.name === 'apply_template') {
          if (grid.modules.length || grid.groups.length) throw new Error('只能在空白页套用模板，不覆盖已有内容')
          if (!template || template.id !== target.id || !template.canvas_json) throw new Error(template?.error || '未取得当前用户的模板')
          const draft = instantiateTemplate(template.canvas_json)
          if (!draft.modules.length) throw new Error('模板没有可套用的组件')
          Object.assign(item, { ok: true, changed: true, code: 'completed', retryable: false, message: `已套用模板：${template.name}` })
          steps.push({ item, apply: () => {
            if (!grid.addPreparedComponents(draft)) return false
            item.created_ids = draft.modules.map(module => module.instanceId)
            return true
          } })
          continue
        }
        if (call.name === 'apply_layout_preset') {
          if (!sameKeys(target.patch, ['mode']) || !['empty', 'replace'].includes(target.patch.mode)) throw new Error('布局 mode 必须为 empty 或 replace')
          if (target.patch.mode === 'empty' && grid.modules.length) throw new Error('当前页面已有内容，默认不覆盖；仅明确授权重建整页时使用 replace')
          if (!createLayoutContent(target.id, grid.canvasSize)) throw new Error('布局预设不存在')
          Object.assign(item, { ok: true, changed: true, code: 'completed', retryable: false, message: '布局已应用' })
          steps.push({ item, apply: () => {
            if (!grid.applyLayoutPreset(target.id, target.patch.mode)) return false
            item.created_ids = grid.modules.map(module => module.instanceId)
            return true
          } })
          continue
        }
        if (call.name === 'add_component') {
          if (typeof target.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(target.id)) throw new Error('新增请求 id 须为1–64位字母、数字、下划线或短横线')
          const key = `add:${target.id}`
          if (simulated.has(key)) throw new Error('同批新增请求 id 重复，请使用不同 id')
          const draft = prepareComponentAddition(target.patch, grid.canvasSize)
          if (grid.modules.length + [...simulated.values()].filter(value => value?.additionSize).reduce((n, value) => n + value.additionSize, 0) + draft.modules.length > 1000) throw new Error('画布组件总数不能超过1000')
          simulated.set(key, { additionSize: draft.modules.length })
          Object.assign(item, { ok: true, changed: true, code: 'completed', retryable: false, message: '组件已新增' })
          steps.push({ item, apply: () => {
            if (!grid.addPreparedComponents(draft)) return false
            item.created_ids = draft.modules.map(module => module.instanceId)
            return true
          } })
          continue
        }
        if (['update_composition_settings', 'update_composition_layout'].includes(call.name)) {
          const descriptor = simulatedGroups.get(target.id)
          if (!descriptor) { item.retryable = false; throw new Error('目标组合已不存在或组合成员不完整') }
          const isLayout = call.name === 'update_composition_layout'
          const key = isLayout ? 'layout' : 'settings'
          const normalized = isLayout ? normalizeCompositionLayout({ ...descriptor.layout, ...target.patch }) : normalizeCompositionSettings(descriptor.type, descriptor.settings, target.patch)
          if (!normalized) throw new Error('组合数据不符合能力定义；请检查标识唯一性、数值范围与图片地址')
          if (!grid.previewCompositionChange(target.id, { ...descriptor, [key]: normalized })) throw new Error('组合生成后的布局无效或超出画布，已跳过此目标；请先调整容器空间')
          item.changed = JSON.stringify(normalized) !== JSON.stringify(descriptor[key])
          descriptor[key] = normalized
          if (!isLayout) {
            const group = grid.getGroupById(target.id)
            const removed = group.members.filter(member => {
              const row = member.part?.match(/^row:([^:]+):/)?.[1]
              const page = member.part?.match(/^page:([^:]+):/)?.[1]
              return (row && !normalized.items?.some(entry => entry.id === row)) || (page && !normalized.pages?.some(entry => entry.id === page))
            }).map(member => member.elementId)
            for (const id of removed) removedByComposition.add(id)
            for (let i = steps.length - 1; i >= 0; i--) if (removedByComposition.has(steps[i].item.target_id)) {
              Object.assign(steps[i].item, { ok: false, changed: false, retryable: false, code: 'removed_by_composition', message: '该成员将在同批组合数据更新中被删除，其独立修改已跳过' })
              steps.splice(i, 1)
            }
          }
          Object.assign(item, { ok: true, code: 'completed', retryable: false, message: item.changed ? '组合修改已应用' : '目标已符合要求' })
          if (item.changed) steps.push({ apply: () => isLayout ? grid.updateCompositionLayout(target.id, target.patch) : grid.updateCompositionSettings(target.id, target.patch), item })
          continue
        }
        if (removedByComposition.has(target.id)) { item.retryable = false; item.code = 'removed_by_composition'; throw new Error('该成员将在同批组合数据更新中被删除，已跳过其独立修改') }
        const module = grid.getModuleById(target.id)
        if (!module) { item.retryable = false; item.code = 'missing_target'; throw new Error(`组件 ${target.id} 已不存在，已跳过`) }
        const props = simulated.get(target.id)
        let normalized, action
        if (call.name === 'update_component_layout') {
          const layout = layouts.get(target.id)
          if (module.semanticRole === 'page-background' || layout.draggable === false || (layout.resizable === false && ('w' in target.patch || 'h' in target.patch))) {
            item.retryable = false; item.code = 'locked_target'; throw new Error(`组件「${module.name}」布局已锁定，已跳过`)
          }
          if (!sameKeys(target.patch, ['x', 'y', 'w', 'h', 'rotation']) || !Object.values(target.patch).every(Number.isFinite)) throw new Error(`组件「${module.name}」布局字段必须为 x/y/w/h/rotation 数字`)
          normalized = { ...layout, ...target.patch }
          const { x, y, w, h } = normalized
          if (x < 0 || y < 0 || w < .1 || h < .1 || x + w > 60 || y + h > 100) throw new Error(`组件「${module.name}」的 x/y/w/h 超出 60×100 画布范围`)
          item.changed = JSON.stringify(layout) !== JSON.stringify(normalized)
          layouts.set(target.id, normalized)
          action = () => grid.updateLayout([{ i: target.id, ...target.patch }])
        } else {
          if (isBasicKind(module.componentType)) {
            if (call.name === 'update_component_style') {
              normalized = normalizeBasicAppearance(module.componentType, target.patch)
              action = () => grid.updateBasicStyle(target.id, target.patch)
            } else if (editableTextTypes.includes(module.componentType) && sameKeys(target.patch, ['text']) && typeof target.patch.text === 'string' && target.patch.text.length <= 10000) {
              const owner = grid.getElementGroup(target.id)
              const binding = compositionTextPatch(owner, owner?.members.find(m => m.elementId === target.id), target.patch.text)
              if (binding.handled && !binding.patch) throw new Error('此文本由组合数据计算，请使用 update_composition_settings 修改进度或排名数据')
              normalized = target.patch
              action = () => grid.updateText(target.id, target.patch.text)
            }
          } else {
            const owner = grid.getElementGroup(target.id)
            if (isRankingProgressDataPatch(owner, owner?.members.find(member => member.elementId === target.id), target.patch)) throw new Error('排名进度条的 value/total/unit 由排行榜数据计算，请使用 update_composition_settings 修改所属组的数据')
            if (call.name === 'update_component_style' && !Object.keys(target.patch).every(key => (widgetSettings[module.componentType] || []).some(field => field.key === key && isStyleField(field)))) throw new Error(`组件「${module.name}」的字段 ${Object.keys(target.patch).join('、')} 不全属于样式，请按能力使用内容设置工具`)
            const definition = componentCatalog.find(c => c.type === module.componentType)
            normalized = normalizeWidgetSettings(module.componentType, { ...definition?.defaultProps, ...props }, target.patch)
            action = () => grid.updateWidgetSettings(target.id, target.patch)
          }
          if (!normalized) throw new Error(invalidPatchMessage(module, props, target.patch, call.name))
          const before = JSON.stringify(props)
          Object.assign(props, normalized)
          item.changed = before !== JSON.stringify(props)
        }
        Object.assign(item, { ok: true, code: 'completed', retryable: false, message: item.changed ? '修改已应用' : '目标已符合要求' })
        if (item.changed) steps.push({ apply: action, item })
      } catch (error) { item.ok = false; item.changed = false; item.message = error.message.slice(0, 2000) }
    }
  }
  if (steps.length) {
    grid.beginEdit()
    try {
      for (const step of steps) if (!step.apply()) throw new Error('应用修改失败')
      grid.commitEdit()
    } catch {
      grid.cancelEdit()
      for (const { item } of steps) { delete item.created_ids; delete item.deleted_ids; Object.assign(item, { ok: false, changed: false, retryable: false, code: 'execution_error', message: '本批执行异常，已回滚本批有效修改；此前批次保留，请检查画布后重试' }) }
    }
  }
  return results.map(result => result.items.length ? finalize(result) : result)
}

export function summarizeAgentExecution(results, taskStatus = '') {
  const latest = new Map()
  for (const result of results) {
    if (result.items?.length) for (const item of result.items) latest.set(`${result.tool_name}:${item.target_id}`, item)
    else latest.set(result.tool_call_id, { ok: result.ok })
  }
  const failures = [...latest.values()].filter(item => !item.ok).length
  const changed = results.some(result => result.changed_ids.length)
  if (changed && ['partial', 'blocked'].includes(taskStatus)) return '画布操作已应用，任务尚未完成；各执行批次可单独撤销。'
  if (changed) return failures ? `部分修改已应用，仍有 ${failures} 项被跳过；各执行批次可单独撤销。` : '修改已应用，各执行批次可单独撤销恢复。'
  return failures ? `未修改画布，${failures} 项被跳过，请查看过程中的具体原因。` : '目标已符合要求，无需修改。'
}

const executedSessions = new Set()
export async function runAgentTurn({ grid, messages, images = [], modelName = '', conversationId = '', turnId = '', signal, continuation = null, answer = '', taskContext = null, onTaskState = () => {}, onClarification = () => {}, onExecuted = () => {}, onEvent = () => {} }) {
  const accountToken = authState.token
  let captured = continuation?.captured || captureAgentContext(grid)
  const deletionScope = continuation?.deletionScope || [...(captured.context.selectedElementIds || [])]
  if (continuation && (grid.hasActiveEdit() || captureAgentContext(grid).fingerprint !== captured.fingerprint)) throw new Error('画布或选中状态已变化，请取消澄清并重新发送要求')
  const activeConversationId = continuation?.conversationId || conversationId || createConversationId()
  const activeTurnId = turnId || createConversationId()
  const token = continuation?.token || globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`
  const post = async (path, body) => {
    const response = await fetch(`${path}/stream`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Conversation-ID': activeConversationId, 'X-Turn-ID': activeTurnId }, body: JSON.stringify(body), signal })
    const streaming = response.headers?.get('content-type')?.includes('text/event-stream')
    const data = response.ok && streaming ? await readAgentStream(response, onEvent) : await response.json().catch(() => null)
    if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : `请求失败（${response.status}），请检查智能体服务`)
    if (!data || data.context_token !== token) throw new Error('智能体返回了不匹配的画布任务')
    if (data.task_id || data.task_status) onTaskState({ id: data.task_id, status: data.task_status,
      pageId: captured.context.pageId, projectId: captured.context.projectId })
    return data
  }
  let data = continuation
    ? await post(`/api/agent/edit/${continuation.session_id}/answer`, { clarification_id: continuation.clarification_id, answer, ...(images.length ? { images } : {}), canvas_context: captured.context })
    : await post('/api/agent/edit', { messages: messages.slice(-39), images,
      ...getReferenceTaskRequest(taskContext, captured.context, messages.at(-1)?.content || '', images.length > 0),
      ...(modelName ? { model_name: modelName } : {}), context_token: token, canvas_context: captured.context, capabilities: getAgentCapabilities(grid), layout_presets: getLayoutPresets(grid.canvasSize) })
  let batches = continuation?.batches || 0
  let repairBatches = continuation?.repairBatches || 0
  const completed = new Set(continuation?.completed || []), outcomes = new Map(continuation?.outcomes || [])
  let resourceRounds = 0
  while (data.status === 'awaiting_tools') {
    if (authState.token !== accountToken || signal?.aborted) throw new Error('任务已取消或账号已切换')
    if (typeof data.session_id !== 'string' || !/^[\w-]+$/.test(data.session_id)) throw new Error('工具任务标识无效')
    if (data.tool_calls.some(call => templateReadTools.has(call.name))) {
      if (++resourceRounds > 12 || !data.tool_calls.every(call => templateReadTools.has(call.name))) throw new Error('模板查询批次无效或已达上限')
      onEvent({ type: 'notice', message: '正在按当前账号权限查询模板…' })
      const results = []
      for (const call of data.tool_calls) {
        const result = { tool_call_id: call.id, tool_name: call.name, ok: false, message: '' }
        try {
          result.resource = await readAgentTemplate(call, signal)
          result.ok = true
          result.message = call.name === 'get_template' ? `已读取模板：${result.resource.name}（尚未套用）` : `找到 ${result.resource.templates.length} 个候选模板`
          onEvent({ type: 'notice', message: result.message })
        } catch (error) { result.message = error.message }
        results.push(result)
      }
      if (authState.token !== accountToken || captured.fingerprint !== captureAgentContext(grid).fingerprint) throw new Error('账号或画布已变化，请重新发起任务')
      data = await post(`/api/agent/edit/${data.session_id}/resume`, { results, batch_id: data.batch_id })
      continue
    }
    const repair = data.batch_mode === 'repair' || (!data.batch_mode && batches > 0)
    if (++batches > 14) throw new Error('画布执行批次已达上限，已停止执行')
    if (repair && ++repairBatches > 2) throw new Error('自动修复批次已达上限，已停止执行')
    if (data.batch_mode && !['initial', 'planned', 'repair'].includes(data.batch_mode)) throw new Error('画布批次类型无效')
    if (signal?.aborted) throw new DOMException('请求已取消', 'AbortError')
    const executionId = `${data.session_id}:${data.batch_id || 'initial'}`
    if (executedSessions.has(executionId)) throw new Error('工具任务已经执行，已拦截重复修改')
    const calls = data.tool_calls.map(call => {
      if (!repair || !Array.isArray(call.arguments?.targets)) return call
      const errors = [...(call.validation_errors || [])]
      for (const [index, target] of call.arguments.targets.entries()) {
        const prior = outcomes.get(JSON.stringify([call.name, target.id]))
        const namespace = ['update_component_layout', 'update_composition_layout'].includes(call.name) ? 'layout' : 'props'
        const repeated = Object.keys(target.patch || {}).some(key => completed.has(JSON.stringify([namespace, target.id, key])))
        if (!prior || prior.ok || !prior.retryable || repeated) errors.unshift({ target_index: index, retryable: false,
          code: repeated ? 'already_applied' : 'outside_retry_scope', message: repeated ? '该目标字段已执行，修复阶段已拦截重复修改' : '修复阶段仅允许处理仍失败的目标，本项已跳过' })
      }
      return { ...call, validation_errors: errors }
    })
    onEvent({ type: 'phase', phase: 'executing', message: '正在校验并应用本轮修改，以执行结果为准' })
    let template = null
    if (calls.length === 1 && calls[0].name === 'apply_template' && !calls[0].validation_errors?.length && !grid.modules.length) {
      try { template = await getTemplate(calls[0].arguments.targets[0].id, signal) }
      catch (error) { template = { error: error.message } }
    }
    if (signal?.aborted || authState.token !== accountToken) throw new Error('任务已取消或账号已切换')
    const results = executeAgentTools(grid, calls, captured.fingerprint, deletionScope, template)
    for (const result of results) for (const item of result.items) {
      outcomes.set(JSON.stringify([result.tool_name, item.target_id]), item)
      if (item.ok) for (const key of item.fields) completed.add(JSON.stringify([['update_component_layout', 'update_composition_layout'].includes(result.tool_name) ? 'layout' : 'props', item.target_id, key]))
    }
    executedSessions.add(executionId)
    if (executedSessions.size > 256) executedSessions.delete(executedSessions.values().next().value)
    const blocked = results.some(result => result.items.some(item => ['stale_context', 'manual_edit', 'execution_error', 'duplicate_call', 'target_limit'].includes(item.code)))
    if (!blocked) captured = captureAgentContext(grid)
    onExecuted(results)
    data = await post(`/api/agent/edit/${data.session_id}/resume`, { results, batch_id: data.batch_id || undefined, ...(!blocked ? { canvas_context: captured.context } : {}) })
  }
  if (data.status === 'awaiting_user') {
    if (typeof data.session_id !== 'string' || !/^[\w-]+$/.test(data.session_id) || typeof data.clarification_id !== 'string'
      || typeof data.clarification?.question !== 'string' || !data.clarification.question.trim()
      || !Array.isArray(data.clarification.options) || !data.clarification.options.every(option => typeof option === 'string')) throw new Error('智能体返回的澄清问题格式无效')
    onClarification({ session_id: data.session_id, clarification_id: data.clarification_id, clarification: data.clarification,
      token, captured, deletionScope, batches, repairBatches, conversationId: activeConversationId, modelName: continuation?.modelName || modelName, completed: [...completed], outcomes: [...outcomes] })
    onEvent({ type: 'phase', phase: 'awaiting_user', message: '等待你补充信息，本轮尚未执行' })
    return data.clarification.question
  }
  if (data.status !== 'completed' || typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('智能体未返回有效的最终回复')
  return data.reply
}


export async function fetchAgentModels(signal, conversationId = '') {
  const response = await fetch('/api/agent/models', { signal, ...(conversationId ? { headers: { 'X-Conversation-ID': conversationId } } : {}) })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data || !Array.isArray(data.models)) throw new Error('获取模型列表失败，可输入模型 ID 或使用默认模型')
  return data
}


export async function startAgentConversation(conversationId, signal) {
  const response = await fetch('/api/agent/conversations/start', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'X-Conversation-ID': conversationId },
    body: JSON.stringify({ conversation_id: conversationId }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data?.conversation_id !== conversationId) throw new Error('新对话日志初始化失败，请稍后重试')
  return data
}


export async function clearAgentConversation(conversationId, nextConversationId) {
  const response = await fetch('/api/agent/conversations/clear', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Conversation-ID': conversationId },
    body: JSON.stringify({ conversation_id: conversationId, next_conversation_id: nextConversationId }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data?.conversation_id !== nextConversationId) throw new Error('清空对话未完成，当前对话已保留，请稍后重试')
  return data
}

export async function deleteAgentConversation(conversationId) {
  const response = await fetch('/api/agent/conversations/delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Conversation-ID': conversationId },
    body: JSON.stringify({ conversation_id: conversationId }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || data?.conversation_id !== conversationId) throw new Error('删除对话日志失败')
  return data
}
