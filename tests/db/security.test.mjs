// Runs the real migrations and checks who can do what.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startDatabase, asUser } from '../stack/db.mjs'

let db, pool
const U = {}
const as = (who, sql, args = []) => asUser(pool, who ? { sub: U[who] } : null, async (c) => (await c.query(sql, args)).rows)
const one = async (...a) => Object.values((await as(...a))[0] ?? {})[0]
const denied = (p, re = /./) => assert.rejects(p, (e) => re.test(e.message))
const topic = (who, t, ext, op) => asUser(pool, { sub: U[who] }, async (c) => {
  if (op === 'read') {
    await c.query('reset role'); await c.query('insert into realtime.messages(topic, extension) values ($1,$2)', [t, ext]); await c.query('set local role authenticated')
    return (await c.query('select 1 from realtime.messages where extension = $1 limit 1', [ext])).rowCount > 0
  }
  await c.query('insert into realtime.messages(topic, extension) values ($1,$2)', [t, ext]); return true
}, { 'realtime.topic': t })

before(async () => {
  db = await startDatabase(55431); pool = db.pool
  for (const n of ['ann', 'bob', 'cat', 'eve', 'dan']) {
    U[n] = (await pool.query(`insert into auth.users(email, email_confirmed_at, raw_user_meta_data) values ($1, now(), $2) returning id`,
      [`${n}@example.com`, { full_name: n }])).rows[0].id
  }
})
after(() => db.stop())

const state = Buffer.from('state').toString('base64')
const save = (who, page, base = 0, assets = []) => one(who, 'select public.save_document($1,$2,$3,$4,$5)', [page, { version: 1, nodes: [] }, state, assets, base])
const pageOf = async (f) => (await pool.query('select id from public.design_pages where file_id=$1', [f])).rows[0].id

test('signing up creates a profile, a personal workspace and drafts', async () => {
  assert.equal(await one('ann', 'select full_name from public.profiles where id=$1', [U.ann]), 'ann')
  assert.equal(await one('ann', 'select count(*)::int from public.workspaces'), 1)
  assert.equal(await one('ann', 'select count(*)::int from public.projects where is_drafts'), 1)
})

test('a private file is invisible to others at every table', async () => {
  const f = await one('ann', `select public.create_file('Secret')`); const p = await pageOf(f)
  assert.equal((await save('ann', p)).ok, true)
  await as('ann', `insert into public.comments(file_id,page_id,user_id,content) values ($1,$2,$3,'hi')`, [f, p, U.ann])
  await as('ann', `insert into public.components(file_id,key,name) values ($1,'k','Button')`, [f])
  await as('ann', `insert into public.design_styles(file_id,key,kind,name,value) values ($1,'s','color','Ink','{}')`, [f])
  await one('ann', 'select public.create_version($1)', [f])
  for (const [t, col] of [['design_files', 'id'], ['design_pages', 'file_id'], ['comments', 'file_id'], ['components', 'file_id'], ['design_styles', 'file_id'], ['file_versions', 'file_id']]) {
    assert.equal((await as('ann', `select 1 from public.${t} where ${col}=$1`, [f])).length, 1, t)
    assert.equal((await as('eve', `select 1 from public.${t} where ${col}=$1`, [f])).length, 0, t)
    await denied(as(null, `select 1 from public.${t}`), /permission denied/)
  }
  assert.equal((await as('eve', 'select 1 from public.design_documents')).length, 0)
  await denied(save('eve', p, 1), /only view/)
  await denied(one('eve', 'select public.open_file($1)', [f]), /not found/)
  await denied(one('eve', 'select public.duplicate_file($1)', [f]), /not found/)
  await denied(one('eve', 'select public.create_share_link($1,$2)', [f, 'viewer']), /owner/)
  await denied(as('eve', `insert into public.comments(file_id,page_id,user_id,content) values ($1,$2,$3,'x')`, [f, p, U.eve]), /row-level/)
  await denied(as('eve', `insert into public.favourites(user_id,file_id) values ($1,$2)`, [U.eve, f]), /row-level/)
  assert.equal((await as('eve', 'select * from public.file_people($1)', [f])).length, 0)
  for (const t of [`file:${f}`, `doc:${p}`]) {
    assert.equal(await topic('ann', t, 'broadcast', 'read'), true); assert.equal(await topic('eve', t, 'broadcast', 'read'), false)
    await denied(topic('eve', t, 'broadcast', 'write'), /row-level/)
  }
})

test('viewers read and comment but cannot change designs', async () => {
  const f = await one('ann', `select public.create_file('Shared')`); const p = await pageOf(f)
  await as('ann', 'select public.invite_to_file($1,$2,$3)', [f, 'Bob@Example.com ', 'viewer'])
  assert.equal((await one('bob', 'select public.open_file($1)', [f])).role, 'viewer')
  await denied(save('bob', p), /only view/)
  assert.equal((await as('bob', `update public.design_documents set canvas_data='{}' where page_id=$1 returning 1`, [p])).length, 0)
  assert.equal((await as('bob', `update public.design_files set name='x' where id=$1 returning 1`, [f])).length, 0)
  assert.equal((await as('bob', 'delete from public.design_pages where id=$1 returning 1', [p])).length, 0)
  await denied(as('bob', `insert into public.components(file_id,key,name) values ($1,'z','z')`, [f]), /row-level/)
  await denied(one('bob', 'select public.create_version($1)', [f]), /only view/)
  await as('bob', `insert into public.comments(file_id,page_id,user_id,content) values ($1,$2,$3,'nice')`, [f, p, U.bob])
  assert.equal(await topic('bob', `doc:${p}`, 'broadcast', 'read'), true)
  await denied(topic('bob', `doc:${p}`, 'broadcast', 'write'), /row-level/)
  assert.equal(await topic('bob', `file:${f}`, 'presence', 'write'), true)
  assert.equal((await as('bob', `update public.file_permissions set role='editor' where file_id=$1 returning 1`, [f])).length, 0)
  assert.equal((await as('bob', 'select email from public.file_people($1)', [f])).every((r) => r.email === null), true)
})

test('editors edit but cannot manage access', async () => {
  const f = await one('ann', `select public.create_file('Team')`); const p = await pageOf(f)
  await as('ann', 'select public.invite_to_file($1,$2,$3)', [f, 'bob@example.com', 'editor'])
  assert.equal((await save('bob', p)).revision, 1)
  const stale = await save('ann', p, 0)
  assert.equal(stale.ok, false); assert.equal(stale.state.trim(), state)
  assert.equal(await topic('bob', `doc:${p}`, 'broadcast', 'write'), true)
  await as('bob', `update public.design_files set name='Renamed' where id=$1`, [f])
  for (const set of [`access='workspace'`, 'deleted_at=now()', 'archived_at=now()', 'is_template=true'])
    await denied(as('bob', `update public.design_files set ${set} where id=$1`, [f]), /owner/)
  await denied(as('bob', 'update public.design_files set owner_id=$2 where id=$1', [f, U.bob]), /permission denied/)
  await denied(one('bob', 'select public.invite_to_file($1,$2,$3)', [f, 'eve@example.com', 'editor']), /owner/)
  await denied(as('bob', `insert into public.file_permissions(file_id,user_id,role) values ($1,$2,'editor')`, [f, U.eve]), /permission denied/)
  await as('ann', 'delete from public.file_permissions where file_id=$1', [f])
  await denied(save('bob', p, 1), /only view/)
})

test('share links: hashed, revocable, expiring, role-limited', async () => {
  const f = await one('ann', `select public.create_file('Linked')`)
  const view = await one('ann', 'select public.create_share_link($1,$2)', [f, 'viewer'])
  const edit = await one('ann', 'select public.create_share_link($1,$2)', [f, 'editor'])
  const { rows } = await pool.query('select token_hash from public.share_links where file_id=$1', [f])
  assert.ok(rows.every((r) => r.token_hash.length === 64 && r.token_hash !== view))
  await denied(as('ann', 'select token_hash from public.share_links'), /permission denied/)
  assert.equal((await one(null, 'select public.get_shared_file($1)', [view])).name, 'Linked')
  assert.deepEqual(await one(null, 'select public.get_shared_file($1)', [edit]), { needs_login: true })
  await denied(one(null, 'select public.redeem_share_link($1)', [edit]), /permission denied/)
  await denied(one('eve', 'select public.redeem_share_link($1)', ['nope']), /no longer valid/)
  await one('cat', 'select public.redeem_share_link($1)', [view])
  assert.equal((await one('cat', 'select public.open_file($1)', [f])).role, 'viewer')
  await one('cat', 'select public.redeem_share_link($1)', [edit])
  assert.equal((await one('cat', 'select public.open_file($1)', [f])).role, 'editor')
  await one('cat', 'select public.redeem_share_link($1)', [view])
  assert.equal((await one('cat', 'select public.open_file($1)', [f])).role, 'editor')
  await as('ann', 'update public.share_links set revoked_at=now() where file_id=$1', [f])
  await denied(one('eve', 'select public.redeem_share_link($1)', [view]), /no longer valid/)
  await denied(one(null, 'select public.get_shared_file($1)', [view]), /no longer valid/)
  const old = await one('ann', 'select public.create_share_link($1,$2)', [f, 'viewer'])
  await pool.query(`update public.share_links set expires_at=now()-interval '1 minute' where revoked_at is null`)
  await denied(one(null, 'select public.get_shared_file($1)', [old]), /no longer valid/)
  await denied(as('eve', 'select * from public.shared_asset_paths($1)', [view]), /permission denied/)
})

test('workspace roles apply to files, and restricted files stay private', async () => {
  const w = await one('ann', `insert into public.workspaces(name,owner_id) values ('Studio',$1) returning id`, [U.ann])
  await as('ann', 'select public.invite_to_workspace($1,$2,$3)', [w, 'bob@example.com', 'editor'])
  await as('ann', 'select public.invite_to_workspace($1,$2,$3)', [w, 'cat@example.com', 'viewer'])
  await as('ann', 'select public.invite_to_workspace($1,$2,$3)', [w, 'dan@example.com', 'admin'])
  const pr = await one('bob', `insert into public.projects(workspace_id,owner_id,name) values ($1,$2,'Site') returning id`, [w, U.bob])
  await denied(as('cat', `insert into public.projects(workspace_id,owner_id,name) values ($1,$2,'No')`, [w, U.cat]), /row-level/)
  await denied(one('eve', `select public.create_file('x',$1)`, [pr]), /cannot create/)
  const f = await one('bob', `select public.create_file('Home',$1)`, [pr]); const p = await pageOf(f)
  assert.equal((await one('cat', 'select public.open_file($1)', [f])).role, 'viewer')
  assert.equal((await one('dan', 'select public.open_file($1)', [f])).role, 'owner')
  await denied(save('cat', p), /only view/)
  await as('bob', `update public.design_files set access='restricted' where id=$1`, [f])
  await denied(one('cat', 'select public.open_file($1)', [f]), /not found/)
  await denied(one('ann', 'select public.open_file($1)', [f]), /not found/)
  await as('bob', `update public.design_files set access='workspace' where id=$1`, [f])
  // role escalation
  assert.equal((await as('cat', `update public.workspace_members set role='editor' where user_id=$1 and workspace_id=$2 returning 1`, [U.cat, w])).length, 0)
  await denied(as('dan', `update public.workspace_members set role='admin' where user_id=$1 and workspace_id=$2`, [U.bob, w]), /owner can manage/)
  await denied(as('dan', `delete from public.workspace_members where user_id=$1 and workspace_id=$2`, [U.ann, w]), /cannot be changed/)
  await denied(one('dan', 'select public.invite_to_workspace($1,$2,$3)', [w, 'eve@example.com', 'admin']), /cannot give/)
  await as('dan', `update public.workspace_members set role='editor' where user_id=$1 and workspace_id=$2`, [U.cat, w])
  // project trash cascades and restores
  await as('dan', 'update public.projects set deleted_at=now() where id=$1', [pr])
  await denied(save('cat', p), /only view/)
  await as('dan', 'update public.projects set deleted_at=null where id=$1', [pr])
  assert.equal((await save('cat', p)).ok, true)
  // leaving and deleting
  await as('cat', 'delete from public.workspace_members where user_id=$1 and workspace_id=$2', [U.cat, w])
  await denied(one('cat', 'select public.open_file($1)', [f]), /not found/)
  assert.equal((await as('dan', 'delete from public.workspaces where id=$1 returning 1', [w])).length, 0)
  assert.equal((await as('ann', 'delete from public.workspaces where id=$1 returning 1', [w])).length, 1)
  assert.equal((await pool.query('select 1 from public.design_files where id=$1', [f])).rowCount, 0)
})

test('nobody can move a file into someone else\'s space', async () => {
  const f = await one('ann', `select public.create_file('Mine')`)
  const evesDrafts = await one('eve', 'select id from public.projects where is_drafts')
  await denied(as('ann', 'update public.design_files set project_id=$2 where id=$1', [f, evesDrafts]), /cannot move/)
})

test('invitations wait for a confirmed account', async () => {
  const f = await one('ann', `select public.create_file('Invite')`)
  await as('ann', 'select public.invite_to_file($1,$2,$3)', [f, 'new@example.com', 'editor'])
  assert.equal((await as('eve', 'select 1 from public.invitations')).length, 0)
  U.fay = (await pool.query(`insert into auth.users(email) values ('new@example.com') returning id`)).rows[0].id
  assert.equal(await one('fay', 'select public.claim_invitations()'), 0)
  await denied(one('fay', 'select public.open_file($1)', [f]), /not found/)
  await pool.query('update auth.users set email_confirmed_at=now() where id=$1', [U.fay])
  assert.equal(await one('fay', 'select public.claim_invitations()'), 1)
  assert.equal((await one('fay', 'select public.open_file($1)', [f])).role, 'editor')
})

test('assets follow file access and cannot be claimed by guessing an id', async () => {
  const f = await one('ann', `select public.create_file('Pics')`); const p = await pageOf(f)
  const ws = await one('ann', 'select id from public.workspaces where is_personal')
  const path = `${f}/a.png`
  const asset = (await pool.query(`insert into public.assets(workspace_id,file_id,uploaded_by,file_name,storage_path,file_type,file_size)
    values ($1,$2,$3,'a.png',$4,'image/png',3) returning id`, [ws, f, U.ann, path])).rows[0].id
  await pool.query(`insert into storage.objects(bucket_id,name,owner_id) values ('assets',$1,$2)`, [path, U.ann])
  const seen = (w) => as(w, `select 1 from storage.objects where bucket_id='assets' and name=$1`, [path]).then((r) => r.length)
  assert.equal(await seen('ann'), 1); assert.equal(await seen('eve'), 0)
  await denied(as('eve', `insert into storage.objects(bucket_id,name,owner_id) values ('assets',$1,$2)`, [`${f}/evil.png`, U.eve]), /row-level/)
  await denied(as('eve', `insert into storage.objects(bucket_id,name,owner_id) values ('assets','junk',$1)`, [U.eve]), /row-level/)
  await denied(as('ann', `insert into public.assets(workspace_id,file_name,storage_path,file_type,file_size) values ($1,'x','y','z',1)`, [ws]), /permission denied/)
  const ef = await one('eve', `select public.create_file('Trap')`); const ep = await pageOf(ef)
  await save('eve', ep, 0, [asset])
  assert.equal(await seen('eve'), 0)
  // a copy given to someone keeps its images
  await save('ann', p, 0, [asset])
  const copy = await one('ann', 'select public.duplicate_file($1)', [f])
  await as('ann', 'select public.invite_to_file($1,$2,$3)', [copy, 'eve@example.com', 'viewer'])
  assert.equal(await seen('eve'), 1)
  const link = await one('ann', 'select public.create_share_link($1,$2)', [f, 'viewer'])
  const paths = await asUser(pool, { role: 'service_role' }, async (c) => (await c.query('select * from public.shared_asset_paths($1)', [link])).rows)
  assert.equal(paths[0].storage_path, path)
})

test('comments: authors edit text, editors resolve, replies stay in their thread', async () => {
  const f = await one('ann', `select public.create_file('Talk')`); const p = await pageOf(f)
  await as('ann', 'select public.invite_to_file($1,$2,$3)', [f, 'bob@example.com', 'viewer'])
  const id = await one('bob', `insert into public.comments(file_id,page_id,user_id,content) values ($1,$2,$3,'q') returning id`, [f, p, U.bob])
  await denied(as('ann', `update public.comments set content='hacked' where id=$1`, [id]), /author/)
  await as('ann', 'update public.comments set resolved=true where id=$1', [id])
  await denied(as('bob', `insert into public.comments(file_id,page_id,user_id,content) values ($1,$2,$3,'as ann')`, [f, p, U.ann]), /row-level/)
  const other = await one('bob', `select public.create_file('Other')`)
  await denied(as('bob', `insert into public.comments(file_id,page_id,user_id,content) values ($1,$2,$3,'x')`, [other, p, U.bob]), /not in this file/)
})

test('profiles and favourites are personal', async () => {
  assert.equal((await as('eve', `update public.profiles set full_name='x' where id=$1 returning 1`, [U.ann])).length, 0)
  const f = await one('ann', `select public.create_file('Fav')`)
  await as('ann', 'insert into public.favourites(user_id,file_id) values ($1,$2)', [U.ann, f])
  assert.equal((await as('eve', 'select 1 from public.favourites')).length, 0)
  const row = (await as('ann', 'select * from public.my_files()')).find((r) => r.id === f)
  assert.equal(row.is_favourite, true); assert.equal(row.role, 'owner')
})

test('public files: read-only for everyone, owner-controlled, listed for the chosen workspace only', async () => {
  const f = await one('ann', `select public.create_file('Open plan')`), other = await one('ann', `select public.create_file('Still private')`), spam = await one('eve', `select public.create_file('Spam')`)
  const p = await pageOf(f); await save('ann', p)
  await denied(one(null, 'select public.get_shared_file($1)', [f]), /no longer valid/)
  const link = await one('ann', 'select public.create_share_link($1,$2)', [f, 'editor']); await one('bob', 'select public.redeem_share_link($1)', [link])
  await denied(as('bob', 'update public.design_files set is_public=true where id=$1', [f]), /Only a file owner/)
  assert.equal((await as('eve', 'update public.design_files set is_public=true where id=$1 returning id', [f])).length, 0)
  await as('ann', 'update public.design_files set is_public=true where id=$1', [f]); await as('eve', 'update public.design_files set is_public=true where id=$1', [spam])
  // nothing is listed until a workspace is chosen, and then only its own files
  assert.deepEqual(await as(null, 'select * from public.public_files()'), [])
  await pool.query('update private.site set home_workspace=(select id from public.workspaces where owner_id=$1 and is_personal)', [U.ann])
  assert.deepEqual((await as(null, 'select name from public.public_files()')).map((r) => r.name), ['Open plan'])
  await denied(as(null, 'select * from private.site'), /permission denied/); await denied(as('eve', 'update private.site set home_workspace=null'), /permission denied/)
  const seen = await one(null, 'select public.get_shared_file($1)', [f])
  assert.deepEqual(Object.keys(seen).sort(), ['components', 'id', 'name', 'pages', 'styles']); assert.equal(seen.pages.length, 1)
  await denied(one(null, 'select public.get_shared_file($1)', [other]), /no longer valid/)
  // looking gives no lasting access and no way to write
  assert.equal(await one('eve', 'select public.redeem_share_link($1)', [f]), null)
  assert.equal(await one('ann', 'select public.redeem_share_link($1)', [f]), f)
  await denied(one('eve', 'select public.open_file($1)', [f]), /not found/); await denied(save('eve', p, 1), /only view/); await denied(save(null, p, 1), /permission denied/)
  for (const t of ['design_files', 'design_pages', 'design_documents', 'comments', 'profiles', 'assets']) await denied(as(null, `select 1 from public.${t}`), /permission denied/)
  await as('ann', 'update public.design_files set is_public=false where id=$1', [f])
  await denied(one(null, 'select public.get_shared_file($1)', [f]), /no longer valid/); assert.deepEqual(await as(null, 'select * from public.public_files()'), [])
  await as('ann', 'update public.design_files set is_public=true, deleted_at=now() where id=$1', [f]); await denied(one(null, 'select public.get_shared_file($1)', [f]), /no longer valid/)
})
