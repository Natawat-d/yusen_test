import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The app is served under a sub-path (default /yusen/). Override with VITE_BASE_PATH.
const base = (process.env.VITE_BASE_PATH ?? '/yusen').replace(/\/?$/, '/')
const backend = process.env.VITE_BACKEND ?? 'http://127.0.0.1:8000'

export default defineConfig({
  base,
  plugins: [react(), tailwindcss()],
  build: { chunkSizeWarningLimit: 900 },
  server: { proxy: { [`${base}api`]: { target: backend, changeOrigin: false } } },
})
