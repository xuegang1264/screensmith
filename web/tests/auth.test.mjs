import test from 'node:test'
import assert from 'node:assert/strict'
import { authState, login, register, logout, verifySession, changePassword, validateAccount } from '../src/utils/auth.js'

function mockFetch(t, handler) {
  const before = globalThis.fetch
  globalThis.fetch = handler
  authState.token = ''; authState.user = null
  t.after(() => { globalThis.fetch = before; authState.token = ''; authState.user = null })
}
const response = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data })
test('注册校验按UTF-8字节并核对确认密码', () => {
  assert.equal(validateAccount('editor', 'password123', 'password123'), '')
  assert.match(validateAccount('editor', '密码'.repeat(13)), /72/)
  assert.match(validateAccount('editor', 'password123', 'different'), /不一致/)
  assert.match(validateAccount('bad user', 'password123'), /用户名/)
})
test('登录后验证用户，退出时发送Bearer并清除会话', async t => {
  let count = 0
  mockFetch(t, async (path, options) => {
    count++
    if (count === 1) { assert.equal(path, '/api/auth/login'); assert.equal(options.headers.Authorization, undefined); return response(200, { access_token: 'a'.repeat(64), user: { id: 7, username: 'editor' } }) }
    assert.equal(options.headers.Authorization, `Bearer ${'a'.repeat(64)}`)
    return count === 2 ? response(200, { id: 7, username: 'editor' }) : response(204)
  })
  await login('editor', 'password123')
  assert.equal(await verifySession(), true)
  assert.equal(authState.user.username, 'editor')
  await logout()
  assert.equal(authState.token, '')
})
test('注册失败显示后端错误，不创建会话', async t => {
  mockFetch(t, async () => response(409, { error: '用户名已被使用' }))
  await assert.rejects(register('editor', 'password123'), /用户名已被使用/)
  assert.equal(authState.token, '')
})
test('会话过期时清除身份，网络错误不误清除会话', async t => {
  mockFetch(t, async () => response(401, { error: '登录已过期' }))
  authState.token = 'old'
  assert.equal(await verifySession(), false)
  assert.equal(authState.token, '')
  authState.token = 'still-valid'
  globalThis.fetch = async () => { throw new TypeError('offline') }
  await assert.rejects(verifySession(), /无法连接账号服务/)
  assert.equal(authState.token, 'still-valid')
})
test('修改密码失败保留登录态，成功后强制重新登录', async t => {
  let ok = false
  mockFetch(t, async (path, options) => {
    assert.equal(path, '/api/auth/password')
    assert.deepEqual(JSON.parse(options.body), { old_password: 'old-password', new_password: 'new-password' })
    return ok ? response(200, { message: '成功' }) : response(400, { error: '原密码错误' })
  })
  authState.token = 'valid'
  await assert.rejects(changePassword('old-password', 'new-password'), /原密码错误/)
  assert.equal(authState.token, 'valid')
  ok = true
  await changePassword('old-password', 'new-password')
  assert.equal(authState.token, '')
})

test('路由允许公开页面，阻止匿名和过期会话进入编辑器', async t => {
  const { requireAuth } = await import('../src/utils/auth.js')
  mockFetch(t, async () => response(401, { error: '登录过期' }))
  assert.equal(await requireAuth({ meta: { public: true } }), true)
  assert.deepEqual(await requireAuth({ meta: {} }), { name: 'login' })
  authState.token = 'expired'
  assert.deepEqual(await requireAuth({ meta: {} }), { name: 'login' })
  authState.token = 'valid'
  globalThis.fetch = async () => response(200, { id: 7, username: 'editor' })
  assert.equal(await requireAuth({ meta: {} }), true)
})

test('头像上传使用multipart并更新当前用户，失败保留原头像', async t => {
  const { uploadAvatar } = await import('../src/utils/auth.js')
  const address = `/api/auth/avatars/${'a'.repeat(32)}.png`
  mockFetch(t, async (path, options) => {
    assert.equal(path, '/api/auth/avatar')
    assert.equal(options.headers.Authorization, 'Bearer avatar-token')
    assert.equal(options.headers['Content-Type'], undefined)
    assert.ok(options.body instanceof FormData)
    assert.ok(options.body.get('file'))
    return response(200, { avatar_url: address })
  })
  authState.token = 'avatar-token'
  authState.user = { id: 7, username: 'editor', avatar_url: '' }
  const file = new Blob(['png'], { type: 'image/png' })
  await uploadAvatar(file)
  assert.equal(authState.user.avatar_url, address)
  globalThis.fetch = async () => response(502, { error: '图片存储失败' })
  await assert.rejects(uploadAvatar(file), /图片存储失败/)
  assert.equal(authState.user.avatar_url, address)
  await assert.rejects(uploadAvatar(new Blob(['svg'], { type: 'image/svg+xml' })), /请选择/)
  await assert.rejects(uploadAvatar(new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: 'image/png' })), /5MB/)
})

test('头像上传期间账号变化，不将结果写入新账号', async t => {
  const { uploadAvatar } = await import('../src/utils/auth.js')
  mockFetch(t, async () => {
    authState.token = 'other-token'
    authState.user = { id: 8, username: 'other', avatar_url: '' }
    return response(200, { avatar_url: `/api/auth/avatars/${'a'.repeat(32)}.png` })
  })
  authState.token = 'first-token'; authState.user = { id: 7 }
  await uploadAvatar(new Blob(['png'], { type: 'image/png' }))
  assert.equal(authState.user.avatar_url, '')
})
