import test from 'node:test'
import assert from 'node:assert/strict'
import { createProjectPersistence, PROJECT_STORAGE_KEY } from '../src/utils/projectPersistence.js'

function fixture() {
  const values = new Map()
  let record
  let writes = 0
  let failLocal = false
  let failDatabase = false
  const storage = { getItem: key => values.get(key) ?? null, setItem(key, value) {
    if (failLocal) throw new Error('QuotaExceededError')
    values.set(key, value)
  } }
  const db = { objectStoreNames: { contains: () => true }, close() {}, transaction(_, mode) {
    const transaction = { objectStore: () => ({
      get() { const request = {}; queueMicrotask(() => { request.result = record; request.onsuccess?.() }); return request },
      put(value) { queueMicrotask(() => {
        if (failDatabase) { transaction.onabort?.(); return }
        record = value; writes++; transaction.oncomplete?.()
      }) },
    }) }
    return transaction
  } }
  const indexedDB = { open() { const request = {}; queueMicrotask(() => { request.result = db; request.onsuccess?.() }); return request } }
  const service = () => createProjectPersistence({ storage: () => storage, indexedDB: () => indexedDB })
  const snapshot = (image = '') => ({ version: 1, activeProjectId: 'project', projects: [{ id: 'project', name: '项目', activePageId: 'page', pages: [
    { id: 'page', name: '页面', modules: [{ instanceId: 'rectangle', layout: { x: 0, y: 0, w: 10, h: 10 },
      children: [{ props: { backgroundImage: image } }] }] },
  ] }] })
  return { values, service, snapshot, set failLocal(value) { failLocal = value }, set failDatabase(value) { failDatabase = value }, get writes() { return writes } }
}

test('localStorage 超额时图片仍保存到 IndexedDB，刷新优先恢复最新快照', async () => {
  const f = fixture()
  const first = f.service()
  await first.initialize()
  assert.equal(await first.save(f.snapshot()), true)
  const staleMirror = f.values.get(PROJECT_STORAGE_KEY)
  f.failLocal = true
  const image = 'data:image/png;base64,' + 'A'.repeat(10000)
  assert.equal(await first.save(f.snapshot(image)), true)
  assert.equal(f.values.get(PROJECT_STORAGE_KEY), staleMirror)
  const reload = f.service()
  await reload.initialize()
  assert.equal(reload.read().projects[0].pages[0].modules[0].children[0].props.backgroundImage, image)
})

test('原有 localStorage 项目可恢复，IndexedDB 失败时保留同步镜像，两者失败明确返回失败', async () => {
  const f = fixture()
  f.values.set(PROJECT_STORAGE_KEY, JSON.stringify(f.snapshot('https://example.com/background.png')))
  const service = f.service()
  await service.initialize()
  assert.equal(service.read().projects[0].pages[0].modules[0].children[0].props.backgroundImage, 'https://example.com/background.png')
  f.failDatabase = true
  assert.equal(await service.save(f.snapshot()), true)
  f.failLocal = true
  assert.equal(await service.save(f.snapshot()), false)
})

test('快速连续编辑合并待写快照，最终保存最新状态，坏数据不会覆盖正常镜像', async () => {
  const f = fixture()
  const service = f.service()
  await service.initialize()
  const saves = Array.from({ length: 30 }, (_, i) => service.save(f.snapshot(`https://example.com/${i}.png`)))
  assert.ok((await Promise.all(saves)).every(Boolean))
  assert.ok(f.writes <= 2)
  f.values.set(PROJECT_STORAGE_KEY, '{broken')
  const reload = f.service()
  await reload.initialize()
  assert.equal(reload.read().projects[0].pages[0].modules[0].children[0].props.backgroundImage, 'https://example.com/29.png')
})
