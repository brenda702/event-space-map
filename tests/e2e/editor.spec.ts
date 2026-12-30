import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { choose, click, drag, draw, field, layer, layers, newFile, saved, setField, signUp, sql, stored } from './helpers'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64')
let errors: string[]
test.beforeEach(async ({ page }) => { errors = []; page.on('pageerror', (e) => errors.push(e.message)); await signUp(page, 'Ann Example') })
test.afterEach(() => expect(errors).toEqual([]))

test('create, edit, save, refresh, reopen and carry on without losing work', async ({ page }) => {
  const file = await newFile(page)
  await draw(page, 'r', [200, 200], [400, 320])
  await expect(field(page, 'Width')).toHaveValue('200'); await expect(field(page, 'Height')).toHaveValue('120')
  await draw(page, 'o', [500, 200], [600, 300])
  await page.keyboard.press('t'); await click(page, [250, 450]); await page.keyboard.type('Hello world'); await page.keyboard.press('Escape')
  await expect(layers(page)).toHaveCount(3); await expect(layer(page, 'Hello world')).toBeVisible()
  await saved(page)
  await page.reload()
  await expect(layers(page)).toHaveCount(3)
  await layer(page, 'Rectangle').click(); await setField(page, 'X position', '1000/4'); await setField(page, 'Rotation', '30')
  await saved(page)
  await page.goto('/files'); await expect(page.getByRole('button', { name: 'Open Untitled' })).toBeVisible()
  await page.getByRole('button', { name: 'Open Untitled' }).click()
  await layer(page, 'Rectangle').click(); await expect(field(page, 'X position')).toHaveValue('250'); await expect(field(page, 'Rotation')).toHaveValue('30°')
  expect((await stored(file)).find((n) => n.type === 'text')!.text).toBe('Hello world')
})

test('every shape tool draws, and pen and pencil make vectors', async ({ page }) => {
  await newFile(page)
  await draw(page, 'f', [100, 100], [300, 300]); await draw(page, 'l', [350, 100], [450, 200]); await draw(page, 'Shift+L', [500, 100], [600, 200])
  for (const [i, name] of ['Polygon', 'Star'].entries()) { await page.getByRole('button', { name: 'More shapes' }).click(); await page.getByRole('menuitem', { name }).click(); await drag(page, [350 + i * 150, 300], [450 + i * 150, 400]) }
  await draw(page, 'Shift+P', [100, 450], [250, 520])
  await page.keyboard.press('p'); await click(page, [400, 500]); await click(page, [500, 500]); await click(page, [450, 580]); await click(page, [400, 500])
  for (const n of ['Frame', 'Line', 'Arrow', 'Triangle', 'Star', 'Pencil', 'Vector']) await expect(layer(page, n)).toHaveCount(1)
  await layer(page, 'Triangle').click(); await setField(page, 'Sides', '6'); await expect(layer(page, 'Polygon')).toHaveCount(1)
  // edit the vector: add a point on a segment, then drag it
  await layer(page, 'Vector').click(); await expect(field(page, 'Height')).toHaveValue('80')
  await page.getByTestId('canvas').focus(); await page.keyboard.press('Enter'); await expect(page.getByText('Drag points to move them')).toBeVisible()
  await click(page, [450, 500]); await drag(page, [450, 500], [450, 460]); await page.getByRole('button', { name: 'Done' }).click()
  await expect(field(page, 'Height')).toHaveValue('120')
})

test('move, resize, nudge, group, align, reorder, undo and redo', async ({ page }) => {
  await newFile(page)
  await draw(page, 'r', [200, 200], [300, 300]); const x = Number(await field(page, 'X position').inputValue())
  await drag(page, [250, 250], [330, 250]); await expect(field(page, 'X position')).toHaveValue(String(x + 80))
  await drag(page, [380, 300], [430, 350]); await expect(field(page, 'Width')).toHaveValue('150')
  await page.keyboard.press('Shift+ArrowRight'); await expect(field(page, 'X position')).toHaveValue(String(x + 90))
  await page.keyboard.press('ControlOrMeta+z'); await page.keyboard.press('ControlOrMeta+z'); await expect(field(page, 'Width')).toHaveValue('100')
  await page.keyboard.press('ControlOrMeta+Shift+z'); await expect(field(page, 'Width')).toHaveValue('150')
  await draw(page, 'o', [600, 400], [700, 500])
  await page.keyboard.press('ControlOrMeta+a'); await expect(page.getByRole('heading', { name: '2 layers' })).toBeVisible()
  await page.getByRole('button', { name: 'Align top' }).click(); await page.keyboard.press('ControlOrMeta+g'); await expect(layer(page, 'Group')).toHaveCount(1); await expect(field(page, 'Height')).toHaveValue('150')
  await page.keyboard.press('ControlOrMeta+d'); await expect(layer(page, 'Group')).toHaveCount(2)
  await page.keyboard.press('Delete'); await expect(layer(page, 'Group')).toHaveCount(1)
  await layer(page, 'Group').click(); await page.keyboard.press('ControlOrMeta+Shift+g'); await expect(layer(page, 'Group')).toHaveCount(0); await expect(layers(page)).toHaveCount(2)
  await expect(layers(page).first()).toContainText('Ellipse'); await layer(page, 'Ellipse').click(); await page.keyboard.press('['); await expect(layers(page).first()).toContainText('Rectangle')
  // typing in a field must not trigger shortcuts
  await field(page, 'Search layers').or(page.getByRole('searchbox', { name: 'Search layers' })).fill('rot'); await expect(page.getByText('No layers match')).toBeVisible()
  expect(await page.getByRole('button', { name: 'Select', exact: true }).getAttribute('aria-pressed')).toBe('true')
})

test('fills, gradients, strokes, effects, radius and opacity reach the document', async ({ page }) => {
  const file = await newFile(page)
  await draw(page, 'r', [200, 200], [400, 400])
  await page.getByRole('button', { name: 'Edit fill' }).click(); await field(page, 'Colour code').fill('336699'); await field(page, 'Colour code').press('Enter')
  await page.getByRole('button', { name: 'Linear' }).click(); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Add stroke' }).click(); await setField(page, 'Stroke width', '4')
  await page.getByRole('button', { name: 'Add effect' }).click(); await page.getByRole('menuitem', { name: 'Drop shadow' }).click()
  await page.getByRole('button', { name: 'Add effect' }).click(); await page.getByRole('menuitem', { name: 'Inner shadow' }).click()
  await page.getByRole('button', { name: 'Add effect' }).click(); await page.getByRole('menuitem', { name: 'Layer blur' }).click()
  await setField(page, 'Corner radius', '24'); await setField(page, 'Opacity', '50'); await choose(page, 'Blend mode', 'Multiply')
  await saved(page)
  expect((await stored(file))[0]).toMatchObject({ radius: 24, opacity: 0.5, blend: 'multiply', stroke: { width: 4 }, fills: [{ type: 'linear', stops: [{ color: '#336699' }, {}] }], effects: [{ type: 'drop-shadow' }, { type: 'inner-shadow' }, { type: 'layer-blur' }] })
})

test('frames adopt layers, clip, and lay them out automatically', async ({ page }) => {
  const file = await newFile(page)
  await draw(page, 'r', [220, 220], [270, 270]); await draw(page, 'o', [300, 230], [350, 280])
  await draw(page, 'f', [200, 200], [500, 400])
  await page.getByRole('button', { name: 'Add auto layout' }).click(); await setField(page, 'Gap between items', '20'); await choose(page, 'Frame width', 'Hug width')
  await expect(field(page, 'Width')).toHaveValue('152')
  // drag the first item past the second to swap them
  await drag(page, [240, 240], [345, 240]); await saved(page)
  const nodes = await stored(file), frame = nodes.find((n) => n.type === 'frame')!, kids = nodes.filter((n) => n.parentId === frame.id)
  expect(kids.map((k) => k.name)).toEqual(['Ellipse', 'Rectangle']); expect(kids.map((k) => k.x)).toEqual([16, 86])
  // drag a layer out of the frame
  await drag(page, [240, 240], [700, 500]); await saved(page)
  expect((await stored(file)).find((n) => n.type === 'ellipse')!.parentId).toBeNull()
})

test('components update instances, keep overrides, and switch variants', async ({ page }) => {
  const file = await newFile(page)
  await draw(page, 'f', [150, 150], [270, 200]); await page.keyboard.press('t'); await click(page, [180, 175]); await page.keyboard.type('Buy'); await page.keyboard.press('Escape')
  await layer(page, 'Frame').click(); await page.keyboard.press('ControlOrMeta+Alt+k')
  await page.getByRole('button', { name: 'Place an instance' }).click(); await expect(page.getByRole('region', { name: 'Instance' })).toBeVisible()
  await click(page, [600, 600])
  const inst = layers(page).first(); await inst.getByRole('button', { name: 'Expand' }).click(); await layers(page).nth(1).click()
  await expect(page.getByRole('region', { name: 'Text', exact: true })).toBeVisible(); await page.getByTestId('canvas').focus(); await page.keyboard.press('Enter'); await page.keyboard.type('Sell'); await page.keyboard.press('Escape')
  await layers(page).nth(2).click(); await page.getByRole('button', { name: 'Edit fill' }).click(); await field(page, 'Colour code').fill('AA3344'); await field(page, 'Colour code').press('Enter'); await page.keyboard.press('Escape')
  await saved(page)
  const nodes = await stored(file), i = nodes.find((n) => n.type === 'instance')!
  expect(Object.values(i.overrides)).toEqual([expect.objectContaining({ text: 'Sell' })])
  await expect.poll(async () => JSON.stringify((await sql(`select component_data from components where file_id='${file}'`))[0])).toContain('#aa3344')
  await page.getByRole('button', { name: 'Add variant' }).click(); await setField(page, 'Variant value', 'Hover'); await setField(page, 'Width', '180')
  await layers(page).filter({ hasText: 'Frame' }).first().click()
  await layers(page).nth(1).click(); if (!(await page.getByRole('combobox', { name: 'Variant' }).isVisible())) await layers(page).nth(2).click()
  await choose(page, 'Variant', 'Hover'); await expect(field(page, 'Width')).toHaveValue('180')
  await page.getByRole('button', { name: 'Detach' }).click(); await saved(page)
  expect((await stored(file)).filter((n) => n.type === 'instance')).toHaveLength(0); expect((await stored(file)).some((n) => n.text === 'Sell')).toBe(true)
})

test('shared styles and number tokens stay linked', async ({ page }) => {
  const file = await newFile(page)
  await draw(page, 'r', [200, 200], [300, 300])
  await page.getByRole('region', { name: 'Fill' }).getByRole('button', { name: 'Shared styles' }).click(); await page.getByRole('menuitem', { name: 'Save as shared style' }).click(); await field(page, 'Name').fill('Brand'); await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Unlink style' })).toBeVisible(); await click(page, [700, 600]); await page.getByRole('button', { name: 'Manage' }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click(); await field(page, 'Colour code').fill('123456'); await field(page, 'Colour code').press('Enter')
  await expect.poll(async () => JSON.stringify(await sql(`select value from design_styles where file_id='${file}'`))).toContain('#123456')
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /design tokens/ }).click()])
  expect(readFileSync(await d.path(), 'utf8')).toContain('#123456ff')
})

test('images upload, fill shapes, crop and mask; fakes are refused', async ({ page }) => {
  const file = await newFile(page)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Insert image' }).click()])
  await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG })
  await expect(layer(page, 'photo')).toBeVisible(); await setField(page, 'Width', '200'); await expect(field(page, 'Height')).toHaveValue('200')
  await page.getByRole('button', { name: 'Crop image' }).click(); const box = page.getByRole('group', { name: 'Crop area' }); await expect(box).toBeVisible(); await page.getByRole('button', { name: 'Apply crop' }).click()
  await saved(page)
  expect((await stored(file))[0].fills[0]).toMatchObject({ type: 'image', fit: 'crop' })
  expect(await sql(`select file_type from assets where file_id='${file}'`)).toEqual([{ file_type: 'image/png' }])
  await draw(page, 'o', [600, 350], [750, 500]); await page.keyboard.press('['); await page.keyboard.press('ControlOrMeta+a'); await page.getByTestId('canvas').click({ button: 'right', position: { x: 680, y: 430 } }); await page.getByRole('menuitem', { name: 'Use as mask' }).click()
  await saved(page); expect((await stored(file)).filter((n) => n.isMask).map((n) => n.type)).toEqual(['ellipse'])
  const [again] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Insert image' }).click()])
  await again.setFiles({ name: 'evil.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"><script>alert(1)</script></svg>') })
  await expect(page.getByRole('alert')).toContainText('not a supported image')
})

test('exports PNG, JPG, SVG and PDF, several at once, and round-trips the native document', async ({ page }) => {
  await newFile(page)
  await draw(page, 'r', [200, 200], [300, 250]); await page.keyboard.press('t'); await click(page, [400, 400]); await page.keyboard.type('A & B <c>'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  const run = async (format: string, scale = '1x') => { await layer(page, 'Rectangle').click(); await page.getByRole('button', { name: 'Choose format' }).click(); await choose(page, 'Format', format); await choose(page, 'Scale', scale); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export', exact: true }).last().click()]); return { name: d.suggestedFilename(), data: readFileSync(await d.path()) } }
  const png = await run('PNG', '3x'); expect(png.name).toBe('Rectangle-3x.png'); expect([png.data.readUInt32BE(16), png.data.readUInt32BE(20)]).toEqual([300, 150])
  expect((await run('JPG')).data.subarray(0, 3).toString('hex')).toBe('ffd8ff'); expect((await run('PDF')).data.subarray(0, 5).toString()).toBe('%PDF-')
  expect((await run('SVG')).data.toString()).toContain('<path d="M0 0H100V50H0Z" fill="#d4d4d8"')
  await click(page, [700, 600]); await page.getByRole('button', { name: 'Export page' }).click(); await choose(page, 'Format', 'SVG'); await page.getByRole('button', { name: 'Add another size or format' }).click()
  const [z] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export', exact: true }).last().click()]); expect(z.suggestedFilename()).toBe('Untitled.zip')
  const zipped = readFileSync(await z.path()).toString('latin1'); expect(zipped).toContain('A &#38; B &#60;c&#62;'); expect(zipped.startsWith('PK')).toBe(true)
  await page.getByRole('button', { name: 'Main menu' }).click(); await page.getByRole('menuitem', { name: 'File', exact: true }).hover(); const [doc] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /Export document/ }).click()])
  const path = await doc.path(); await newFile(page)
  await page.getByRole('button', { name: 'Main menu' }).click(); await page.getByRole('menuitem', { name: 'File', exact: true }).hover(); const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: /Import document/ }).click()])
  await fc.setFiles({ name: 'x.json', mimeType: 'application/json', buffer: readFileSync(path) }); await expect(layers(page)).toHaveCount(2)
})

test('versions can be saved, previewed and restored', async ({ page }) => {
  await newFile(page); await draw(page, 'r', [200, 200], [300, 300]); await saved(page)
  const open = async () => { await page.getByRole('button', { name: 'Main menu' }).click(); await page.getByRole('menuitem', { name: 'Version history' }).click() }
  await open(); await page.getByLabel('Version name').fill('First idea'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByRole('button', { name: /First idea/ })).toBeVisible(); await page.keyboard.press('Escape')
  await draw(page, 'o', [400, 200], [500, 300]); await layer(page, 'Rectangle').click(); await page.keyboard.press('Delete'); await saved(page)
  await open(); await page.getByRole('button', { name: /First idea/ }).click(); await expect(page.getByRole('img', { name: /Design preview/ })).toBeVisible(); await page.getByRole('button', { name: 'Restore this version' }).click(); await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(layer(page, 'Rectangle')).toHaveCount(1); await expect(layer(page, 'Ellipse')).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+z'); await expect(layer(page, 'Ellipse')).toHaveCount(1)
})

test('prototypes link frames, play transitions and go back', async ({ page }) => {
  await page.goto('/files/templates'); await page.getByRole('button', { name: /Mobile app/ }).click(); await expect(layer(page, 'Home')).toBeVisible()
  await page.getByRole('button', { name: 'Present' }).click(); const p = page.getByRole('dialog'); await expect(p).toContainText('Home')
  const cv = p.locator('canvas').last(), b = (await cv.boundingBox())!; await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.33); await expect(p).toContainText('Details')
  await page.waitForTimeout(500); await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.917); await expect(p).toContainText('Booked'); await page.keyboard.press('Escape'); await expect(p).toHaveCount(0)
  await page.getByRole('tab', { name: 'Prototype' }).click(); await layer(page, 'Booked').click(); await page.getByRole('button', { name: 'Add interaction' }).click(); await choose(page, 'Trigger', 'After delay'); await setField(page, 'Delay in milliseconds', '300'); await choose(page, 'Target frame', 'Home')
  await page.getByRole('button', { name: /Preview from/ }).click(); await expect(page.getByRole('dialog')).toContainText('Booked'); await expect(page.getByRole('dialog')).toContainText('Home', { timeout: 4000 })
})

test('pages can be added, renamed, switched and deleted', async ({ page }) => {
  await newFile(page); await draw(page, 'r', [200, 200], [300, 300]); await page.getByRole('button', { name: 'Add page' }).click()
  await expect(page.getByRole('button', { name: 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page'); await expect(layers(page)).toHaveCount(0); await draw(page, 'o', [200, 200], [300, 300])
  await page.getByRole('button', { name: 'Page 1', exact: true }).click(); await expect(layer(page, 'Rectangle')).toBeVisible(); await expect(layer(page, 'Ellipse')).toHaveCount(0)
  await page.getByRole('button', { name: 'Page 2', exact: true }).dblclick(); await field(page, 'Name').fill('Ideas'); await page.getByRole('button', { name: 'Rename' }).click(); await expect(page.getByRole('button', { name: 'Ideas', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Ideas options' }).click(); await page.getByRole('menuitem', { name: 'Delete' }).click(); await page.getByRole('button', { name: 'Delete page' }).click(); await expect(page.getByRole('button', { name: 'Ideas', exact: true })).toHaveCount(0); await expect(layer(page, 'Rectangle')).toBeVisible()
})
