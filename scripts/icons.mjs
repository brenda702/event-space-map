// Regenerates the app icons from the logo. Needs Playwright's Chromium: node scripts/icons.mjs
import { writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
const mark = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${12 - pad} ${10 - pad} ${40 + pad * 2} ${40 + pad * 2}" width="100%" height="100%"><g transform="translate(-1 -1)" fill="none" stroke="#FAFAFA" stroke-width="4"><path d="M39 20H20v24h24V25M44 34H33"/><rect x="39" y="15" width="10" height="10"/></g></svg>`
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] })
for (const [name, size, radius, pad] of [['icon-192', 192, 34, 10], ['icon-512', 512, 90, 10], ['icon-maskable-512', 512, 0, 20], ['apple-touch-icon', 180, 0, 12]]) {
  const p = await browser.newPage({ viewport: { width: size, height: size } })
  await p.setContent(`<body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px;background:#18181B;border-radius:${radius}px;overflow:hidden">${mark(pad)}</div>`)
  writeFileSync(`public/${name}.png`, await p.screenshot({ omitBackground: true })); await p.close()
}
await browser.close()
