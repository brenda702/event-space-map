// Short-lived image URLs for people viewing a file through a public view link.
// The link token is the credential: it is checked in the database, so revoked
// and expired links return nothing.
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void }

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const URL_ = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const headers = { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' })
  try {
    const { token } = await req.json().catch(() => ({}))
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return reply(400, { error: 'Missing link token' })
    const res = await fetch(`${URL_}/rest/v1/rpc/shared_asset_paths`, { method: 'POST', headers, body: JSON.stringify({ p_token: token }) })
    if (!res.ok) return reply(502, { error: 'Could not read the link' })
    const rows: { id: string; storage_path: string }[] = await res.json()
    if (!rows.length) return reply(200, { urls: {} })
    const signed = await fetch(`${URL_}/storage/v1/object/sign/assets`, {
      method: 'POST', headers, body: JSON.stringify({ expiresIn: 3600, paths: rows.map((r) => r.storage_path) }),
    })
    if (!signed.ok) return reply(502, { error: 'Could not sign the images' })
    const list: { path: string; signedURL: string | null }[] = await signed.json()
    const byPath = new Map(list.map((s) => [s.path, s.signedURL]))
    const urls: Record<string, string> = {}
    for (const r of rows) {
      const u = byPath.get(r.storage_path)
      if (u) urls[r.id] = `/storage/v1${u}`
    }
    return reply(200, { urls })
  } catch (e) {
    console.error(e)
    return reply(500, { error: 'Could not load the images' })
  }
})
