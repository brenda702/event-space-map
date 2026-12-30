/** Bundles files into an uncompressed ZIP (images are already compressed). */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
export async function zip(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const parts: BlobPart[] = [], dir: BlobPart[] = []; let at = 0, dirSize = 0
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), data = new Uint8Array(await f.blob.arrayBuffer()), sum = crc(data)
    const head = (sig: number, extra: number) => { const v = new DataView(new ArrayBuffer(extra)); v.setUint32(0, sig, true); return v }
    const common = (v: DataView, o: number) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 4, 0, true); v.setUint16(o + 6, 0, true); v.setUint16(o + 8, 0x21, true); v.setUint32(o + 10, sum, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, name.length, true) }
    const l = head(0x04034b50, 30); common(l, 4); parts.push(l.buffer as ArrayBuffer, name, data)
    const c = head(0x02014b50, 46); c.setUint16(4, 20, true); common(c, 6); c.setUint32(42, at, true); dir.push(c.buffer as ArrayBuffer, name); dirSize += 46 + name.length
    at += 30 + name.length + data.length
  }
  const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, dirSize, true); e.setUint32(16, at, true)
  return new Blob([...parts, ...dir, e.buffer as ArrayBuffer], { type: 'application/zip' })
}
