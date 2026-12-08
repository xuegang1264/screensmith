export const imageCollections = [
  { slug: 'agriculture-teal', name: '农业 · 青绿科技' },
  { slug: 'mushroom-blue', name: '菌菇种植 · 蓝色科技' },
]

export const imageCategories = [
  { value: 'background', label: '整屏背景' },
  { value: 'title-background', label: '标题背景' },
  { value: 'module-background', label: '模块底板' },
  { value: 'border', label: '边框' },
  { value: 'decoration', label: '装饰' },
  { value: 'icon', label: '图标' },
  { value: 'photo', label: '实景照片' },
]

// 统一使用应用基础路径，兼容部署在域名子目录的情况。
export function collectionAssetUrl(slug, path, baseUrl = '/') {
  return `${baseUrl.replace(/\/?$/, '/')}api/resources/collections/${slug}/${path}`
}

export function filterImageAssets(assets, category, query) {
  const keyword = query.trim().toLocaleLowerCase()
  return assets.filter(asset => (!category || asset.category === category) && (!keyword ||
    [asset.name, asset.description, asset.embeddedText, ...(asset.tags || [])]
      .join(' ').toLocaleLowerCase().includes(keyword)))
}
