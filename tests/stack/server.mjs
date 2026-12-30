// A small local stand-in for Supabase, for browser tests on machines without
// Docker. Data lives in real PostgreSQL and every request runs under the app's
// real Row Level Security policies; only the HTTP and WebSocket layers are
// simplified. Never use this outside tests.
import { createHmac, randomUUID, scryptSync } from 'node:crypto'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { WebSocketServer } from 'ws'
import { asUser, startDatabase } from './db.mjs'

const PORT = Number(process.env.STACK_PORT ?? 54321), SECRET = 'local-test-secret', BASE = `http://localhost:${PORT}`
const { pool, stop } = await startDatabase(Number(process.env.STACK_PG_PORT ?? 55433))
const b64 = (v) => Buffer.from(v).toString('base64url')
const sign = (claims) => { const body = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(claims))}`; return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}` }
const verify = (t) => { const [h, p, s] = (t ?? '').split('.'); if (!s || createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null; const c = JSON.parse(Buffer.from(p, 'base64url')); return c.exp > Date.now() / 1000 ? c : null }
export const SERVICE = sign({ role: 'service_role', exp: 4e9 })
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error('bad identifier'), { status: 400 }); return `"${s}"` }
const files = new Map(), refresh = new Map(), faults = { saves: false }

const claimsOf = (req) => { const t = (req.headers.authorization ?? '').replace(/^Bearer /, ''); if (!t || t.startsWith('sb_') || t === 'anon') return null; const c = verify(t); if (!c) throw Object.assign(new Error('JWT expired'), { status: 401 }); return c }

// ---------------------------------------------------------------- auth
const hash = (p) => scryptSync(p, 'salt', 32).toString('hex')
const publicUser = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: u.email_confirmed_at, user_metadata: u.raw_user_meta_data, app_metadata: {}, identities: [], created_at: u.created_at })
const sessionFor = (u) => { const r = randomUUID(); refresh.set(r, u.id); const exp = Math.floor(Date.now() / 1000) + 3600; return { access_token: sign({ sub: u.id, role: 'authenticated', email: u.email, exp }), token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: r, user: publicUser(u) } }
const user = async (col, v) => (await pool.query(`select * from auth.users where ${col}=$1`, [v])).rows[0]
async function auth(req, path, q, body) {
  const fail = (status, code, msg) => [status, { code: status, error_code: code, msg }]
  if (path === '/settings') return [200, { external: { google: false, email: true } }]
  if (path === '/signup') {
    if (await user('email', body.email)) return fail(422, 'user_already_exists', 'User already registered')
    const pending = body.email.startsWith('pending')
    const u = (await pool.query('insert into auth.users(email, encrypted_password, raw_user_meta_data, email_confirmed_at) values ($1,$2,$3,$4) returning *', [body.email, hash(body.password), body.data ?? {}, pending ? null : new Date()])).rows[0]
    return [200, pending ? publicUser(u) : sessionFor(u)]
  }
  if (path === '/token') {
    if (q.get('grant_type') === 'refresh_token') { const id = refresh.get(body.refresh_token); return id ? [200, sessionFor(await user('id', id))] : fail(400, 'refresh_token_not_found', 'Invalid Refresh Token') }
    const u = await user('email', body.email)
    if (!u || u.encrypted_password !== hash(body.password)) return fail(400, 'invalid_credentials', 'Invalid login credentials')
    return u.email_confirmed_at ? [200, sessionFor(u)] : fail(400, 'email_not_confirmed', 'Email not confirmed')
  }
  if (path === '/recover' || path === '/resend' || path === '/logout') return [200, {}]
  const c = claimsOf(req)
  if (!c?.sub) return fail(401, 'no_authorization', 'Sign in')
  if (path === '/user' && req.method === 'PUT' && body.password) await pool.query('update auth.users set encrypted_password=$2 where id=$1', [c.sub, hash(body.password)])
  return [200, publicUser(await user('id', c.sub))]
}

// ---------------------------------------------------------------- REST
const OPS = { eq: '=', neq: '<>', gt: '>', lt: '<', gte: '>=', lte: '<=' }
async function rest(req, path, q, body) {
  const claims = claimsOf(req), who = claims ? { sub: claims.sub, role: claims.role } : null
  const single = (req.headers.accept ?? '').includes('vnd.pgrst.object')
  if (path.startsWith('/rpc/')) {
    const fn = ident(path.slice(5)), args = Object.keys(body ?? {})
    const meta = (await pool.query(`select proargnames, proretset, (select array_agg(t::regtype::text order by o) from unnest(proargtypes) with ordinality x(t,o)) types from pg_proc where proname=$1 and pronamespace='public'::regnamespace`, [path.slice(5)])).rows[0]
    if (!meta) return [404, { code: 'PGRST202', message: `Could not find the function ${fn}` }]
    const typeOf = (a) => { const i = (meta.proargnames ?? []).indexOf(a); if (i < 0) throw Object.assign(new Error(`Unknown argument ${a}`), { status: 404 }); return meta.types[i] }
    const vals = args.map((a) => (body[a] !== null && typeOf(a) === 'jsonb' ? JSON.stringify(body[a]) : body[a]))
    const call = `public.${fn}(${args.map((a, i) => `${ident(a)} => $${i + 1}::${typeOf(a)}`).join(',')})`
    const r = await asUser(pool, who, (c) => c.query(meta.proretset ? `select coalesce(json_agg(t),'[]') r from ${call} t` : `select to_json(${call}) r`, vals))
    return [200, r.rows[0].r]
  }
  const table = ident(path.slice(1)), where = [], vals = []
  const lit = (v) => { vals.push(v); return `$${vals.length}` }
  for (const [k, v] of q) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue
    let [, not, op, arg] = /^(not\.)?(\w+)\.(.*)$/s.exec(v)
    let sql
    if (op === 'is') sql = `${ident(k)} is ${arg === 'null' ? 'null' : arg === 'true' ? 'true' : 'false'}`
    else if (op === 'in') sql = `${ident(k)}::text = any(${lit(arg.slice(1, -1).split(',').map((s) => s.replace(/^"|"$/g, '')))})`
    else sql = `${ident(k)}::text ${OPS[op]} ${lit(arg)}`
    where.push(not ? `not (${sql})` : sql)
  }
  const cols = (q.get('select') ?? '*').split(',').map((s) => (s.trim() === '*' ? '*' : ident(s.trim()))).join(',')
  const cond = where.length ? ` where ${where.join(' and ')}` : ''
  const prefer = req.headers.prefer ?? '', back = prefer.includes('return=representation')
  const wrap = (sql) => (back || req.method === 'GET' ? `with t as (${sql}) select coalesce(json_agg(t),'[]') r from t` : sql)
  let sql
  if (req.method === 'GET') {
    const order = (q.get('order') ?? '').split(',').filter(Boolean).map((o) => { const [c, d] = o.split('.'); return `${ident(c)} ${d === 'desc' ? 'desc' : 'asc'}` }).join(',')
    sql = `select ${cols} from public.${table}${cond}${order ? ` order by ${order}` : ''}${q.get('limit') ? ` limit ${Number(q.get('limit'))}` : ''}`
  } else if (req.method === 'DELETE') sql = `delete from public.${table}${cond}${back ? ` returning ${cols}` : ''}`
  else {
    const rows = Array.isArray(body) ? body : [body], keys = [...new Set(rows.flatMap(Object.keys))], names = keys.map(ident).join(',')
    if (req.method === 'PATCH') sql = `update public.${table} set ${keys.map((k) => `${ident(k)}=(select ${ident(k)} from json_populate_record(null::public.${table}, ${lit(JSON.stringify(body))}::json))`).join(',')}${cond}`
    else {
      sql = `insert into public.${table}(${names}) select ${names} from json_populate_recordset(null::public.${table}, ${lit(JSON.stringify(rows))}::json)`
      if (prefer.includes('merge-duplicates')) sql += ` on conflict (${q.get('on_conflict').split(',').map(ident).join(',')}) do update set ${keys.map((k) => `${ident(k)}=excluded.${ident(k)}`).join(',')}`
    }
    if (back) sql += ` returning ${cols}`
  }
  const r = await asUser(pool, who, (c) => c.query(wrap(sql), vals))
  if (req.method !== 'GET' && !back) return [204, null]
  const rows = r.rows[0].r
  if (!single) return [200, rows]
  return rows.length === 1 ? [200, rows[0]] : [406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows` }]
}

// ---------------------------------------------------------------- storage
async function storage(req, path, q, raw, res) {
  const send = (f) => { res.writeHead(200, { 'content-type': f.type, 'access-control-allow-origin': '*' }); res.end(f.data); return null }
  const J = (s, b) => [s, b], json = () => JSON.parse(raw.toString() || '{}')
  let m
  if (req.method === 'GET' && (m = /^\/object\/public\/avatars\/(.+)$/.exec(path))) { const f = files.get(`avatars/${m[1]}`); return f ? send(f) : J(404, { message: 'Not found' }) }
  if (req.method === 'GET' && (m = /^\/object\/sign\/([^/]+)\/(.+)$/.exec(path))) { const c = verify(q.get('token')), f = files.get(`${m[1]}/${m[2]}`); return c?.url === `${m[1]}/${m[2]}` && f ? send(f) : J(400, { message: 'Invalid signature' }) }
  const c = claimsOf(req), who = c ? { sub: c.sub, role: c.role } : null
  const visible = (bucket, name) => asUser(pool, who, async (k) => (await k.query('select 1 from storage.objects where bucket_id=$1 and name=$2', [bucket, name])).rowCount > 0)
  if ((m = /^\/object\/sign\/([^/]+)$/.exec(path))) return J(200, await Promise.all(json().paths.map(async (p) => ((await visible(m[1], p)) ? { path: p, error: null, signedURL: `/object/sign/${m[1]}/${p}?token=${sign({ url: `${m[1]}/${p}`, exp: 4e9 })}` } : { path: p, error: 'Either the object does not exist or you do not have access to it', signedURL: null }))))
  if (req.method === 'DELETE') {
    const [, bucket, one] = /^\/object\/([^/]+)(?:\/(.+))?$/.exec(path), names = one ? [one] : json().prefixes
    const gone = await asUser(pool, who, async (k) => (await k.query('delete from storage.objects where bucket_id=$1 and name=any($2) returning name', [bucket, names])).rows)
    gone.forEach((g) => files.delete(`${bucket}/${g.name}`)); return J(200, gone)
  }
  if (req.method === 'GET') { m = /^\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/.exec(path); return (await visible(m[1], m[2])) ? send(files.get(`${m[1]}/${m[2]}`)) : J(400, { statusCode: '404', message: 'Object not found' }) }
  m = /^\/object\/([^/]+)\/(.+)$/.exec(path)
  const form = await new Response(raw, { headers: { 'content-type': req.headers['content-type'] } }).formData(), blob = [...form.values()].find((v) => typeof v !== 'string')
  const b = (await pool.query('select * from storage.buckets where id=$1', [m[1]])).rows[0]
  if (blob.size > Number(b.file_size_limit)) return J(413, { message: 'The object exceeded the maximum allowed size' })
  if (!b.allowed_mime_types.includes(blob.type)) return J(415, { message: `mime type ${blob.type} is not supported` })
  await asUser(pool, who, (k) => k.query(`insert into storage.objects(bucket_id,name,owner_id) values ($1,$2,$3)${req.headers['x-upsert'] === 'true' ? ' on conflict (bucket_id,name) do update set updated_at=now()' : ''}`, [m[1], m[2], c.sub]))
  files.set(`${m[1]}/${m[2]}`, { type: blob.type, data: Buffer.from(await blob.arrayBuffer()) })
  return J(200, { Key: `${m[1]}/${m[2]}`, Id: randomUUID() })
}

// ---------------------------------------------------------------- edge functions (the real source files)
const handlers = {}
for (const name of ['finalize-upload', 'shared-assets']) {
  globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: BASE, SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE })[k] }, serve: (h) => { handlers[name] = h } }
  await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), `../../supabase/functions/${name}/index.ts`)).href)
}

const http = createServer(async (req, res) => {
  const url = new URL(req.url, BASE), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, apikey, content-type, prefer, x-client-info, x-upsert, accept-profile, content-profile, x-supabase-api-version, x-retry-count, cache-control', 'access-control-allow-methods': '*, PATCH, DELETE, PUT', 'access-control-max-age': '600' }
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
  const chunks = []; for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks)
  try {
    const [, svc] = url.pathname.split('/'), path = url.pathname.replace(/^\/\w+\/v1/, '')
    let out
    if (svc === 'health') out = [200, 'ok']
    else if (svc === 'test-fault') { faults.saves = raw.toString() === 'on'; out = [200, 'ok'] }
    else if (faults.saves && path.endsWith('/rpc/save_document')) { req.socket.destroy(); return }
    else if (svc === 'test-sql') out = [200, (await pool.query(raw.toString())).rows]
    else if (svc === 'functions') {
      const r = await handlers[path.slice(1)](new Request(url, { method: req.method, headers: req.headers, body: raw.length ? raw : undefined }))
      res.writeHead(r.status, { ...cors, ...Object.fromEntries(r.headers) }); return res.end(await r.text())
    } else if (svc === 'storage') out = await storage(req, decodeURIComponent(path), url.searchParams, raw, res)
    else { const body = raw.length ? JSON.parse(raw) : undefined; out = svc === 'auth' ? await auth(req, path, url.searchParams, body) : await rest(req, path, url.searchParams, body) }
    if (!out) return
    res.writeHead(out[0], { ...cors, 'content-type': 'application/json' }); res.end(out[0] === 204 ? undefined : JSON.stringify(out[1]))
  } catch (e) {
    const status = e.status ?? (e.code === '42501' ? 403 : e.code === 'P0002' ? 404 : 400)
    if (process.env.STACK_DEBUG) console.error(req.method, url.pathname, status, e.message)
    res.writeHead(status, { ...cors, 'content-type': 'application/json' }); res.end(JSON.stringify({ code: e.code, message: e.message }))
  }
})

// ---------------------------------------------------------------- realtime
const topics = new Map() // topic -> Map(ws -> { joinRef, meta, canPresence })
const wss = new WebSocketServer({ server: http, path: '/realtime/v1/websocket' })
const may = (claims, topic, ext, op) => asUser(pool, claims && { sub: claims.sub }, async (c) => {
  await c.query('savepoint s')
  try {
    if (op === 'write') { await c.query('insert into realtime.messages(topic,extension) values ($1,$2)', [topic, ext]); return true }
    await c.query('reset role'); await c.query('insert into realtime.messages(topic,extension) values ($1,$2)', [topic, ext]); await c.query('set local role authenticated')
    return (await c.query('select 1 from realtime.messages limit 1')).rowCount > 0
  } catch { return false } finally { await c.query('rollback to s') }
}, { 'realtime.topic': topic })
wss.on('connection', (ws) => {
  const say = (join, ref, topic, event, payload) => ws.readyState === 1 && ws.send(JSON.stringify([join, ref, topic, event, payload]))
  const leave = (topic) => { const t = topics.get(topic), me = t?.get(ws); if (!me) return; t.delete(ws); if (me.meta) for (const [o, s] of t) o.say(s.joinRef, null, topic, 'presence_diff', { joins: {}, leaves: { [me.key]: { metas: [me.meta] } } }) }
  ws.say = say
  ws.on('close', () => [...topics.keys()].forEach(leave))
  ws.on('message', async (data, binary) => {
    if (binary) {
      const [, j, r, t, e, m, enc] = data; let o = 7; const take = (n) => data.subarray(o, (o += n)).toString()
      const join = take(j), ref = take(r), topic = take(t), event = take(e); take(m)
      const body = data.subarray(o), short = topic.replace(/^realtime:/, ''), members = topics.get(topic), me = members?.get(ws)
      if (!me || !me.write) return
      const T = Buffer.from(topic), E = Buffer.from(event), out = Buffer.concat([Buffer.from([4, T.length, E.length, 0, enc]), T, E, body]); void join; void ref; void short
      for (const o2 of members.keys()) if (o2 !== ws && o2.readyState === 1) o2.send(out, { binary: true })
      return
    }
    const [join, ref, topic, event, payload] = JSON.parse(data), ok = (response = {}) => say(join, ref, topic, 'phx_reply', { status: 'ok', response })
    if (event === 'heartbeat') return ok()
    if (event === 'phx_join') {
      const claims = verify(payload.access_token), name = topic.replace(/^realtime:/, ''), priv = payload.config?.private
      if (!priv || !claims || !(await may(claims, name, 'broadcast', 'read'))) return say(join, ref, topic, 'phx_reply', { status: 'error', response: { reason: 'Unauthorized: You do not have permissions to read from this Channel topic' } })
      const me = { joinRef: join, key: payload.config.presence?.key || randomUUID(), write: await may(claims, name, 'broadcast', 'write'), present: await may(claims, name, 'presence', 'write') }
      if (!topics.has(topic)) topics.set(topic, new Map())
      const members = topics.get(topic); members.set(ws, me); ok({ postgres_changes: [] })
      return say(join, null, topic, 'presence_state', Object.fromEntries([...members.values()].filter((m) => m.meta).map((m) => [m.key, { metas: [m.meta] }])))
    }
    if (event === 'phx_leave') { leave(topic); return ok() }
    if (event === 'presence' && payload.event === 'track') {
      const members = topics.get(topic), me = members?.get(ws); if (!me?.present) return
      const old = me.meta; me.meta = { ...payload.payload, phx_ref: randomUUID() }
      for (const [o, s] of members) o.say(s.joinRef, null, topic, 'presence_diff', { joins: { [me.key]: { metas: [me.meta] } }, leaves: old ? { [me.key]: { metas: [old] } } : {} })
      return ok()
    }
    if (event === 'access_token') return
    ok()
  })
})
http.listen(PORT, () => console.log(`Test backend on ${BASE}`))
const end = async () => { http.close(); wss.close(); await stop(); process.exit(0) }
process.on('SIGTERM', end); process.on('SIGINT', end)
