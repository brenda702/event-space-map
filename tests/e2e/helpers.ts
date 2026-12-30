import { expect, type Browser, type Page } from '@playwright/test'

export const API = 'http://localhost:54321'
export const sql = async (q: string) => (await (await fetch(`${API}/test-sql`, { method: 'POST', body: q })).json()) as Record<string, never>[]
/** Makes the server drop every save, as if it were unreachable. */
export const blockSaves = (on: boolean) => fetch(`${API}/test-fault`, { method: 'POST', body: on ? 'on' : 'off' })
let n = 0
export async function signUp(page: Page, name: string) {
  const email = `${name.toLowerCase().replace(/\W/g, '')}.${Date.now()}.${++n}@example.com`
  await page.goto('/signup')
  await page.getByLabel('Name').fill(name); await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/(files|s\/|file)/)
  return email
}
export async function newUser(browser: Browser, name: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage(), errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const email = await signUp(page, name)
  return { context, page, email, errors }
}
export async function newFile(page: Page) {
  await page.goto('/files'); await page.getByRole('button', { name: 'New file' }).first().click()
  await expect(page).toHaveURL(/\/file\//); await expect(page.getByText('Loading page')).toHaveCount(0); await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeEnabled()
  return page.url().split('/').pop()!
}
/** Coordinates are relative to the canvas's top-left corner. */
export async function drag(page: Page, from: [number, number], to: [number, number], o: { steps?: number; hold?: boolean; down?: string } = {}) {
  const b = (await page.getByTestId('canvas').boundingBox())!
  if (o.down) await page.keyboard.down(o.down)
  await page.mouse.move(b.x + from[0], b.y + from[1]); await page.mouse.down(); await page.mouse.move(b.x + to[0], b.y + to[1], { steps: o.steps ?? 8 })
  if (!o.hold) await page.mouse.up()
  if (o.down) await page.keyboard.up(o.down)
}
export async function click(page: Page, at: [number, number], o: { count?: number; mod?: boolean; shift?: boolean } = {}) {
  await page.getByTestId('canvas').click({ position: { x: at[0], y: at[1] }, clickCount: o.count ?? 1, modifiers: [...(o.mod ? ['ControlOrMeta' as const] : []), ...(o.shift ? ['Shift' as const] : [])] })
}
export const draw = async (page: Page, key: string, from: [number, number], to: [number, number]) => { await page.keyboard.press(key); await drag(page, from, to) }
export const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible()
export const layers = (page: Page) => page.getByRole('treeitem')
export const layer = (page: Page, name: string) => page.getByRole('treeitem').filter({ hasText: new RegExp(`^${name}$`) })
/** What the database holds for a file's first page. */
export async function stored(file: string) {
  const [r] = await sql(`select d.canvas_data from design_documents d join design_pages p on p.id=d.page_id where p.file_id='${file}' order by p.sort_order limit 1`)
  return (r.canvas_data as { nodes: Record<string, any>[] }).nodes
}
export const field = (page: Page, label: string) => page.getByRole('textbox', { name: label, exact: true })
export async function setField(page: Page, label: string, value: string) { await field(page, label).fill(value); await field(page, label).press('Enter') }
export async function choose(page: Page, label: string, option: string) { await page.getByRole('combobox', { name: label, exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click() }
