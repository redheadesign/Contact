import { defineConfig } from 'vite'
import { logos } from './src/brandIcons'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { verifyKit } from './scripts/kit.mjs'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Public builds opt in explicitly. A missing or altered local kit must fail loudly.
const publicUI = process.env.CONTACT_PUBLIC_UI === '1'
const list = publicUI ? './src/ListView.tsx' : './src/ListView.pro.js'
console.info('[Contact]', publicUI ? 'HeroUI · CONTACT_PUBLIC_UI=1' : verifyKit())

export default defineConfig({
  define: {
    __CONTACT_DIAGNOSTICS__: JSON.stringify(/-debug\.[1-9]\d*$/.test(
      JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version)),
  },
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
  resolve: {
    alias: { '#contact-list': fileURLToPath(new URL(list, import.meta.url)) },
    // The public HeroUI ListBox and its Virtualizer must share the same
    // collection context even when npm installed two React Aria versions.
    dedupe: publicUI ? ['react-aria-components'] : [],
  },
  clearScreen: false,
  server: { host: '127.0.0.1', strictPort: true, port: 1420, watch: { ignored: ['**/src-tauri/**'] } },
})
