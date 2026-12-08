import { elementPlusComponents } from './custom/elementPlusCatalog.js'
import { customComponents } from './custom/catalog.js'

export const basicComponents = [
  { type: 'image', label: '图片', description: '独立图片元素，支持完整显示、裁剪和拉伸', w: 8, h: 14 },
  { type: 'rectangle', label: '矩形', description: '纯图形，用于背景或装饰', w: 12, h: 18 },
  { type: 'circle', label: '圆形', w: 10, h: 18 },
  { type: 'text', label: '文本', w: 18, h: 10 },
  { type: 'button', label: '按钮', w: 10, h: 8 },
  { type: 'line', label: '直线', w: 18, h: 3 },
  { type: 'region', label: '布局区域', description: '带名称的布局占位区域，目前不包含子组件', w: 18, h: 28 },
]

const templateTypes = ['metric-card', 'ranking-list', 'user-info']
const containerTypes = ['tabs', 'carousel']
export const componentCategories = [
  { id: 'basic', label: '基础元素', description: '文字、图形和图片，可自由拼接' },
  { id: 'template', label: '组合模板', description: '可整体移动，双击进入后分别编辑内部元素' },
  { id: 'functional', label: '功能组件', description: '提供交互、状态更新或图表绘制能力' },
]

// 分类与创建方式供菜单、创建入口和 Agent 共享；旧类型和渲染器继续兼容保存的数据。
export const componentCatalog = [...basicComponents, ...customComponents, ...elementPlusComponents].map(definition => ({
  ...definition,
  category: basicComponents.some(item => item.type === definition.type) ? 'basic' : templateTypes.includes(definition.type) ? 'template' : 'functional',
  creationMode: templateTypes.includes(definition.type) ? 'composition' : containerTypes.includes(definition.type) ? 'interactive-container' : 'element',
}))
export const componentGroups = componentCategories.map(group => ({ ...group,
  components: componentCatalog.filter(item => item.category === group.id),
}))


export const editableTextTypes = ['text', 'button', 'region']

// defaultSize 描述内容像素尺寸，四边各加 5px 内边距后换算为画布逻辑坐标。
// 图表/轮播没有固有宽高，目录提供紧凑的默认视口。
export function getInitialComponentSize(type, viewport = {}) {
  const definition = componentCatalog.find(item => item.type === type)
  if (!definition) return null
  if (!definition.defaultSize) return { w: definition.w, h: definition.h }
  const width = viewport.width > 0 ? viewport.width : 1200
  const height = viewport.height > 0 ? viewport.height : 800
  return { w: Math.min(60, (definition.defaultSize.width + 10) / width * 60),
    h: Math.min(100, (definition.defaultSize.height + 10) / height * 100) }
}

export function createComponentModule(type, position, number, viewport) {
  const definition = componentCatalog.find((item) => item.type === type)
  if (!definition) return null
  const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return {
    instanceId: id,
    stableKey: 'grid-item',
    name: `${definition.label} ${number}`,
    componentType: type,
    semanticRole: definition.semanticRole ?? (type === 'region' ? 'content-region' : type === 'button' ? 'action' : type === 'text' ? 'content' : 'decoration'),
    layout: { ...position, ...getInitialComponentSize(type, viewport), draggable: true, resizable: true },
    props: {},
    children: [{
      instanceId: `${id}-content`,
      parentInstanceId: id,
      stableKey: definition.stableKey ?? 'BasicElement',
      props: definition.defaultProps ? JSON.parse(JSON.stringify(definition.defaultProps)) : {
        kind: type,
        ...(type === 'image' ? { imageSource: '', imageFit: 'contain', imageAlt: '' } : {}),
        text: type === 'region' ? '模块区域' : type === 'text' ? '双击编辑文字' : type === 'button' ? '按钮' : '',
        fill: 'transparent',
        stroke: '#9ca3af',
        fontSize: type === 'text' ? 24 : type === 'region' ? 16 : 14,
      },
      style: { flex: 1, minWidth: 0, minHeight: 0 },
    }],
  }
}

// 保留布局预设和既有调用使用的工厂名称。
export const createBasicModule = createComponentModule
