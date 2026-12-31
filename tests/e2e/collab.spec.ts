import { expect, test } from '@playwright/test'
import { blockSaves, click, drag, draw, field, layer, layers, newFile, newUser, saved, setField, sql, stored } from './helpers'

test.afterEach(() => blockSaves(false))

test('two people edit together, see each other, and undo only their own work', async ({ browser }) => {
  const a = await newUser(browser, 'Ann Example'), b = await newUser(browser, 'Bob Example')
  const file = await newFile(a.page); await draw(a.page, 'r', [200, 200], [300, 300]); await saved(a.page)
  await a.page.getByRole('button', { name: 'Share', exact: true }).click(); await a.page.getByLabel('Email address').fill(b.email); await a.page.getByRole('combobox', { name: 'Access', exact: true }).click(); await a.page.getByRole('option', { name: 'Can edit' }).click(); await a.page.getByRole('button', { name: 'Invite' }).click()
  await expect(a.page.getByRole('dialog').getByText('Bob Example')).toBeVisible(); await a.page.keyboard.press('Escape')
  await b.page.goto(`/file/${file}`); await expect(layer(b.page, 'Rectangle')).toBeVisible()
  await expect(a.page.getByRole('button', { name: 'Go to Bob Example' })).toBeVisible(); await expect(b.page.getByRole('button', { name: 'Go to Ann Example' })).toBeVisible()
  await draw(b.page, 'o', [600, 500], [700, 600]); await expect(layer(a.page, 'Ellipse')).toBeVisible()
  await layer(a.page, 'Rectangle').click(); await setField(a.page, 'Width', '222'); await layer(b.page, 'Rectangle').click(); await expect(field(b.page, 'Width')).toHaveValue('222')
  await a.page.keyboard.press('Escape'); await a.page.getByTestId('canvas').focus(); await a.page.keyboard.press('ControlOrMeta+z'); await expect(field(b.page, 'Width')).toHaveValue('100'); await expect(layer(a.page, 'Ellipse')).toBeVisible()
  await saved(a.page); await saved(b.page); expect((await stored(file)).map((n) => n.type).sort()).toEqual(['ellipse', 'rect'])
  // comments with a mention
  await b.page.keyboard.press('Escape'); await b.page.getByTestId('canvas').focus(); await b.page.keyboard.press('c'); await click(b.page, [400, 400]); await b.page.getByLabel('Comment', { exact: true }).last().fill('Looks good @An'); await b.page.getByRole('option', { name: /Ann Example/ }).getByRole('button').click(); await b.page.getByRole('button', { name: 'Comment', exact: true }).last().click()
  await a.page.getByRole('button', { name: 'Comment by Bob Example' }).click(); await expect(a.page.getByText('@Ann Example')).toBeVisible(); await a.page.getByLabel('Reply').fill('Thanks'); await a.page.keyboard.press('Enter'); await expect(b.page.getByText('Thanks')).toBeVisible()
  await a.page.getByRole('button', { name: 'Resolve' }).click(); await expect(b.page.getByRole('button', { name: 'Comment by Ann Example' })).toHaveCount(0)
  // downgrade to viewer takes effect in the open tab
  await a.page.getByRole('button', { name: 'Share', exact: true }).click(); await a.page.getByRole('combobox', { name: 'Access for Bob Example' }).click(); await a.page.getByRole('option', { name: 'Can view' }).click()
  await expect(b.page.getByText('View only')).toBeVisible(); await expect(b.page.getByRole('button', { name: 'Frame', exact: true })).toHaveCount(0)
  expect([...a.errors, ...b.errors]).toEqual([]); await a.context.close(); await b.context.close()
})

test('work done offline survives a reload and merges on reconnect', async ({ browser }) => {
  const a = await newUser(browser, 'Ann Example'), file = await newFile(a.page)
  await draw(a.page, 'r', [200, 200], [300, 300]); await saved(a.page)
  await a.page.evaluate(() => navigator.serviceWorker.ready); await a.page.reload(); await expect(layer(a.page, 'Rectangle')).toBeVisible(); await a.page.waitForTimeout(500)
  await blockSaves(true); await a.context.setOffline(true); await draw(a.page, 'o', [500, 200], [600, 300]); await expect(a.page.getByRole('status').filter({ hasText: 'Offline' })).toBeVisible()
  await a.page.reload(); await expect(layers(a.page)).toHaveCount(2)
  expect((await stored(file)).length).toBe(1)
  await blockSaves(false); await a.context.setOffline(false); await expect.poll(async () => (await stored(file)).length, { timeout: 20_000 }).toBe(2)
  await a.context.close()
})

test('closing the browser before autosave does not lose work', async ({ browser }) => {
  const a = await newUser(browser, 'Ann Example'), file = await newFile(a.page)
  await blockSaves(true); await draw(a.page, 'r', [200, 200], [300, 300]); await expect(layer(a.page, 'Rectangle')).toBeVisible(); await a.page.waitForTimeout(100)
  await a.page.close({ runBeforeUnload: false }); expect((await stored(file)).length).toBe(0); await blockSaves(false)
  const p = await a.context.newPage(); await p.goto(`/file/${file}`); await expect(layer(p, 'Rectangle')).toBeVisible(); await expect.poll(async () => (await stored(file)).length).toBe(1); await a.context.close()
})

test('strangers are kept out, and share links obey their role', async ({ browser }) => {
  const a = await newUser(browser, 'Ann Example'), eve = await newUser(browser, 'Eve Outsider'), file = await newFile(a.page)
  await draw(a.page, 'r', [200, 200], [300, 300]); await saved(a.page)
  await eve.page.goto(`/file/${file}`); await expect(eve.page.getByText('File not available')).toBeVisible()
  await a.page.getByRole('button', { name: 'Share', exact: true }).click(); await a.page.getByRole('button', { name: 'Create link' }).click(); const view = await a.page.getByLabel('New link').inputValue()
  const anon = await browser.newContext(), ap = await anon.newPage(); await ap.goto(view); await expect(ap.getByRole('heading', { name: 'Untitled' })).toBeVisible(); await expect(ap.getByRole('img', { name: /Design preview/ })).toBeVisible()
  await eve.page.goto(view); await expect(eve.page).toHaveURL(new RegExp(`/file/${file}`)); await expect(eve.page.getByText('View only')).toBeVisible()
  await drag(eve.page, [250, 250], [500, 500]); await eve.page.keyboard.press('Delete'); await eve.page.waitForTimeout(300); await expect(layer(eve.page, 'Rectangle')).toHaveCount(1)
  // bypassing the interface does not help
  const status = await eve.page.evaluate(async (id) => { const t = JSON.parse(localStorage.getItem('gridwell-auth')!).access_token; return (await fetch('http://localhost:54321/rest/v1/rpc/save_document', { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ p_page: id, p_canvas: {}, p_state: '', p_assets: [], p_base: 1 }) })).status }, (await sql(`select id from design_pages where file_id='${file}'`))[0].id as string)
  expect(status).toBe(403)
  await a.page.getByRole('button', { name: 'Turn off' }).click(); await expect(a.page.getByRole('button', { name: 'Turn off' })).toHaveCount(0); await ap.reload(); await expect(ap.getByText('This link does not work')).toBeVisible()
  await a.context.close(); await eve.context.close(); await anon.close()
})

test('a public file opens for everyone on the home page, read-only, until it is turned off', async ({ browser }) => {
  const a = await newUser(browser, 'Ann Example'), eve = await newUser(browser, 'Eve Outsider'), file = await newFile(a.page)
  await draw(a.page, 'r', [200, 200], [300, 300]); await saved(a.page)
  const anon = await browser.newContext(), p = await anon.newPage(), preview = p.getByRole('img', { name: /Design preview/ })
  await p.goto(`/file/${file}`); await expect(p).toHaveURL(/login\?next=/)
  await sql(`update private.site set home_workspace=(select p.workspace_id from design_files f join projects p on p.id=f.project_id where f.id='${file}')`)
  try {
    await a.page.getByRole('button', { name: 'Share', exact: true }).click(); await a.page.getByRole('switch', { name: /Anyone can view/ }).click(); await expect(a.page.getByRole('button', { name: 'Copy the public address' })).toBeVisible()
    for (const at of ['/', '/files', `/file/${file}`]) { await p.goto(at); await expect(preview).toBeVisible(); await expect(p.getByRole('heading', { name: 'Untitled' })).toBeVisible() }
    await p.getByRole('button', { name: 'Zoom in' }).click(); await p.getByRole('button', { name: 'Fit to screen' }).click()
    await eve.page.goto(`/file/${file}`); await expect(eve.page.getByRole('img', { name: /Design preview/ })).toBeVisible(); await expect(eve.page.getByTestId('canvas')).toHaveCount(0)
    // a second public file turns the home page into a list
    const second = await newFile(a.page); await sql(`update design_files set is_public=true, name='Second plan' where id='${second}'`)
    await p.goto('/'); await p.getByRole('link', { name: /Second plan/ }).click(); await expect(p).toHaveURL(new RegExp(second)); await expect(p.getByText('This page is empty')).toBeVisible()
    await sql(`update design_files set is_public=false where id='${second}'`)
    await p.goto('/'); await p.getByRole('link', { name: 'Log in' }).click(); await expect(p.getByLabel('Password')).toBeVisible()
    await a.page.goto(`/file/${file}`); await a.page.getByRole('button', { name: 'Share', exact: true }).click(); await a.page.getByRole('switch', { name: /Anyone can view/ }).click(); await expect(a.page.getByRole('button', { name: 'Copy the public address' })).toHaveCount(0)
    await p.goto('/'); await expect(p).toHaveURL(/login/); await p.goto(`/file/${file}`); await expect(p).toHaveURL(/login/)
  } finally { await sql('update private.site set home_workspace=null') }
  expect([...a.errors, ...eve.errors]).toEqual([])
  await a.context.close(); await eve.context.close(); await anon.close()
})
