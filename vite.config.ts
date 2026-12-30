import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// Previews and browser tests run under the same security policy as production.
const csp = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')).headers[0].headers[0].value.replace('https://*.supabase.co', 'https://*.supabase.co http://localhost:54321 ws://localhost:54321').replace('blob: https:;', 'blob: https: http://localhost:54321;')

export default defineConfig({
  preview: { headers: { 'Content-Security-Policy': csp } },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'theme.js'],
      manifest: {
        id: '/',
        name: 'Gridwell',
        short_name: 'Gridwell',
        description: 'Collaborative interface and layout design in the browser.',
        lang: 'en',
        start_url: '/files',
        scope: '/',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone'],
        orientation: 'any',
        background_color: '#18181B',
        theme_color: '#18181B',
        categories: ['productivity', 'graphics', 'design'],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        screenshots: [
          { src: 'screenshot-wide.png', sizes: '1440x900', type: 'image/png', form_factor: 'wide', label: 'The design editor' },
          { src: 'screenshot-narrow.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Your files on a phone' },
        ],
        shortcuts: [{ name: 'New design file', url: '/files?new=1', icons: [{ src: 'icon-192.png', sizes: '192x192' }] }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}', 'icon-192.png'],
        globIgnores: ['**/html2canvas*', '**/purify*', '**/index.es*'], // optional parts of the PDF library, never used
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        // Design data is never cached here: it lives in IndexedDB per account.
        runtimeCaching: [
          { urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com', handler: 'StaleWhileRevalidate', options: { cacheName: 'font-css' } },
          { urlPattern: ({ url }) => url.origin === 'https://fonts.gstatic.com', handler: 'CacheFirst',
            options: { cacheName: 'font-files', cacheableResponse: { statuses: [0, 200] }, expiration: { maxEntries: 120, maxAgeSeconds: 31536000 } } },
        ],
      },
    }),
  ],
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
})
