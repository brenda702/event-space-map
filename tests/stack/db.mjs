// Starts a throwaway PostgreSQL cluster with the app's migrations applied.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const base = '/usr/lib/postgresql'
const bin = process.env.PG_BIN ?? (existsSync(base) ? join(base, readdirSync(base).sort().at(-1), 'bin') : '')

export async function startDatabase(port = 55432) {
  const dir = mkdtempSync(join(tmpdir(), 'gridwell-pg-'))
  // initdb refuses to run as root, so drop to the postgres account there.
  const asRoot = userInfo().uid === 0
  if (asRoot) execFileSync('chown', ['postgres', dir])
  const run = (cmd, args) => asRoot
    ? execFileSync('runuser', ['-u', 'postgres', '--', join(bin, cmd), ...args], { stdio: 'pipe', cwd: '/' })
    : execFileSync(join(bin, cmd), args, { stdio: 'pipe' })
  run('initdb', ['-D', join(dir, 'data'), '-U', 'postgres', '-A', 'trust', '--no-sync'])
  run('pg_ctl', ['-D', join(dir, 'data'), '-w', '-l', join(dir, 'log'), '-o', `-p ${port} -k ${dir} -c fsync=off -c listen_addresses=127.0.0.1`, 'start'])
  const pool = new pg.Pool({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres', max: 12 })
  const stop = async () => {
    await pool.end().catch(() => {})
    try { run('pg_ctl', ['-D', join(dir, 'data'), '-m', 'immediate', 'stop']) } finally { rmSync(dir, { recursive: true, force: true }) }
  }
  try {
    await pool.query(readFileSync(join(root, 'tests/stack/bootstrap.sql'), 'utf8'))
    const migrations = join(root, 'supabase/migrations')
    for (const f of readdirSync(migrations).sort()) {
      try { await pool.query(readFileSync(join(migrations, f), 'utf8')) } catch (e) { throw new Error(`${f}: ${e.message} (at ${e.position}) ${e.where ?? ''}`) }
    }
  } catch (e) { await stop(); throw e }
  return { pool, stop }
}

/** Runs fn in one transaction as a signed-in user (or anon / service_role), the way PostgREST does. */
export async function asUser(pool, claims, fn, settings = {}) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    const role = claims?.role ?? (claims?.sub ? 'authenticated' : 'anon')
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [claims?.sub ? JSON.stringify({ sub: claims.sub, role }) : ''])
    for (const [k, v] of Object.entries(settings)) await c.query('select set_config($1, $2, true)', [k, v])
    await c.query(`set local role ${role}`)
    const out = await fn(c)
    await c.query('commit')
    return out
  } catch (e) { await c.query('rollback'); throw e } finally { c.release() }
}
