import test from 'node:test'
import assert from 'node:assert/strict'
import { authState } from '../src/utils/auth.js'
import { listTemplates, getTemplate, saveTemplate, templatesRevision } from '../src/utils/templates.js'

test('模板列表、详情和保存使用账号接口，JSON 和缩略图一起提交', async t => {
  const original = globalThis.fetch
  authState.token = 'session'
  t.after(() => { globalThis.fetch = original; authState.token = '' })
  const id = 'a'.repeat(32)
  let count = 0
  const document = { version: 1, modules: [], groups: [] }
  const revision = templatesRevision.value
  globalThis.fetch = async (path, options) => {
    assert.equal(options.headers.Authorization, 'Bearer session')
    count++
    if (count === 1) { assert.equal(path, '/api/templates'); return { ok: true, json: async () => ({ templates: [{ id, name: '蓝色' }] }) } }
    if (count === 2) { assert.equal(path, `/api/templates/${id}`); return { ok: true, json: async () => ({ id, canvas_json: document }) } }
    assert.equal(options.method, 'POST')
    assert.ok(options.body instanceof FormData)
    assert.deepEqual(JSON.parse(options.body.get('canvas_json')), document)
    assert.deepEqual(JSON.parse(options.body.get('tags')), ['监控'])
    assert.equal(options.body.get('name'), '蓝色模板')
    assert.equal(options.body.get('thumbnail').type, 'image/png')
    return { ok: true, json: async () => ({ id }) }
  }
  assert.equal((await listTemplates()).length, 1)
  assert.deepEqual((await getTemplate(id)).canvas_json, document)
  await saveTemplate({ name: ' 蓝色模板 ', description: '', tags: ['监控'], document, thumbnail: new Blob(['png'], { type: 'image/png' }) })
  assert.equal(templatesRevision.value, revision + 1)
})

test('模板请求失败不发布刷新事件，账号切换拒绝过期结果', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original; authState.token = '' })
  authState.token = 'old'
  globalThis.fetch = async () => { authState.token = 'new'; return { ok: true, json: async () => ({ templates: [] }) } }
  await assert.rejects(listTemplates(), /账号已变化/)
  const revision = templatesRevision.value
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: '模板数据库不可用' }) })
  await assert.rejects(listTemplates(), /模板数据库不可用/)
  assert.equal(templatesRevision.value, revision)
})
