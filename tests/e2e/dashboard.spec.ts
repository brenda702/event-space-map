import { expect, test } from '@playwright/test'
import { draw, field, newFile, newUser, saved, signUp } from './helpers'

test('log in, log out and route protection', async ({ page }) => {
  await page.goto('/files/trash'); await expect(page).toHaveURL(/login\?next=/); await page.goto('/files'); await expect(page).toHaveURL(/login/)
  const email = await signUp(page, 'Ann Example'); await page.getByRole('button', { name: /Ann Example$/ }).last().click(); await page.getByRole('menuitem', { name: 'Log out' }).click(); await expect(page).toHaveURL(/login/)
  await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill('wrong'); await page.getByRole('button', { name: 'Log in' }).click(); await expect(page.getByRole('alert')).toContainText('do not match')
  await page.getByLabel('Password').fill('correct horse battery'); await page.getByRole('button', { name: 'Log in' }).click(); await expect(page.getByRole('heading', { name: 'Recent' })).toBeVisible()
  await page.goto('/signup').catch(() => {}); await expect(page).toHaveURL(/files/)
})
test('unconfirmed accounts are told to check their email', async ({ page }) => {
  await page.goto('/signup'); await page.getByLabel('Name').fill('P'); await page.getByLabel('Email').fill(`pending${Date.now()}@example.com`); await page.getByLabel('Password').fill('correct horse battery'); await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
})
test('organise files: rename, favourite, duplicate, project, archive, trash, restore, delete', async ({ page }) => {
  await signUp(page, 'Ann Example'); await newFile(page); await draw(page, 'r', [200, 200], [300, 300]); await saved(page); await page.waitForTimeout(800); await page.goto('/files')
  await expect(page.locator('main img')).toHaveCount(1) // thumbnail
  await expect.poll(() => page.locator('main img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  const menu = async (file: string, item: string) => { await page.getByRole('button', { name: `${file} options`, exact: true }).click(); await page.getByRole('menuitem', { name: item, exact: true }).click() }
  await menu('Untitled', 'Rename'); await field(page, 'Name').fill('Poster'); await page.getByRole('button', { name: 'Rename' }).click(); await expect(page.getByRole('button', { name: 'Open Poster' })).toBeVisible()
  await menu('Poster', 'Duplicate'); await expect(page.getByRole('button', { name: 'Open Poster copy' })).toBeVisible(); await expect(page.locator('main img')).toHaveCount(2)
  await menu('Poster', 'Add to favourites'); await page.getByRole('link', { name: 'Favourites' }).click(); await expect(page.getByRole('button', { name: 'Open Poster', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Open Poster copy' })).toHaveCount(0)
  await page.getByRole('button', { name: /workspace options/ }).click(); await page.getByRole('menuitem', { name: 'New project' }).click(); await field(page, 'Project name').fill('Spring'); await page.getByRole('button', { name: 'Create' }).click(); await expect(page.getByRole('heading', { name: 'Spring' })).toBeVisible()
  await page.getByRole('link', { name: 'Recent' }).click(); await page.getByRole('button', { name: 'Poster copy options' }).click(); await page.getByRole('menuitem', { name: 'Move to', exact: true }).hover(); await page.getByRole('menuitem', { name: /Spring/ }).click(); await expect(page.getByText('File moved')).toBeVisible()
  await page.getByRole('link', { name: 'Spring' }).click(); await expect(page.getByRole('button', { name: 'Open Poster copy' })).toBeVisible()
  await menu('Poster copy', 'Archive'); await page.getByRole('link', { name: 'Archive' }).click(); await expect(page.getByRole('button', { name: 'Open Poster copy' })).toBeVisible(); await menu('Poster copy', 'Restore from archive')
  await page.getByRole('link', { name: 'Spring' }).click(); await menu('Poster copy', 'Move to trash'); await page.getByRole('link', { name: 'Trash' }).click(); await menu('Poster copy', 'Restore'); await expect(page.getByText('Trash is empty')).toBeVisible()
  await page.getByRole('link', { name: 'Spring' }).click(); await menu('Poster copy', 'Move to trash'); await page.getByRole('link', { name: 'Trash' }).click(); await menu('Poster copy', 'Delete forever'); await page.getByRole('button', { name: 'Delete forever' }).click(); await expect(page.getByText('Trash is empty')).toBeVisible()
  await page.getByRole('link', { name: 'Recent' }).click(); await page.getByRole('searchbox', { name: 'Search files' }).fill('nothing'); await expect(page.getByText('No matching files')).toBeVisible(); await page.getByRole('searchbox').fill('post'); await expect(page.getByRole('button', { name: 'Open Poster' })).toBeVisible()
  await page.getByRole('button', { name: 'Show as list' }).click(); await expect(page.getByRole('table')).toBeVisible()
})
test('workspaces share projects with members by role', async ({ browser }) => {
  const a = await newUser(browser, 'Ann Example'), b = await newUser(browser, 'Bob Example')
  await a.page.getByRole('button', { name: 'New workspace' }).click(); await field(a.page, 'Workspace name').fill('Studio'); await a.page.getByRole('button', { name: 'Create' }).click(); await a.page.getByRole('button', { name: 'Members' }).click()
  await a.page.getByLabel('Email address').fill(b.email); await a.page.getByRole('button', { name: 'Invite' }).click(); await expect(a.page.getByRole('dialog').getByText('Bob Example')).toBeVisible(); await a.page.keyboard.press('Escape')
  await a.page.getByRole('main').getByRole('button', { name: 'New project' }).click(); await field(a.page, 'Project name').fill('Site'); await a.page.getByRole('button', { name: 'Create' }).click(); await a.page.getByRole('button', { name: 'New file' }).first().click(); await expect(a.page).toHaveURL(/\/file\//)
  await b.page.goto('/files'); await b.page.getByRole('link', { name: 'Site' }).click(); await b.page.getByRole('button', { name: 'Open Untitled' }).click(); await expect(b.page.getByRole('button', { name: 'Frame', exact: true })).toBeVisible()
  await a.context.close(); await b.context.close()
})
test('is installable and works on a phone', async ({ browser }) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), page = await c.newPage(); await signUp(page, 'Ann Example')
  const m = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready, f = await (await fetch(document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href)).json(); return { active: !!r.active || !!r.waiting, f } })
  expect(m.active).toBe(true); expect(m.f).toMatchObject({ name: 'Gridwell', display: 'standalone', start_url: '/files' }); expect(m.f.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true)
  const cdp = await c.newCDPSession(page); const e = (await cdp.send('Page.getInstallabilityErrors')) as { installabilityErrors: { errorId: string }[] }; expect(e.installabilityErrors.filter((x) => x.errorId !== 'in-incognito')).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByRole('button', { name: 'Open menu' }).click(); await page.getByRole('link', { name: 'Templates' }).click(); await page.getByRole('button', { name: /Mobile app/ }).click(); await expect(page.getByText('Preview only on small screens')).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390); await c.close()
})
