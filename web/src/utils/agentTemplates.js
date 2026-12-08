import { getTemplate, listTemplates } from './templates.js'

export const templateReadTools = new Set(['search_templates', 'get_template'])

export async function readAgentTemplate(call, signal) {
  const args = call.arguments
  if (call.name === 'search_templates') {
    if (typeof args.query !== 'string' || args.query.length > 100) throw new Error('模板关键词无效')
    const templates = await listTemplates(signal, args.query)
    return { templates: templates.slice(0, 8).map(({ id, name, description, tags }) => ({ id, name, description: description.slice(0, 300), tags })) }
  }
  const offset = args.offset ?? 0
  if (call.name !== 'get_template' || !Number.isInteger(offset) || offset < 0 || offset > 1000) throw new Error('模板详情参数无效')
  const { id, name, canvas_json: document } = await getTemplate(args.id, signal)
  if (id !== args.id || !Array.isArray(document.modules) || !Array.isArray(document.groups)) throw new Error('模板内容与请求不符')
  const groupNames = new Map(document.groups.flatMap(group => (group.members || []).map(member => [member.elementId, group.name])))
  const elements = document.modules.slice(offset, offset + 20).map(module => {
    const props = module.children?.[0]?.props || {}
    const appearance = Object.fromEntries(['text', 'title', 'fill', 'color', 'fontSize', 'backgroundColor', 'backgroundGradient', 'chartType'].filter(key => typeof props[key] === 'number' || typeof props[key] === 'string').map(key => [key, String(props[key]).slice(0, 120)]))
    const { x, y, w, h } = module.layout
    return { type: module.componentType, name: module.name, role: module.semanticRole, group: groupNames.get(module.instanceId), layout: { x, y, w, h }, appearance, hasBackgroundImage: !!props.backgroundImage }
  })
  return { id, name, elements, total: document.modules.length, offset, groupCount: document.groups.length }
}
