import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { collectionAssetUrl, filterImageAssets, imageCategories, imageCollections } from '../src/utils/imageAssets.js'

test('图片目录的两套素材均可访问，并使用菜单支持的用途分类', () => {
  const categories = new Set(imageCategories.map(item => item.value))
  let count = 0
  for (const collection of imageCollections) {
    const data = JSON.parse(fs.readFileSync(`public/assets/collections/${collection.slug}/manifest.json`, 'utf8'))
    const ids = new Set()
    for (const asset of data.assets) {
      assert.ok(categories.has(asset.category), asset.category)
      assert.ok(!ids.has(asset.id), asset.id)
      ids.add(asset.id)
      assert.ok(fs.existsSync(`public/assets/collections/${collection.slug}/${asset.path}`))
      assert.ok(asset.width > 0 && asset.height > 0)
      count++
    }
  }
  assert.equal(count, 61)
})

test('图片搜索组合分类过滤，支持描述、标签和图中符号', () => {
  const assets = [
    { name: '温度', category: 'icon', description: '蓝色立体图标', tags: ['环境'], embeddedText: '°C' },
    { name: '蓝色背景', category: 'background', description: '科技背景', tags: [] },
  ]
  assert.equal(filterImageAssets(assets, '', ' 蓝色 ').length, 2)
  assert.deepEqual(filterImageAssets(assets, 'icon', '环境'), [assets[0]])
  assert.deepEqual(filterImageAssets(assets, 'icon', '°c'), [assets[0]])
  assert.deepEqual(filterImageAssets(assets, 'background', '温度'), [])
})

test('图片和目录 URL 使用应用基础路径，支持子路径部署', () => {
  assert.equal(collectionAssetUrl('mushroom-blue', 'photos/test.png'), '/api/resources/collections/mushroom-blue/photos/test.png')
  assert.equal(collectionAssetUrl('mushroom-blue', 'manifest.json', '/editor/'), '/editor/api/resources/collections/mushroom-blue/manifest.json')
  assert.equal(collectionAssetUrl('mushroom-blue', 'manifest.json', '/editor'), '/editor/api/resources/collections/mushroom-blue/manifest.json')
})
