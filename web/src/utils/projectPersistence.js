export const PROJECT_STORAGE_KEY = 'ai-ui-editor-projects-v1'

export function parseProjectSnapshot(raw) {
  try {
    const saved = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (saved?.version !== 1 || !Array.isArray(saved.projects) || !saved.projects.length) return null
    const ids = new Set()
    const validName = name => typeof name === 'string' && name.trim().length > 0
    for (const project of saved.projects) {
      if (!project || typeof project.id !== 'string' || ids.has(project.id) || !validName(project.name)) return null
      ids.add(project.id)
      if (!Array.isArray(project.pages) || !project.pages.length) return null
      for (const page of project.pages) {
        if (!page || typeof page.id !== 'string' || ids.has(page.id) || !validName(page.name) || !Array.isArray(page.modules)) return null
        ids.add(page.id)
        if (!page.modules.every(module => module && typeof module.instanceId === 'string' && module.layout &&
          ['x', 'y', 'w', 'h'].every(key => Number.isFinite(module.layout[key])))) return null
      }
      if (!project.pages.some(page => page.id === project.activePageId)) project.activePageId = project.pages[0].id
    }
    if (!Number.isFinite(saved.savedAt) || saved.savedAt < 0) saved.savedAt = 0
    return saved
  } catch { return null }
}

// 小项目同步镜像到 localStorage，含图片的大项目通过 IndexedDB 保存。
// 启动时先加载再挂载编辑器，避免异步恢复覆盖用户刚开始的编辑。
export function createProjectPersistence({ storage = () => globalThis.localStorage, indexedDB = () => globalThis.indexedDB } = {}) {
  let database
  let initialized = false
  let cached = null
  let timestamp = 0
  let pending = null
  let writing = false
  const local = () => { try { return parseProjectSnapshot(storage()?.getItem(PROJECT_STORAGE_KEY)) } catch { return null } }
  function open() {
    if (!database) database = new Promise(resolve => {
      try {
        if (!indexedDB()) { resolve(null); return }
        const request = indexedDB().open('ai-ui-editor', 1)
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('snapshots')) request.result.createObjectStore('snapshots')
        }
        request.onsuccess = () => {
          request.result.onversionchange = () => request.result.close()
          resolve(request.result)
        }
        request.onerror = () => resolve(null)
        request.onblocked = () => resolve(null)
      } catch { resolve(null) }
    })
    return database
  }
  async function initialize() {
    const mirror = local()
    let durable = null
    const db = await open()
    if (db) durable = await new Promise(resolve => {
      try {
        const transaction = db.transaction('snapshots', 'readonly')
        const request = transaction.objectStore('snapshots').get('current')
        request.onsuccess = () => resolve(parseProjectSnapshot(request.result))
        request.onerror = () => resolve(null)
        transaction.onabort = () => resolve(null)
      } catch { resolve(null) }
    })
    cached = durable && (!mirror || (durable.savedAt || 0) >= (mirror.savedAt || 0)) ? durable : mirror
    timestamp = cached?.savedAt || 0
    initialized = true
    return cached
  }
  function save(snapshot) {
    timestamp = Math.max(Date.now(), timestamp + 1)
    let serialized
    try { serialized = JSON.stringify({ ...snapshot, savedAt: timestamp }) } catch { return Promise.resolve(false) }
    if (initialized) cached = parseProjectSnapshot(serialized)
    let localSaved = false
    try { storage().setItem(PROJECT_STORAGE_KEY, serialized); localSaved = true } catch { /* 使用 IndexedDB。 */ }
    try { if (!indexedDB()) return Promise.resolve(localSaved) } catch { return Promise.resolve(localSaved) }
    return new Promise(resolve => {
      if (pending) {
        pending.serialized = serialized
        pending.localSaved = localSaved
        pending.resolvers.push(resolve)
      } else pending = { serialized, localSaved, resolvers: [resolve] }
      drain()
    })
  }
  async function drain() {
    if (writing) return
    writing = true
    // 连续拖动只排队最新快照，不堆积多份带 base64 图片的大对象。
    while (pending) {
      const batch = pending
      pending = null
      const db = await open()
      const success = db ? await new Promise(resolve => {
        try {
          const transaction = db.transaction('snapshots', 'readwrite')
          transaction.objectStore('snapshots').put(batch.serialized, 'current')
          transaction.oncomplete = () => resolve(true)
          transaction.onerror = () => resolve(batch.localSaved)
          transaction.onabort = () => resolve(batch.localSaved)
        } catch { resolve(batch.localSaved) }
      }) : batch.localSaved
      batch.resolvers.forEach(resolve => resolve(success))
    }
    writing = false
  }

  return { initialize, read: () => initialized ? cached : local(), save }
}
export const projectPersistence = createProjectPersistence()
