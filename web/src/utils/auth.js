import { reactive } from 'vue'

const key = 'ai-ui-session-token'
function readToken() { try { return globalThis.sessionStorage?.getItem(key) || '' } catch { return '' } }
export const authState = reactive({ token: readToken(), user: null })
function save(token, user = null) {
  authState.token = token
  authState.user = user
  try { if (token) globalThis.sessionStorage?.setItem(key, token); else globalThis.sessionStorage?.removeItem(key) } catch { /* 当前标签页继续使用内存会话。 */ }
}
export class AuthError extends Error {
  constructor(message, status) { super(message); this.status = status }
}
export async function authRequest(path, { body, token = authState.token, method = body ? 'POST' : 'GET' } = {}) {
  const multipart = typeof FormData !== 'undefined' && body instanceof FormData
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)
  try {
    const response = await fetch(`/api/auth/${path}`, { method, signal: controller.signal,
      headers: { ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: multipart ? body : JSON.stringify(body) } : {}) })
    const data = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) {
      if (response.status === 401 && token && token === authState.token) save('')
      throw new AuthError(data?.error || `请求失败（${response.status}）`, response.status)
    }
    return data
  } catch (error) {
    if (error instanceof AuthError) throw error
    throw new AuthError(error.name === 'AbortError' ? '请求超时，请重试' : '无法连接账号服务，请确认 Go 后端已启动', 0)
  } finally { clearTimeout(timer) }
}
export async function login(username, password) {
  const data = await authRequest('login', { body: { username, password }, token: '' })
  if (typeof data?.access_token !== 'string' || !data.user?.id) throw new AuthError('登录响应格式无效', 0)
  save(data.access_token, data.user)
}
export const register = (username, password) => authRequest('register', { body: { username, password }, token: '' })
export async function verifySession() {
  if (!authState.token) return false
  const token = authState.token
  try {
    const user = await authRequest('me', { token })
    if (token !== authState.token) return false
    authState.user = user
    return true
  } catch (error) { if (error.status === 401) return false; throw error }
}
export async function requireAuth(to) {
  if (to.meta.public) return true
  if (!authState.token) return { name: 'login' }
  try { return await verifySession() || { name: 'login' } }
  catch { return { name: 'login', query: { reason: 'unavailable' } } }
}
export async function logout() {
  if (authState.token) await authRequest('logout', { method: 'POST' })
  save('')
}
export async function changePassword(oldPassword, newPassword) {
  await authRequest('password', { body: { old_password: oldPassword, new_password: newPassword } })
  save('')
}
export async function uploadAvatar(file) {
  if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type)) throw new AuthError('请选择 PNG/JPEG/GIF/WebP 图片', 400)
  if (!file.size || file.size > 5 * 1024 * 1024) throw new AuthError('头像最大 5MB', 400)
  const token = authState.token, userID = authState.user?.id
  const body = new FormData()
  body.append('file', file)
  const data = await authRequest('avatar', { body, token })
  if (typeof data?.avatar_url !== 'string' || !/^\/api\/auth\/avatars\/[a-f0-9]{32}\.png$/.test(data.avatar_url)) throw new AuthError('头像响应格式无效', 0)
  if (token === authState.token && userID === authState.user?.id && authState.user) authState.user.avatar_url = data.avatar_url
  return data
}
export function validateAccount(username, password, confirmation) {
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(username)) return '用户名须为 3–64 位字母数字、下划线或连字符'
  const bytes = new TextEncoder().encode(password).length
  if (bytes < 10 || bytes > 72) return '密码须为 10–72 字节（中文通常占多个字节）'
  if (confirmation !== undefined && password !== confirmation) return '两次输入的密码不一致'
  return ''
}
