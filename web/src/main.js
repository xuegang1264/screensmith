import { createApp, watch } from 'vue'
import { authState } from './utils/auth.js'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import './style.css'
import 'element-plus/dist/index.css'
import './element-plus-theme.css'
import './canvas-theme.css'
import { projectPersistence } from './utils/projectPersistence.js'
import App from './App.vue'
import router from './router'
import * as ElementPlusIconsVue from '@element-plus/icons-vue'

// 恢复项目后再挂载，尤其是 localStorage 容量不足时保存到 IndexedDB 的图片。
async function bootstrap() {
  await projectPersistence.initialize()
  const app = createApp(App)
  for (const [key, component] of Object.entries(ElementPlusIconsVue)) app.component(key, component)
  app.use(createPinia())
  app.use(router)
  watch(() => authState.token, token => {
    if (!token && !router.currentRoute.value.meta.public) router.replace('/login')
  })
  app.use(ElementPlus)
  app.mount('#app')
}
bootstrap()
