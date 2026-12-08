import test from 'node:test'
import assert from 'node:assert/strict'
import { fitPreviewViewport } from '../src/utils/previewViewport.js'

test('窗口和全屏预览整张等比缩放并居中留边，不改变原始画布大小', () => {
  const design = { width: 1920, height: 1080 }
  const small = fitPreviewViewport(design, { width: 960, height: 540 }, 'contain')
  assert.equal(small.transform, 'scale(0.5)')
  assert.equal(small.left, '0px')
  assert.equal(small.width, '1920px')
  const wide = fitPreviewViewport(design, { width: 2560, height: 1080 }, 'contain')
  assert.equal(wide.transform, 'scale(1)')
  assert.equal(wide.left, '320px')
  const tall = fitPreviewViewport(design, { width: 1920, height: 1200 }, 'contain')
  assert.equal(tall.top, '60px')
  assert.equal(fitPreviewViewport(design, { width: 3840, height: 2160 }, 'contain').transform, 'scale(2)')
  assert.deepEqual(design, { width: 1920, height: 1080 })
  assert.equal(fitPreviewViewport(design, { width: 0, height: 0 }), null)
})


test('默认铺满模式上下左右均贴边，宽屏和全屏不产生外部空隙且不裁剪内容', () => {
  const design = { width: 1400, height: 650 }
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1920, height: 1080 }, { width: 900, height: 1200 }]) {
    const style = fitPreviewViewport(design, viewport)
    assert.equal(style.left, '0px')
    assert.equal(style.top, '0px')
    assert.equal(style.transform, `scale(${viewport.width / design.width}, ${viewport.height / design.height})`)
    assert.equal(style.width, '1400px')
    assert.equal(style.height, '650px')
  }
})
