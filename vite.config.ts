import { defineConfig } from 'vite'
import { logos } from './src/brandIcons'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The optional licensed component stays on the developer's machine.
const kit = new URL('./vendor/heroui-pro/dist/components/list-view/index.js', import.meta.url)
const list =
  existsSync(kit) && process.env.CONTACT_PUBLIC_UI !== '1'
    ? './src/ListView.pro.js'
    : './src/ListView.tsx'

export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    {
      name: 'local-brand-vectors',
      enforce: 'pre',
      transform(_, id) {
        if (id.endsWith('/src/brandIcons.ts')) return 'export const logos=' + JSON.stringify(logos)
      },
    },
  ],
  publicDir: false,
  resolve: { alias: { '#contact-list': fileURLToPath(new URL(list, import.meta.url)) } },
  clearScreen: false,
  server: { host: '127.0.0.1', strictPort: true, port: 1420, watch: { ignored: ['**/src-tauri/**'] } },
})
