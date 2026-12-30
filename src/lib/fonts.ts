// Google Fonts, loaded on demand when a layer first uses a family.
export const FONTS = ['Inter', 'Roboto', 'Open Sans', 'Lato', 'Montserrat', 'Poppins', 'Source Sans 3', 'Noto Sans', 'Raleway', 'Nunito', 'Nunito Sans', 'Work Sans', 'DM Sans',
  'Manrope', 'Outfit', 'Plus Jakarta Sans', 'Rubik', 'Karla', 'Mulish', 'Figtree', 'Urbanist', 'Lexend', 'Sora', 'Space Grotesk', 'IBM Plex Sans', 'Public Sans', 'Archivo', 'Barlow', 'Barlow Condensed',
  'Josefin Sans', 'Quicksand', 'Oswald', 'Bebas Neue', 'Anton', 'Playfair Display', 'Merriweather', 'Lora', 'PT Serif', 'Source Serif 4', 'Libre Baskerville', 'Cormorant Garamond',
  'EB Garamond', 'Crimson Pro', 'DM Serif Display', 'Fraunces', 'Bitter', 'Roboto Slab', 'Zilla Slab', 'JetBrains Mono', 'Roboto Mono', 'Fira Code', 'IBM Plex Mono', 'Space Mono',
  'Caveat', 'Pacifico', 'Dancing Script', 'Lobster', 'Noto Sans SC', 'Noto Sans JP', 'Noto Sans KR', 'Noto Sans Tamil']
const SINGLE = new Set(['Bebas Neue', 'Anton', 'DM Serif Display', 'Pacifico', 'Lobster'])
const PAIR = new Set(['Lato', 'PT Serif', 'Libre Baskerville', 'Space Mono'])
const NO_ITALIC = new Set(['Manrope', 'Outfit', 'Lexend', 'Sora', 'Space Grotesk', 'Quicksand', 'Oswald', 'Bebas Neue', 'Anton', 'Roboto Slab', 'Fira Code', 'Caveat', 'Pacifico', 'Dancing Script', 'Lobster', 'Noto Sans SC', 'Noto Sans JP', 'Noto Sans KR', 'Noto Sans Tamil'])
export const WEIGHTS = [[300, 'Light'], [400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [800, 'Extra bold']] as const
export const weightsFor = (f: string) => WEIGHTS.filter(([w]) => (SINGLE.has(f) ? w === 400 : PAIR.has(f) ? w === 400 || w === 700 : true))

const requested = new Map<string, Promise<boolean>>()
export function loadFont(name: string, weight = 400, italic = false): Promise<boolean> {
  const local = !name || name === 'Inter'
  const key = `${name}|${weight}|${italic}`
  let p = requested.get(key)
  if (!p) {
    p = (async () => {
      if (!local && !document.querySelector(`link[data-font="${name}"]`)) {
        const l = document.createElement('link')
        l.rel = 'stylesheet'; l.dataset.font = name
        const w = SINGLE.has(name) ? [400] : PAIR.has(name) ? [400, 700] : WEIGHTS.map(([v]) => v)
        const axis = NO_ITALIC.has(name) || SINGLE.has(name) ? `wght@${w.join(';')}` : `ital,wght@${[0, 1].flatMap((i) => w.map((v) => `${i},${v}`)).join(';')}`
        l.href = `https://fonts.googleapis.com/css2?family=${name.replace(/ /g, '+')}:${axis}&display=swap`
        await new Promise<void>((res) => { l.onload = l.onerror = () => res(); document.head.append(l) })
      }
      const list = await document.fonts.load(`${italic ? 'italic ' : ''}${weight} 16px "${local ? 'Inter Variable' : name}"`).catch(() => [])
      if (!list.length) requested.delete(key) // offline: try again next time
      return list.length > 0
    })()
    requested.set(key, p)
  }
  return p
}
