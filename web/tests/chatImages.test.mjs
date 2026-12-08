import test from 'node:test'
import assert from 'node:assert/strict'
import { readChatImage } from '../src/utils/chatImages.js'

test('拒绝不支持的图片格式、空文件和超限图片', async () => {
  await assert.rejects(readChatImage({ type: 'image/svg+xml', size: 10 }), /只支持/)
  await assert.rejects(readChatImage({ type: 'image/png', size: 0 }), /2MB/)
  await assert.rejects(readChatImage({ type: 'image/png', size: 2 * 1024 * 1024 + 1 }), /2MB/)
})

test('读取附件并解码校验；损坏图片不能上传', async () => {
  const previousReader = globalThis.FileReader, previousImage = globalThis.Image
  let broken = false
  globalThis.FileReader = class {
    readAsDataURL() { this.result = 'data:image/png;base64,test'; this.onload() }
  }
  globalThis.Image = class {
    async decode() { if (broken) throw new Error('invalid') }
  }
  try {
    assert.deepEqual(await readChatImage({ name: '参考.png', type: 'image/png', size: 20 }), { name: '参考.png', data_url: 'data:image/png;base64,test' })
    broken = true
    await assert.rejects(readChatImage({ type: 'image/png', size: 20 }), /无法解码/)
  } finally { globalThis.FileReader = previousReader; globalThis.Image = previousImage }
})
