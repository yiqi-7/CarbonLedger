import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: { host: '127.0.0.1', proxy: { '/api': { target: process.env.CARBON_API_TARGET || 'http://111.229.48.14', changeOrigin: true } } },
  preview: { host: '127.0.0.1', allowedHosts: ['.trycloudflare.com'], proxy: { '/api': { target: process.env.CARBON_API_TARGET || 'http://111.229.48.14', changeOrigin: true } } },
})
