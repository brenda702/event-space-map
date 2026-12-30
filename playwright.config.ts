import { defineConfig } from '@playwright/test'

// Runs the production build against the local test backend in tests/stack.
const env = { VITE_SUPABASE_URL: 'http://localhost:54321', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local' }
export default defineConfig({
  testDir: 'tests/e2e', timeout: 60_000, workers: 1, retries: 0, reporter: 'list',
  expect: { timeout: 10_000 },
  use: { baseURL: 'http://localhost:4173', viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure', launchOptions: { executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] } },
  webServer: [
    { command: 'node tests/stack/server.mjs', url: 'http://localhost:54321/health', reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
    { command: 'node_modules/.bin/vite build --outDir node_modules/.e2e && exec node_modules/.bin/vite preview --outDir node_modules/.e2e --port 4173 --strictPort', url: 'http://localhost:4173', env, timeout: 180_000, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
  ],
})
