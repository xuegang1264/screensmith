export const MAX_CHAT_IMAGES = 3
export const MAX_CHAT_IMAGE_BYTES = 2 * 1024 * 1024

export async function readChatImage(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('只支持 PNG、JPEG、WebP 图片')
  if (!file.size || file.size > MAX_CHAT_IMAGE_BYTES) throw new Error('每张图片不能超过 2MB')
  const data_url = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('图片读取失败，请重试'))
    reader.readAsDataURL(file)
  })
  const image = new Image()
  image.src = data_url
  try { await image.decode() } catch { throw new Error('图片无法解码，请选择有效图片') }
  return { name: (file.name || '参考图片').slice(0, 200), data_url }
}
