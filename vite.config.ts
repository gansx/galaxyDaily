import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createKimiProxyPlugin } from './server/kimiProxy'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [vue(), createKimiProxyPlugin(env)],
    server: {
      host: '0.0.0.0',
      port: 5173,
    },
    preview: {
      host: '0.0.0.0',
      port: 4173,
    },
  }
})
