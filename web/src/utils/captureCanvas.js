// 使用浏览器原生 SVG foreignObject 捕获实际预览 DOM，内嵌图片、背景和 ECharts canvas。
// 外部图片无法跨域读取时明确报错，用户可上传预览截图代替，避免保存缺图缩略图。
export async function captureCanvas(stage) {
  if (!stage || !stage.clientWidth || !stage.clientHeight) throw new Error('未找到可截图的画布')
  await document.fonts?.ready
  const width = stage.clientWidth, height = stage.clientHeight
  if (width * height > 20000000) throw new Error('画布过大，请上传缩略图')
  const resources = new Map()
  const embed = source => {
    if (source.startsWith('data:')) return Promise.resolve(source)
    const address = new URL(source, document.baseURI).href
    if (!resources.has(address)) resources.set(address, (async () => {
      const response = await fetch(address, { signal: AbortSignal.timeout(10000) })
      if (!response.ok) throw new Error('画布图片读取失败，请确认地址或跨域配置')
      const blob = await response.blob()
      if (!blob.type.startsWith('image/')) throw new Error('画布图片类型无效')
      return await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob) })
    })())
    return resources.get(address)
  }
  async function copyStyle(source, target, pseudo) {
    const computed = getComputedStyle(source, pseudo)
    for (const key of computed) target.style.setProperty(key, computed.getPropertyValue(key), computed.getPropertyPriority(key))
    for (const key of ['background-image', 'mask-image', '-webkit-mask-image', 'list-style-image']) {
      let css = computed.getPropertyValue(key)
      for (const match of [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)]) css = css.replace(match[0], `url("${await embed(match[1])}")`)
      if (css) target.style.setProperty(key, css)
    }
    return computed
  }
  async function clone(source) {
    if (source.nodeType === Node.TEXT_NODE) return source.cloneNode()
    if (source.nodeType !== Node.ELEMENT_NODE) return document.createTextNode('')
    if (['SCRIPT', 'STYLE', 'IFRAME'].includes(source.tagName) || source.matches('.moveable-control-box,.selecto-selection,.canvas-drag-handle')) return document.createTextNode('')
    // 内容容器只截取当前可见分区，避免读取不可见分区的远程图片。
    const visibility = getComputedStyle(source)
    if (visibility.display === 'none' || visibility.visibility === 'hidden') return document.createTextNode('')
    let target = source.cloneNode(false)
    if (source.tagName === 'CANVAS') {
      target = document.createElement('img')
      target.src = source.toDataURL('image/png')
    }
    await copyStyle(source, target)
    for (const attr of [...target.attributes]) if (attr.name.startsWith('on')) target.removeAttribute(attr.name)
    target.removeAttribute('srcset')
    if (source.tagName === 'IMG') target.src = await embed(source.currentSrc || source.src)
    if (source.tagName.toLowerCase() === 'image') {
      const href = source.getAttribute('href') || source.getAttribute('xlink:href')
      if (href) { target.removeAttribute('xlink:href'); target.setAttribute('href', await embed(href)) }
    }
    if (source.tagName === 'INPUT') target.setAttribute('value', source.value)
    if (source.tagName === 'TEXTAREA') target.textContent = source.value
    async function pseudo(name) {
      const style = getComputedStyle(source, name)
      if (style.content === 'none' || style.content === 'normal' || style.display === 'none') return
      const span = document.createElement('span')
      await copyStyle(source, span, name)
      span.style.content = 'normal'
      span.textContent = style.content.replace(/^["']|["']$/g, '')
      target.append(span)
    }
    await pseudo('::before')
    if (!['CANVAS', 'TEXTAREA'].includes(source.tagName)) for (const child of source.childNodes) target.append(await clone(child))
    await pseudo('::after')
    return target
  }
  const element = await clone(stage)
  Object.assign(element.style, { width: `${width}px`, height: `${height}px`, margin: '0', position: 'relative', left: '0', top: '0', transform: 'none', flex: 'none' })
  element.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml')
  const markup = new XMLSerializer().serializeToString(element)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await image.decode()
  const ratio = Math.min(1, 960 / width, 540 / height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('浏览器无法生成缩略图，请上传预览截图')
  return blob
}
