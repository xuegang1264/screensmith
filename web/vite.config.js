import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [vue()],
  // 编译产物与旧 /assets 素材地址分开，避免生产代理误拦截 JS/CSS。
  build: { copyPublicDir: false, assetsDir: '_app' },
  server: {
    proxy: {
      '/api/agent': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/api/auth': { target: 'http://127.0.0.1:8080', changeOrigin: true },
      '/api/assets': { target: 'http://127.0.0.1:8080', changeOrigin: true },
      '/api/templates': { target: 'http://127.0.0.1:8080', changeOrigin: true },
      '/api/template-thumbnails': { target: 'http://127.0.0.1:8080', changeOrigin: true },
      '/api/collections': { target: 'http://127.0.0.1:8080', changeOrigin: true },
      '/api/resources': { target: 'http://127.0.0.1:8080', changeOrigin: true },
      '/api/chat': { target: 'http://127.0.0.1:8080', changeOrigin: true },
      '/assets': { target: 'http://127.0.0.1:8080', changeOrigin: true },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
