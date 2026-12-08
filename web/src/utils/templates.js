import { authState, AuthError } from './auth.js'
import { ref } from 'vue'

export const templatesRevision = ref(0)
async function request(path = '', { body, signal } = {}) {
  const token = authState.token
  if (!token) throw new AuthError('请先登录', 401)
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) controller.abort()
  const timer = setTimeout(abort, 60000)
  try {
    const response = await fetch(`/api/templates${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}` }, ...(body ? { body } : {}), signal: controller.signal })
    const data = await response.json().catch(() => null)
    if (!response.ok) throw new AuthError(data?.error || `模板请求失败（${response.status}）`, response.status)
    if (token !== authState.token) throw new AuthError('登录账号已变化，请重试', 409)
    return data
  } catch (error) {
    if (error instanceof AuthError) throw error
    throw new AuthError(error.name === 'AbortError' ? '模板请求已取消或超时' : '无法连接模板服务，请检查 Go 后端', 0)
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
}
export async function listTemplates(signal, query) {
  const data = await request(query === undefined ? '' : `?q=${encodeURIComponent(query)}`, { signal })
  if (!Array.isArray(data?.templates)) throw new Error('模板列表格式无效')
  return data.templates
}
export async function getTemplate(id, signal) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('模板 ID 无效')
  const data = await request(`/${id}`, { signal })
  if (!data?.canvas_json) throw new Error('模板内容格式无效')
  return data
}
export async function saveTemplate({ name, description, tags, document, thumbnail }) {
  const body = new FormData()
  body.append('name', name.trim()); body.append('description', description.trim())
  body.append('tags', JSON.stringify(tags)); body.append('canvas_json', JSON.stringify(document))
  body.append('thumbnail', thumbnail, 'thumbnail.png')
  const data = await request('', { body })
  templatesRevision.value++
  return data
}
