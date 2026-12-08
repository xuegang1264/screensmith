import { createComposition, syncComposition, autoLayoutGroup, compositionMemberVisible, compositionTextPatch } from '../utils/compositions.js'
import { compositionTypes, normalizeCompositionSettings, normalizeCompositionLayout, isRankingProgressDataPatch } from '../utils/compositionSchema.js'
import { createMetricComposition, arrangeMetricElements } from '../utils/metricComposition.js'
import { instantiateTemplate, validateTemplateDocument } from '../utils/canvasTemplates.js'
import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useProjectStore } from './projectStore.js'
import { componentCatalog, createComponentModule, getInitialComponentSize, editableTextTypes } from '../components/widgets/catalog.js'

import { validWidgetValue } from '../components/widgets/custom/elementPlusCatalog.js'
import { normalizeWidgetSettings } from '../utils/widgetSettings.js'
import { normalizeBasicAppearance } from '../utils/basicAppearance.js'
import { screenLayouts, createLayoutContent } from '../components/editor/layouts/catalog.js'
import { boundsOf, createGroupId, inferGroupRole, normalizeGroups, groupRoles, layoutCorners, pointInLayout } from '../utils/canvasGroups.js'

const clone = (value) => JSON.parse(JSON.stringify(value))

// 页面数据是唯一来源；DOM 交互和未来 AI 工具共用这些编辑操作。
export const useGridStore = defineStore('grid', () => {
  const projectStore = useProjectStore()
  const selectedIds = ref([])
  const activeGroupId = ref('')
  const groupDropTargetId = ref('')
  const runtimeSlots = ref({})
  function getCompositionSlot(group) {
    const selected = runtimeSlots.value[group.id]
    return group.composition?.settings.pages?.some(page => page.id === selected) ? selected : group.composition?.settings.activeId
  }
  function isModuleVisible(id) {
    const group = getElementGroup(id)
    if (!compositionMemberVisible(group, group?.members.find(m => m.elementId === id), group && getCompositionSlot(group))) return false
    let child = group
    while (child?.parentId) {
      const parent = getGroupById(child.parentId)
      if (child.slot && parent?.composition?.settings.pages && child.slot !== getCompositionSlot(parent)) return false
      child = parent
    }
    return true
  }
  function activateComposition(id, slot, preview = false) {
    const group = getGroupById(id)
    if (!group?.composition?.settings.pages?.some(page => page.id === slot)) return false
    if (preview) { runtimeSlots.value[id] = slot; return true }
    return updateCompositionSettings(id, { activeId: slot })
  }
  function resetCompositionRuntime() { runtimeSlots.value = {} }

  const selectedId = computed(() => selectedIds.value.at(-1) ?? '')
  const draggingType = ref('')
  const canvasSize = ref({ width: 0, height: 0 })
  function setCanvasSize(size) {
    if (Number.isFinite(size.width) && size.width > 0 && Number.isFinite(size.height) && size.height > 0) canvasSize.value = { width: size.width, height: size.height }
  }
  function getComponentSize(type) { return getInitialComponentSize(type, canvasSize.value) }
  const undoStack = ref([])
  const redoStack = ref([])
  let transaction = null
  const modules = computed({
    get: () => projectStore.activePage.modules,
    set: (value) => { projectStore.activePage.modules = value },
  })
  const groups = computed({ get: () => projectStore.activePage.groups ?? [], set: value => { projectStore.activePage.groups = value } })
  watch(() => projectStore.activePage.id, () => {
    selectedIds.value = []
    runtimeSlots.value = {}
    undoStack.value = []
    redoStack.value = []
    transaction = null
    activeGroupId.value = ''
    groupDropTargetId.value = ''
  }, { flush: 'sync' })

  function getModuleById(id) { return modules.value.find((module) => module.instanceId === id) }
  const selectedModule = computed(() => getModuleById(selectedId.value))
  const canUndo = computed(() => undoStack.value.length > 0)
  const canRedo = computed(() => redoStack.value.length > 0)
  function getGroupById(id) { return groups.value.find(group => group.id === id) }
  function getElementGroup(id) { return groups.value.find(group => group.members.some(member => member.elementId === id)) }
  function getChildGroups(id) { return groups.value.filter(group => (group.parentId || '') === (id || '')) }
  function getGroupElementIds(id, seen = new Set()) {
    const group = getGroupById(id)
    if (!group || seen.has(id)) return []
    seen.add(id)
    return [...group.members.map(m => m.elementId), ...getChildGroups(id).flatMap(child => getGroupElementIds(child.id, seen))]
  }
  function getGroupPath(id) {
    const path = []
    let group = getGroupById(id)
    while (group && !path.some(item => item.id === group.id)) { path.unshift(group); group = getGroupById(group.parentId) }
    return path
  }
  function getSelectionGroup(elementId) {
    const owner = getElementGroup(elementId)
    if (!owner || owner.id === activeGroupId.value) return null
    const path = getGroupPath(owner.id)
    const scopeIndex = path.findIndex(group => group.id === activeGroupId.value)
    return path[scopeIndex + 1] ?? null
  }
  function getGroupBounds(id) {
    return boundsOf(getGroupElementIds(id).map(getModuleById).filter(Boolean), canvasSize.value)
  }
  const selectedGroup = computed(() => {
    const group = getSelectionGroup(selectedId.value)
    const matches = candidate => {
      const ids = getGroupElementIds(candidate.id)
      return ids.length === selectedIds.value.length && ids.every(id => selectedIds.value.includes(id))
    }
    return group && matches(group) ? group : groups.value.find(matches) ?? null
  })
  const activeGroup = computed(() => getGroupById(activeGroupId.value))
  function resolveCanvasSelection(ids) {
    return [...new Set(ids)].filter(id => getModuleById(id))
  }
  function selectCanvasModules(ids) {
    const valid = resolveCanvasSelection(ids)
    if (valid.length <= 1) activeGroupId.value = getElementGroup(valid[0])?.id || ''
    selectModules(valid)
  }
  function selectCanvasModule(id) { selectCanvasModules(id ? [id] : []) }
  function toggleCanvasModule(id) {
    const ids = resolveCanvasSelection([id])
    const chosen = new Set(ids)
    selectCanvasModules(ids.every(id => selectedIds.value.includes(id))
      ? selectedIds.value.filter(id => !chosen.has(id)) : [...selectedIds.value, ...ids])
  }
  function selectGroup(id) {
    const group = getGroupById(id)
    if (!group) return
    activeGroupId.value = group.parentId || ''
    selectModules(getGroupElementIds(id))
  }
  function enterGroup(id, elementId) {
    const group = getGroupById(id)
    if (!group) return
    activeGroupId.value = id
    const ids = getGroupElementIds(id)
    const target = ids.includes(elementId) ? elementId : group.members.find(m => m.role !== 'background')?.elementId ?? ids[0]
    const child = getSelectionGroup(target)
    selectModules(child ? getGroupElementIds(child.id) : [target])
  }
  function exitGroup() {
    const id = activeGroupId.value
    activeGroupId.value = ''
    if (getGroupById(id)) selectGroup(id)
    else selectModules([])
  }
  function cleanGroups() {
    groups.value = normalizeGroups(groups.value, modules.value)
    if (!getGroupById(activeGroupId.value)) activeGroupId.value = ''
  }

  function selectModules(ids) {
    selectedIds.value = [...new Set(ids)].filter((id) => getModuleById(id))
    if (activeGroupId.value && selectedIds.value.some(id => !getGroupElementIds(activeGroupId.value).includes(id))) activeGroupId.value = ''
  }
  function selectModule(id) { selectModules(id ? [id] : []) }
  function snapshot() { return clone({ modules: modules.value, groups: groups.value, selectedIds: selectedIds.value, activeGroupId: activeGroupId.value }) }
  function hasActiveEdit() { return transaction !== null }
  function beginEdit() { if (!transaction) transaction = snapshot() }
  function commitEdit() {
    if (!transaction) return
    if (JSON.stringify([transaction.modules, transaction.groups]) !== JSON.stringify([modules.value, groups.value])) {
      undoStack.value.push(transaction)
      if (undoStack.value.length > 100) undoStack.value.shift()
      redoStack.value = []
    }
    transaction = null
  }
  function restore(state) {
    modules.value = clone(state.modules)
    groups.value = clone(state.groups ?? [])
    activeGroupId.value = state.activeGroupId || ''
    cleanGroups()
    selectModules(state.selectedIds)
  }
  function cancelEdit() {
    if (!transaction) return
    const previous = transaction
    transaction = null
    restore(previous)
  }
  function edit(action) {
    const ownsTransaction = !transaction
    if (ownsTransaction) beginEdit()
    action()
    if (ownsTransaction) commitEdit()
  }
  function undo() {
    if (transaction) cancelEdit()
    const previous = undoStack.value.pop()
    if (!previous) return
    redoStack.value.push(snapshot())
    restore(previous)
  }
  function redo() {
    if (transaction) return
    const next = redoStack.value.pop()
    if (!next) return
    undoStack.value.push(snapshot())
    restore(next)
  }

  function startComponentDrag(type) {
    draggingType.value = componentCatalog.some((item) => item.type === type) ? type : ''
  }
  function endComponentDrag() { draggingType.value = '' }
  function findComponentPosition(type, preferredPosition) {
    const definition = componentCatalog.find((item) => item.type === type)
    if (!definition) return null
    const size = getComponentSize(type)
    if (preferredPosition && Number.isFinite(preferredPosition.x) && Number.isFinite(preferredPosition.y)) {
      return { x: Math.max(0, Math.min(60 - size.w, preferredPosition.x)),
        y: Math.max(0, Math.min(100 - size.h, preferredPosition.y)) }
    }
    const activeBounds = activeGroupId.value && getGroupBounds(activeGroupId.value)
    if (activeBounds) return { x: Math.max(0, Math.min(60 - size.w, activeBounds.x + 0.25)),
      y: Math.max(0, Math.min(100 - size.h, activeBounds.y + 0.625)) }
    const offset = (modules.value.length % 10) * 2
    return { x: Math.min(60 - size.w, offset), y: Math.min(100 - size.h, offset) }
  }

  // 数组顺序为底层到顶层；批量调整保留选中元素之间的顺序。
  function setLayers(ids, direction) {
    if (!['front', 'back'].includes(direction)) return
    const chosen = new Set(ids)
    edit(() => {
      const backgrounds = modules.value.filter((item) => item.semanticRole === 'page-background')
      const content = modules.value.filter((item) => item.semanticRole !== 'page-background')
      const selected = content.filter((item) => chosen.has(item.instanceId))
      const rest = content.filter((item) => !chosen.has(item.instanceId))
      modules.value = [...backgrounds, ...(direction === 'front' ? [...rest, ...selected] : [...selected, ...rest])]
    })
  }
  function moveLayerTo(sourceId, targetId) {
    const source = getModuleById(sourceId), target = getModuleById(targetId)
    if (!source || !target || source === target || [source, target].some(module => module.semanticRole === 'page-background')) return
    edit(() => {
      const targetIndex = modules.value.indexOf(target)
      modules.value.splice(modules.value.indexOf(source), 1)
      modules.value.splice(targetIndex, 0, source)
    })
  }
  function setLayer(id, direction) { setLayers([id], direction) }

  function groupSelection() {
    if (selectedGroup.value) return null
    const ids = resolveCanvasSelection(selectedIds.value).filter(id => {
      const module = getModuleById(id)
      return module.semanticRole !== 'page-background' && module.layout.draggable !== false
    })
    if (ids.length < 2) return null
    const selected = new Set(ids)
    const scope = activeGroupId.value
    const children = getChildGroups(scope).filter(group => getGroupElementIds(group.id).every(id => selected.has(id)))
    const nestedIds = new Set(children.flatMap(group => getGroupElementIds(group.id)))
    const directIds = ids.filter(id => !nestedIds.has(id))
    // 再次组合保留现有模块，成为新组合的子模块；不压平原来的关系。
    if (children.length + directIds.length < 2) return null
    const title = directIds.map(getModuleById).find(module => module.componentType === 'text' && module.children?.[0]?.props.text?.trim()
      && module.children[0].props.text !== '双击编辑文字')
    const frame = directIds.map(getModuleById).find(module => module.componentType === 'region')
    const group = { id: createGroupId(), name: (title?.children[0].props.text || frame?.name || '新模块').trim().slice(0, 80),
      anchorId: frame?.instanceId ?? null, members: directIds.map(id => ({ elementId: id,
        role: getElementGroup(id)?.members.find(m => m.elementId === id)?.role ?? inferGroupRole(getModuleById(id)) })),
      ...(scope ? { parentId: scope } : {}) }
    edit(() => {
      const direct = new Set(directIds)
      groups.value.forEach(existing => { existing.members = existing.members.filter(m => !direct.has(m.elementId)) })
      children.forEach(child => { child.parentId = group.id })
      directIds.forEach(id => { delete getModuleById(id).layoutSectionId })
      groups.value.push(group)
      cleanGroups()
      selectGroup(group.id)
    })
    return group.id
  }
  function ungroup(id = selectedGroup.value?.id ?? activeGroupId.value) {
    const group = getGroupById(id)
    if (!group) return false
    const members = getGroupElementIds(id)
    edit(() => {
      const parent = getGroupById(group.parentId)
      if (parent) parent.members.push(...group.members)
      getChildGroups(id).forEach(child => {
        if (parent) child.parentId = parent.id
        else delete child.parentId
      })
      groups.value = groups.value.filter(group => group.id !== id)
      group.members.forEach(member => { const module = getModuleById(member.elementId); if (module) delete module.layoutSectionId })
      activeGroupId.value = parent?.id || ''
      cleanGroups()
      selectModules(members)
    })
    return true
  }
  function renameGroup(id, name) {
    const group = getGroupById(id)
    if (!group || typeof name !== 'string' || !name.trim()) return false
    edit(() => { group.name = name.trim().slice(0, 80) })
    return true
  }
  function setMemberRole(id, role) {
    const member = getElementGroup(id)?.members.find(m => m.elementId === id)
    if (!member || !groupRoles.some(item => item.value === role)) return false
    edit(() => { member.role = role })
    return true
  }
  function detachMember(id) {
    const group = getElementGroup(id)
    if (!group) return false
    edit(() => {
      const member = group.members.find(member => member.elementId === id)
      group.members = group.members.filter(member => member.elementId !== id)
      const parent = getGroupById(group.parentId)
      if (parent) parent.members.push({ ...member })
      // 移出后清除旧布局标记，归属只以 groups 为准。
      delete getModuleById(id).layoutSectionId
      cleanGroups()
      activeGroupId.value = parent?.id || ''
      selectModule(id)
    })
    return true
  }
  function detachGroup(id) {
    const group = getGroupById(id)
    const parent = getGroupById(group?.parentId)
    if (!parent) return false
    edit(() => {
      if (parent.parentId) group.parentId = parent.parentId
      else delete group.parentId
      cleanGroups()
      selectGroup(id)
    })
    return true
  }
  function findDropGroup(layout, excludedIds = []) {
    if (!layout) return null
    const excluded = new Set(excludedIds)
    const cx = layout.x + layout.w / 2
    const cy = layout.y + layout.h / 2
    return groups.value.map(group => {
      if (getGroupElementIds(group.id).some(id => excluded.has(id))) return null
      const anchor = getModuleById(group.anchorId)
      // 删除边框以后，模块仍可通过成员包围框接纳组件。
      const bounds = anchor?.layout ?? getGroupBounds(group.id)
      if (!bounds) return null
      return pointInLayout({ x: cx, y: cy }, bounds, canvasSize.value)
        ? { group, area: bounds.w * bounds.h, depth: getGroupPath(group.id).length } : null
    }).filter(Boolean).sort((a, b) => a.area - b.area || b.depth - a.depth)[0]?.group ?? null
  }
  function previewComponentMove(ids) {
    if (ids.length !== 1) { groupDropTargetId.value = ''; return }
    const id = ids[0]
    const owner = getElementGroup(id)
    // 模块整体移动不改变归属；只允许内部成员或独立组件加入其他模块。
    if (owner && (owner.anchorId === id || activeGroupId.value !== owner.id)) { groupDropTargetId.value = ''; return }
    const layout = getModuleById(id)?.layout
    let target = findDropGroup(layout, ids)
    if (!target && layout && owner?.parentId) {
      const point = { x: layout.x + layout.w / 2, y: layout.y + layout.h / 2 }
      const parent = getGroupById(owner.parentId)
      const ownBounds = getMoveBounds(owner), parentBounds = getMoveBounds(parent)
      if (ownBounds && parentBounds && !pointInLayout(point, ownBounds, canvasSize.value) && pointInLayout(point, parentBounds, canvasSize.value)) target = parent
    }
    groupDropTargetId.value = target?.id ?? ''
  }
  function getMoveBounds(group) {
    if (!group) return null
    const anchor = getModuleById(group.anchorId)
    if (anchor) return anchor.layout
    const memberIds = new Set(getGroupElementIds(group.id))
    // 自由组合的范围固定在手势开始时，避免被移出的成员撑大。
    return boundsOf((transaction?.modules ?? modules.value).filter(module => memberIds.has(module.instanceId)), canvasSize.value)
  }
  function finishComponentMove(ids) {
    previewComponentMove(ids)
    let target = getGroupById(groupDropTargetId.value)
    groupDropTargetId.value = ''
    if (ids.length !== 1) return
    const id = ids[0]
    const module = getModuleById(id)
    const owner = getElementGroup(id)
    if (!module || module.semanticRole === 'page-background' || owner?.anchorId === id || (owner && activeGroupId.value !== owner.id)) return
    // 仍在原模块内时保持关系；拖出后移出，拖到其他模块则转移。
    const currentBounds = getMoveBounds(owner)
    const cx = module.layout.x + module.layout.w / 2, cy = module.layout.y + module.layout.h / 2
    const inside = currentBounds && pointInLayout({ x: cx, y: cy }, currentBounds, canvasSize.value)
    if (!target && (!owner || inside)) return
    if (!target && owner?.parentId) {
      const parent = getGroupById(owner.parentId)
      const bounds = getMoveBounds(parent)
      if (bounds && pointInLayout({ x: cx, y: cy }, bounds, canvasSize.value)) target = parent
    }
    edit(() => {
      const role = owner?.members.find(member => member.elementId === id)?.role ?? inferGroupRole(module)
      if (owner) owner.members = owner.members.filter(m => m.elementId !== id)
      delete module.layoutSectionId
      if (target) target.members.push({ elementId: id, role })
      cleanGroups()
      selectCanvasModule(id)
    })
  }

  function addComponent(type, preferredPosition, { independent = false } = {}) {
    const definition = componentCatalog.find((item) => item.type === type)
    const position = findComponentPosition(type, preferredPosition)
    if (!definition || !position) return null
    let number = 1
    while (modules.value.some((module) => module.name === `${definition.label} ${number}`)) number++
    const module = createComponentModule(type, position, number, canvasSize.value)
    // 点击添加遵循当前编辑中的模块；拖入则根据实际落点确定归属。
    const owner = independent ? null : preferredPosition ? findDropGroup(module.layout) : activeGroup.value
    edit(() => {
      modules.value.push(module)
      if (owner) owner.members.push({ elementId: module.instanceId, role: inferGroupRole(module), ...(owner.composition?.settings.pages ? { slot: owner.composition.settings.activeId } : {}) })
      else if (!independent && type === 'region') groups.value.push({ id: createGroupId(), name: module.name, anchorId: module.instanceId,
        members: [{ elementId: module.instanceId, role: 'background' }] })
      if (owner?.composition) { activeGroupId.value = owner.id; selectModule(module.instanceId) }
      else selectCanvasModule(module.instanceId)
    })
    return module.instanceId
  }
  // AI 新增已经过共享组件校验的草稿；不改变选中状态，保留会话上下文。
  function addPreparedComponents(document) {
    let safe
    try { safe = validateTemplateDocument(document) } catch { return false }
    const ids = new Set(modules.value.map(module => module.instanceId))
    const groupIds = new Set(groups.value.map(group => group.id))
    if (safe.modules.some(module => ids.has(module.instanceId)) || safe.groups.some(group => groupIds.has(group.id))) return false
    return applyCompositionDraft([...clone(modules.value), ...safe.modules], [...clone(groups.value), ...safe.groups])
  }
  function insertComponent(type, preferredPosition) {
    const definition = componentCatalog.find(item => item.type === type)
    if (!definition) return null
    if (type !== 'metric-card' && ['composition', 'interactive-container'].includes(definition.creationMode)) return insertDataComposition(type, preferredPosition)
    if (type !== 'metric-card') return addComponent(type, preferredPosition)
    const position = findComponentPosition(type, preferredPosition)
    if (!position) return null
    const content = createMetricComposition({ ...position, ...getComponentSize(type), draggable: true, resizable: true }, {}, canvasSize.value)
    const owner = preferredPosition ? findDropGroup(content.modules[0].layout) : activeGroup.value
    edit(() => {
      modules.value.push(...content.modules)
      if (owner) { content.group.parentId = owner.id; if (owner.composition?.settings.pages) content.group.slot = owner.composition.settings.activeId }
      groups.value.push(content.group)
      selectGroup(content.group.id)
    })
    return content.modules[0].instanceId
  }
  function convertMetricCard(id) {
    const module = getModuleById(id)
    if (module?.componentType !== 'metric-card' || module.layout.rotation || module.layout.w < 1 || module.layout.h < 1) return false
    const owner = getElementGroup(id)
    const content = createMetricComposition(module.layout, module.children[0].props, canvasSize.value)
    edit(() => {
      const index = modules.value.indexOf(module)
      modules.value.splice(index, 1, ...content.modules)
      if (owner) {
        owner.members = owner.members.filter(member => member.elementId !== id)
        if (owner.anchorId === id) owner.anchorId = null
        content.group.parentId = owner.id
      }
      groups.value.push(content.group)
      cleanGroups()
      selectGroup(content.group.id)
    })
    return true
  }
  function arrangeMetricGroup(id, mode) {
    const group = getGroupById(id)
    if (group?.semanticRole !== 'metric-composition') return false
    // 在副本验证，失败时不产生部分写入或历史记录。
    const nextGroup = clone(group), nextModules = clone(modules.value)
    if (!arrangeMetricElements(nextGroup, nextModules, mode)) return false
    edit(() => {
      for (const member of group.members) {
        const source = nextModules.find(module => module.instanceId === member.elementId)
        const target = getModuleById(member.elementId)
        Object.assign(target.layout, source.layout)
        target.children[0].props.opacity = source.children[0].props.opacity
      }
      Object.assign(group, nextGroup)
    })
    return true
  }
  function validCompositionDraft(draftModules) {
    return !(draftModules.length > 1000 || draftModules.some(module => {
      const l = module.layout
      return !['x', 'y', 'w', 'h'].every(key => Number.isFinite(l[key])) || l.x < 0 || l.y < 0 || l.w < .1 || l.h < .1 || l.x + l.w > 60.001 || l.y + l.h > 100.001
    }))
  }
  function applyCompositionDraft(draftModules, draftGroups) {
    if (!validCompositionDraft(draftModules)) return false
    edit(() => {
      modules.value = draftModules
      groups.value = draftGroups
      cleanGroups()
      selectModules(selectedIds.value)
    })
    return true
  }
  function insertDataComposition(type, preferredPosition) {
    const position = findComponentPosition(type, preferredPosition)
    if (!position) return null
    const content = createComposition(type, { ...position, ...getComponentSize(type), draggable: true, resizable: true }, {}, canvasSize.value)
    if (!content) return null
    const owner = preferredPosition ? findDropGroup(content.modules[0].layout) : activeGroup.value
    if (owner) { content.group.parentId = owner.id; if (owner.composition?.settings.pages) content.group.slot = owner.composition.settings.activeId }
    if (!applyCompositionDraft([...clone(modules.value), ...content.modules], [...clone(groups.value), content.group])) return null
    selectGroup(content.group.id)
    return content.modules[0].instanceId
  }
  function convertCompositionToProgress(id) {
    const group = getGroupById(id)
    if (group?.composition?.type !== 'progress-gauge') return false
    const byPart = part => getModuleById(group.members.find(member => member.part === part)?.elementId)
    const frame = byPart('background'), fill = byPart('fill'), track = byPart('track'), label = byPart('percentage')
    if (!frame || !fill || !track || !label) return false
    const module = createComponentModule('progress-gauge', frame.layout, 1, canvasSize.value)
    module.layout = clone(frame.layout)
    module.name = group.name
    const bg = frame.children[0].props
    Object.assign(module.children[0].props, group.composition.settings, {
      backgroundColor: bg.fill || 'transparent', backgroundGradient: bg.backgroundGradient || '', backgroundImage: bg.backgroundImage || '', backgroundOpacity: bg.backgroundOpacity ?? 1,
      backgroundSize: bg.backgroundSize || 'cover', backgroundPosition: bg.backgroundPosition || 'center', backgroundRepeat: bg.backgroundRepeat || 'no-repeat',
      progressColor: fill.children[0].props.fill || '#22b8cf', trackColor: track.children[0].props.fill || '#e2e8f0',
      epTextColor: label.children[0].props.color === 'inherit' ? '' : label.children[0].props.color || '', epFontSize: label.children[0].props.fontSize || '', showDetail: true,
    })
    if (!normalizeWidgetSettings('progress-gauge', module.children[0].props, module.children[0].props)) return false
    const generated = new Set(group.members.filter(member => ['background', 'title', 'percentage', 'track', 'fill', 'detail'].includes(member.part)).map(member => member.elementId))
    const draftModules = clone(modules.value), draftGroups = clone(groups.value)
    const index = draftModules.findIndex(m => m.instanceId === frame.instanceId)
    draftModules.splice(index, 0, module)
    for (let i = draftModules.length - 1; i >= 0; i--) if (generated.has(draftModules[i].instanceId)) draftModules.splice(i, 1)
    const draft = draftGroups.find(g => g.id === id)
    const extras = draft.members.filter(member => !generated.has(member.elementId))
    if (extras.length || draftGroups.some(child => child.parentId === id)) {
      draft.members = [{ elementId: module.instanceId, role: 'content' }, ...extras]
      draft.anchorId = module.instanceId
      delete draft.composition
      delete draft.semanticRole
    } else {
      const parent = draftGroups.find(g => g.id === draft.parentId)
      if (parent) parent.members.push({ elementId: module.instanceId, role: 'content', ...(draft.slot ? { slot: draft.slot } : {}) })
      draftGroups.splice(draftGroups.indexOf(draft), 1)
    }
    if (!applyCompositionDraft(draftModules, draftGroups)) return false
    selectModule(module.instanceId)
    return module.instanceId
  }
  function convertToComposition(id) {
    const module = getModuleById(id)
    if (!module || module.componentType === 'progress-gauge' || !compositionTypes.includes(module.componentType) || module.layout.rotation) return false
    const content = createComposition(module.componentType, module.layout, module.children[0].props, canvasSize.value)
    if (!content) return false
    const draftModules = clone(modules.value), draftGroups = clone(groups.value)
    const owner = draftGroups.find(group => group.members.some(m => m.elementId === id))
    if (owner) {
      const slot = owner.members.find(m => m.elementId === id)?.slot
      if (slot) content.group.slot = slot
      owner.members = owner.members.filter(m => m.elementId !== id)
      if (owner.anchorId === id) owner.anchorId = null
      content.group.parentId = owner.id
    }
    draftModules.splice(draftModules.findIndex(m => m.instanceId === id), 1, ...content.modules)
    draftGroups.push(content.group)
    if (!applyCompositionDraft(draftModules, draftGroups)) return false
    selectGroup(content.group.id)
    return true
  }
  function previewCompositionChange(id, descriptor) {
    const draftModules = clone(modules.value), draftGroups = clone(groups.value)
    const group = draftGroups.find(group => group.id === id)
    if (!group?.composition) return false
    const previous = clone(group.composition.settings)
    const reflow = JSON.stringify(group.composition.layout) !== JSON.stringify(descriptor.layout) && descriptor.layout?.mode === 'auto'
    group.composition = clone(descriptor)
    return syncComposition(group, draftModules, previous, canvasSize.value, reflow) && validCompositionDraft(draftModules)
  }
  function upgradeRankingProgress(id) {
    const draftModules = clone(modules.value), draftGroups = clone(groups.value)
    const group = draftGroups.find(group => group.id === id)
    if (group?.composition?.type !== 'ranking-list' || group.composition.version !== 1) return false
    group.composition.version = 2
    if (!syncComposition(group, draftModules, group.composition.settings, canvasSize.value)) return false
    if (!applyCompositionDraft(draftModules, draftGroups)) return false
    selectGroup(id)
    return true
  }
  function updateCompositionSettings(id, patch) {
    const draftModules = clone(modules.value), draftGroups = clone(groups.value)
    const group = draftGroups.find(group => group.id === id)
    if (!group?.composition) return false
    const previous = clone(group.composition.settings)
    const normalized = normalizeCompositionSettings(group.composition.type, previous, patch)
    if (!normalized) return false
    group.composition.settings = normalized
    if (!syncComposition(group, draftModules, previous, canvasSize.value)) return false
    return applyCompositionDraft(draftModules, draftGroups)
  }
  function updateCompositionLayout(id, patch) {
    const draftModules = clone(modules.value), draftGroups = clone(groups.value)
    const group = draftGroups.find(group => group.id === id)
    if (!group) return false
    const layout = normalizeCompositionLayout({ ...(group.composition?.layout || group.autoLayout), ...patch })
    if (!layout) return false
    if (group.composition) {
      group.composition.layout = layout
      if (layout.mode === 'auto' && !syncComposition(group, draftModules, group.composition.settings, canvasSize.value, true)) return false
    } else {
      group.autoLayout = layout
      if (layout.mode === 'auto' && !autoLayoutGroup(group, draftModules, layout, canvasSize.value)) return false
    }
    return applyCompositionDraft(draftModules, draftGroups)
  }
  function setCompositionSlot(id, slot) {
    const group = getElementGroup(id)
    if (!group?.composition?.settings.pages?.some(page => page.id === slot)) return false
    const member = group.members.find(m => m.elementId === id)
    if (member.part) return false
    edit(() => { member.slot = slot })
    return true
  }
  function setCompositionGroupSlot(id, slot) {
    const group = getGroupById(id), parent = getGroupById(group?.parentId)
    if (!parent?.composition?.settings.pages?.some(page => page.id === slot)) return false
    edit(() => { group.slot = slot })
    return true
  }
  function getCompositionButtonState(id) {
    const group = getElementGroup(id), member = group?.members.find(m => m.elementId === id)
    const page = member?.part?.match(/^page:([^:]+):button$/)?.[1]
    return page ? getCompositionSlot(group) === page : undefined
  }
  function handleCompositionClick(id, preview = false) {
    const group = getElementGroup(id), member = group?.members.find(m => m.elementId === id)
    const page = member?.part?.match(/^page:([^:]+):button$/)?.[1]
    return page ? activateComposition(group.id, page, preview) : false
  }
  function exportTemplateDocument() {
    if (transaction) throw new Error('请先结束当前编辑操作')
    return validateTemplateDocument({ version: 1, modules: clone(modules.value), groups: clone(groups.value), viewport: { ...canvasSize.value } })
  }
  function createPageFromTemplate(name, document, projectId = projectStore.activeProjectId) {
    if (transaction || projectId !== projectStore.activeProjectId) throw new Error('项目已切换或正在编辑，请重新应用模板')
    const content = instantiateTemplate(document)
    const base = typeof name === 'string' && name.trim() ? name.trim().slice(0, 70) : '模板页面'
    let title = base, number = 2
    while (projectStore.activeProject.pages.some(page => page.name === title)) title = `${base} ${number++}`
    const id = projectStore.addPage(title)
    if (!id) throw new Error('无法创建模板页面')
    modules.value = content.modules
    groups.value = content.groups
    selectModules([])
    return id
  }

  function applyLayoutPreset(layoutId, mode = 'empty') {
    if (!['empty', 'replace'].includes(mode) || (mode === 'empty' && modules.value.length)) return false
    const content = createLayoutContent(layoutId, canvasSize.value)
    if (!content) return false
    return applyCompositionDraft(content.modules, content.groups)
  }

  function createPageFromLayout(layoutId) {
    const definition = screenLayouts.find((layout) => layout.id === layoutId)
    const content = createLayoutContent(layoutId, canvasSize.value)
    if (!definition || !content) return null
    // 先完整生成组件，再创建新页面；已有页面内容保持不变。
    let name = definition.name
    let number = 2
    while (projectStore.activeProject.pages.some((page) => page.name === name)) {
      name = `${definition.name} ${number++}`
    }
    const pageId = projectStore.addPage(name)
    if (!pageId) return null
    modules.value = content.modules
    groups.value = normalizeGroups(content.groups, content.modules)
    selectModules([])
    return pageId
  }
  function removeModules(ids) {
    const chosen = new Set(ids)
    edit(() => {
      modules.value = modules.value.filter((module) => !chosen.has(module.instanceId))
      modules.value.forEach(module => { if (chosen.has(module.layoutSectionId)) delete module.layoutSectionId })
      cleanGroups()
      selectModules(selectedIds.value)
    })
  }
  function removeModule(id) { removeModules([id]) }
  function updateText(id, text) {
    const module = getModuleById(id)
    if (!editableTextTypes.includes(module?.componentType) || typeof text !== 'string') return false
    const owner = getElementGroup(id)
    const binding = compositionTextPatch(owner, owner?.members.find(m => m.elementId === id), text)
    if (binding.handled) return binding.patch ? updateCompositionSettings(owner.id, binding.patch) : false
    edit(() => {
      const group = getElementGroup(id)
      const previous = module.children[0].props.text
      const member = group?.members.find(m => m.elementId === id)
      if (text.trim() && group && ((member.role === 'title' && group.name === previous) || (module.componentType === 'region' && group.name === module.name))) {
        group.name = text.trim().slice(0, 80)
      }
      module.children[0].props.text = text
      if (module.componentType === 'region') module.name = text.trim().slice(0, 80) || '布局区域'
    })
    return true
  }

  function updateWidgetValue(id, value) {
    const module = getModuleById(id)
    if (!module || !validWidgetValue(module.componentType, value, module.children[0].props)) return false
    edit(() => { module.children[0].props.modelValue = value })
    return true
  }
  function updateWidgetSettings(id, patch) {
    const module = getModuleById(id)
    const owner = getElementGroup(id)
    if (patch && isRankingProgressDataPatch(owner, owner?.members.find(member => member.elementId === id), patch)) return false
    const definition = componentCatalog.find(item => item.type === module?.componentType)
    if (!definition?.defaultProps || module?.children?.[0]?.stableKey !== definition.stableKey) return false
    const normalized = normalizeWidgetSettings(module.componentType, { ...definition.defaultProps, ...module.children[0].props }, patch)
    if (!normalized) return false
    edit(() => { Object.assign(module.children[0].props, normalized) })
    return true
  }
  function updateBasicStyle(id, patch) {
    const module = getModuleById(id)
    if (module?.children?.[0]?.stableKey !== 'BasicElement') return false
    const normalized = normalizeBasicAppearance(module.componentType, patch)
    if (!normalized) return false
    const group = getElementGroup(id), member = group?.members.find(m => m.elementId === id)
    let dataPatch
    if (group?.composition && Object.hasOwn(normalized, 'imageSource')) {
      if (member.part === 'avatar') dataPatch = { avatarSource: normalized.imageSource }
      const pageId = member.part?.match(/^page:([^:]+):image$/)?.[1]
      if (pageId) dataPatch = { pages: group.composition.settings.pages.map(page => page.id === pageId ? { ...page, image: normalized.imageSource } : page) }
    }
    if (dataPatch) {
      const draftModules = clone(modules.value), draftGroups = clone(groups.value)
      const owner = draftGroups.find(g => g.id === group.id), previous = clone(owner.composition.settings)
      owner.composition.settings = normalizeCompositionSettings(owner.composition.type, previous, dataPatch)
      if (!owner.composition.settings || !syncComposition(owner, draftModules, previous, canvasSize.value)) return false
      Object.assign(draftModules.find(m => m.instanceId === id).children[0].props, normalized)
      return applyCompositionDraft(draftModules, draftGroups)
    }
    edit(() => { Object.assign(module.children[0].props, normalized) })
    return true
  }

  function getCanvasContext() {
    return clone({
      projectId: projectStore.activeProjectId,
      projectName: projectStore.activeProject.name,
      pageId: projectStore.activePage.id,
      pageName: projectStore.activePage.name,
      canvasSize: canvasSize.value,
      coordinateSpace: { type: 'grid', columns: 60, rows: 100, fractional: true },
      selectedElementId: selectedId.value || null,
      selectedElementIds: selectedIds.value,
      layerOrder: modules.value.map((module) => module.instanceId),
      groups: groups.value.map(group => ({ ...group, bounds: getGroupBounds(group.id) })),
      groupPath: getGroupPath(activeGroupId.value).map(group => ({ id: group.id, name: group.name })),
      activeGroupId: activeGroupId.value || null,
      elements: modules.value,
    })
  }

  // 批量原子校验，防止 AI 或交互传入非数值导致页面损坏。
  function updateLayout(layout) {
    if (!Array.isArray(layout)) return false
    const updates = []
    for (const item of layout) {
      if (!item || typeof item !== 'object') return false
      const module = getModuleById(item.i)
      if (!module) continue
      // 页面背景始终占满画布；样式仍通过 updateBasicStyle 编辑。
      if (module.semanticRole === 'page-background') continue
      const next = { ...module.layout, ...Object.fromEntries(
        ['x', 'y', 'w', 'h', 'rotation'].filter((key) => key in item).map((key) => [key, item[key]])) }
      if (!['x', 'y', 'w', 'h'].every((key) => Number.isFinite(next[key])) ||
        ('rotation' in next && !Number.isFinite(next.rotation))) return false
      next.w = Math.max(0.1, Math.min(60, next.w))
      next.h = Math.max(0.1, Math.min(100, next.h))
      next.x = Math.max(0, Math.min(60 - next.w, next.x))
      next.y = Math.max(0, Math.min(100 - next.h, next.y))
      updates.push({ module, next })
    }
    edit(() => { for (const { module, next } of updates) {
      Object.assign(module.layout, next)
      const group = getElementGroup(module.instanceId)
      if (group?.composition) group.composition.layout.mode = 'free'
      else if (group?.autoLayout) group.autoLayout.mode = 'free'
    } })
    return true
  }
  // 组合变换整批校验，越界时保留最后一次有效状态，禁止逐个裁剪造成模块变形。
  function updateGroupLayout(layout, viewport = canvasSize.value) {
    if (!Array.isArray(layout) || !layout.length) return false
    const ids = new Set()
    const updates = []
    for (const item of layout) {
      if (!item || ids.has(item.i)) return false
      ids.add(item.i)
      const module = getModuleById(item.i)
      if (!module || module.semanticRole === 'page-background' || module.layout.draggable === false) return false
      const next = { ...module.layout, ...Object.fromEntries(['x', 'y', 'w', 'h', 'rotation'].filter(key => key in item).map(key => [key, item[key]])) }
      if (!['x', 'y', 'w', 'h'].every(key => Number.isFinite(next[key])) || !Number.isFinite(next.rotation ?? 0)
        || next.w < 0.1 || next.h < 0.1 || next.w > 60 || next.h > 100) return false
      if (module.layout.resizable === false && (Math.abs(next.w - module.layout.w) > 1e-8 || Math.abs(next.h - module.layout.h) > 1e-8)) return false
      if (layoutCorners(next, viewport).some(p => p.x < -1e-7 || p.y < -1e-7 || p.x > 60 + 1e-7 || p.y > 100 + 1e-7)) return false
      updates.push({ module, next })
    }
    edit(() => { updates.forEach(({ module, next }) => Object.assign(module.layout, next)) })
    return true
  }
  const layoutItems = computed({
    get: () => modules.value.map((module) => ({ ...module.layout, i: module.instanceId,
      static: module.layout.draggable === false })),
    set: updateLayout,
  })
  return { modules, layoutItems, getModuleById, updateLayout, selectedId, selectedIds, selectedModule,
    groups, selectedGroup, activeGroup, activeGroupId, groupDropTargetId, getGroupById, getElementGroup, getGroupBounds,
    getChildGroups, getGroupElementIds, getGroupPath, getSelectionGroup, detachGroup, updateGroupLayout,
    selectCanvasModules, selectCanvasModule, toggleCanvasModule, selectGroup, enterGroup, exitGroup, groupSelection, ungroup, renameGroup,
    setMemberRole, detachMember, findDropGroup, previewComponentMove, finishComponentMove,
    canvasSize, setCanvasSize, getComponentSize,
    insertDataComposition, upgradeRankingProgress, convertCompositionToProgress, convertToComposition, previewCompositionChange, updateCompositionSettings, updateCompositionLayout, isModuleVisible, getCompositionSlot, activateComposition, resetCompositionRuntime, getCompositionButtonState, handleCompositionClick, setCompositionSlot, setCompositionGroupSlot,
    selectModule, selectModules, addComponent, addPreparedComponents, insertComponent, convertMetricCard, arrangeMetricGroup, exportTemplateDocument, createPageFromTemplate, createPageFromLayout, applyLayoutPreset, removeModule, removeModules, updateText, updateWidgetValue, updateWidgetSettings, updateBasicStyle, getCanvasContext,
    moveLayerTo, setLayer, setLayers, draggingType, startComponentDrag, endComponentDrag, findComponentPosition,
    hasActiveEdit, beginEdit, commitEdit, cancelEdit, undo, redo, canUndo, canRedo }
})

// 菜单组件会被 Vite 热更新；同步刷新 store 的动作，避免沿用旧组件目录。
if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGridStore, import.meta.hot))
}
