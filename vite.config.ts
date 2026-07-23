import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.PORT) || 5173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': process.env.VITE_API_TARGET || 'http://localhost:3001',
    },
  },
})
