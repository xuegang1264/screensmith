// 从仓库根目录运行 node server/scripts/export-web-fixtures.mjs。
// 以 Web 的实际工厂/导出校验生成跨服务回归样例，不包含账号或业务数据。
import { writeFileSync } from 'node:fs'
import { createPinia, setActivePinia } from '../../web/node_modules/pinia/dist/pinia.mjs'
import { useGridStore } from '../../web/src/stores/gridStore.js'
import { screenLayouts } from '../../web/src/components/editor/layouts/catalog.js'
import { syncComposition } from '../../web/src/utils/compositions.js'
const fixtures = []
for (const layout of screenLayouts) {
  setActivePinia(createPinia())
  const grid = useGridStore()
  grid.createPageFromLayout(layout.id)
  fixtures.push({ name: layout.id, document: grid.exportTemplateDocument() })
}
setActivePinia(createPinia())
const grid = useGridStore()
for (const type of ['metric-card', 'ranking-list', 'tabs', 'carousel', 'user-info', 'progress-gauge']) grid.insertComponent(type)
fixtures.push({ name: 'native-progress-and-compositions', document: grid.exportTemplateDocument() })
const old = grid.groups.find(g => g.composition?.type === 'ranking-list')
old.composition.version = 1
syncComposition(old, grid.modules, null, grid.canvasSize, true)
fixtures.push({ name: 'legacy-ranking-v1', document: grid.exportTemplateDocument() })
writeFileSync(new URL('../internal/backend/testdata/web_templates.json', import.meta.url), JSON.stringify(fixtures) + '\n')
