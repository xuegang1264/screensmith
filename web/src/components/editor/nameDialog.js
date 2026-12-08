import { ElMessageBox } from 'element-plus'

export async function promptName(title, initialValue) {
  try {
    const { value } = await ElMessageBox.prompt('请输入名称', title, {
      inputValue: initialValue,
      inputValidator: (value) => value?.trim() && value.trim().length <= 80 || '请输入 1～80 个字符的名称',
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      closeOnClickModal: false,
    })
    return value.trim()
  } catch (action) {
    if (action === 'cancel' || action === 'close') return null
    throw action
  }
}
