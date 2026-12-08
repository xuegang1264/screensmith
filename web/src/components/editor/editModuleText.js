import { editableTextTypes } from '../widgets/catalog.js'

// 双击画布与属性面板复用同一入口，编辑结果统一进入历史和持久化。
export async function editModuleText(module, gridStore, messageBox) {
  if (!editableTextTypes.includes(module?.componentType)) return
  try {
    const { value } = await messageBox.prompt('请输入文字', '编辑文字', {
      // 区域名称使用单行输入，复用 Element Plus 的回车确认及输入法组合态保护。
      inputType: module.componentType === 'region' ? 'text' : 'textarea', inputValue: module.children[0].props.text,
      inputValidator: (value) => (value ?? '').length <= 2000 || '文字最多为 2000 个字符',
      confirmButtonText: '确定', cancelButtonText: '取消', closeOnClickModal: false,
    })
    gridStore.updateText(module.instanceId, value ?? '')
  } catch (action) {
    if (action !== 'cancel' && action !== 'close') throw action
  }
}
