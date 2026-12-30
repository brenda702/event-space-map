// Registers an uploaded image after checking what the file really contains.
// The caller uploads to assets/<file id>/<uuid>.<ext> first (guarded by RLS),
// then posts { path, fileName } here with their own access token.
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void }

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const URL_ = Deno.env.get('SUPABASE_URL')!
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const PATH = /^([0-9a-f]{8}-[0-9a-f-]{27})\/[0-9a-f-]{36}\.(png|jpg|webp|gif|svg)$/
const MAX = 20 * 1024 * 1024

export function sniff(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(0, 5) === 'GIF87' || ascii(0, 5) === 'GIF89') return 'image/gif'
  const text = new TextDecoder().decode(b)
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(text)) {
    const unsafe = /<script|<foreignObject|<iframe|\son[a-z]+\s*=|javascript:|<!ENTITY/i.test(text)
    return unsafe ? null : 'image/svg+xml'
  }
  return null
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply(405, { error: 'Use POST' })
  const auth = req.headers.get('authorization') ?? ''
  const asUser = { apikey: ANON, authorization: auth }
  const asService = { apikey: SERVICE, authorization: `Bearer ${SERVICE}` }
  try {
    const { path, fileName } = await req.json().catch(() => ({}))
    const match = typeof path === 'string' ? PATH.exec(path) : null
    if (!match) return reply(400, { error: 'Unexpected upload path' })

    const who = await fetch(`${URL_}/auth/v1/user`, { headers: asUser })
    if (!who.ok) return reply(401, { error: 'Sign in first' })
    const user = await who.json()

    const opened = await fetch(`${URL_}/rest/v1/rpc/open_file`, {
      method: 'POST', headers: { ...asUser, 'content-type': 'application/json' }, body: JSON.stringify({ p_file: match[1] }),
    })
    const file = opened.ok ? await opened.json() : null
    if (!file || !['owner', 'editor'].includes(file.role)) return reply(403, { error: 'You cannot add images to this file' })

    // Read with the caller's own token, so nobody can register someone else's object.
    const object = await fetch(`${URL_}/storage/v1/object/authenticated/assets/${path}`, { headers: asUser })
    if (!object.ok) return reply(404, { error: 'Upload not found' })
    const bytes = new Uint8Array(await object.arrayBuffer())
    const type = bytes.length <= MAX ? sniff(bytes) : null
    if (!type) {
      await fetch(`${URL_}/storage/v1/object/assets/${path}`, { method: 'DELETE', headers: asService })
      return reply(422, { error: 'That file is not a supported image' })
    }
    const saved = await fetch(`${URL_}/rest/v1/assets`, {
      method: 'POST',
      headers: { ...asService, 'content-type': 'application/json', prefer: 'return=representation' },
      body: JSON.stringify({
        workspace_id: file.workspace_id, file_id: file.id, uploaded_by: user.id,
        file_name: String(fileName || 'Image').slice(0, 300), storage_path: path, file_type: type, file_size: bytes.length,
      }),
    })
    if (!saved.ok) return reply(409, { error: 'That image is already registered' })
    const [asset] = await saved.json()
    return reply(200, { id: asset.id, storage_path: path, file_name: asset.file_name })
  } catch (e) {
    console.error(e)
    return reply(500, { error: 'Could not process the upload' })
  }
})
