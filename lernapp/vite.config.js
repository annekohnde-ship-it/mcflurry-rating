import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'client',
  build: { outDir: '../dist', emptyOutDir: true },
  server: { host: true, proxy: { '/api': 'http://localhost:3000' } },
  plugins: [react()],
})
