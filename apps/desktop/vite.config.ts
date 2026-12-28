import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwind from '@tailwindcss/vite'
export default defineConfig({
  plugins: [vue(), tailwind()],
  clearScreen: false,
  define: { 'import.meta.env.KIVO_DESKTOP': JSON.stringify('true') },
  server: { proxy: { '/api/v1': 'http://127.0.0.1:3100' } },
  build: { target: 'es2022' },
})
