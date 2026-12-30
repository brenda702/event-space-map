// Tiny key-value store for cached file details and unsaved-work markers.
let dbp: Promise<IDBDatabase> | undefined
const NAME = 'gridwell-kv'
function open() {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(NAME, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('kv')
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  }))
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await open()
    return await new Promise((res, rej) => {
      const q = fn(db.transaction('kv', mode).objectStore('kv'))
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error)
    })
  } catch { return undefined } // private browsing can refuse storage; the app still works online
}
export const kv = {
  get: <T>(k: string) => run<T>('readonly', (s) => s.get(k)),
  set: (k: string, v: unknown) => run('readwrite', (s) => s.put(v, k)),
  del: (k: string) => run('readwrite', (s) => s.delete(k)),
}

/** Removes every cached design from this device. Called on sign-out. */
export async function clearLocalData() {
  ;(await dbp?.catch(() => null))?.close(); dbp = undefined
  try {
    const names = (await indexedDB.databases()).map((d) => d.name).filter((n): n is string => !!n?.startsWith('gridwell-'))
    await Promise.all(names.map((n) => new Promise<void>((r) => { const q = indexedDB.deleteDatabase(n); q.onsuccess = q.onerror = q.onblocked = () => r() })))
  } catch { /* databases() is missing in some browsers */ }
  try { await caches.delete('gridwell-assets') } catch { /* no Cache API */ }
}
