import { describe, it, expect, beforeAll } from 'vitest'
import sharp from 'sharp'
import { cropEmailPhoto } from './photo.js'

const BASE = 'https://proj.supabase.test/storage/v1/object/public/branding/'
const STUDIO = 's1'
const make = (width, height, alpha = 1) => sharp({ create: { width, height, channels: 4, background: { r: 200, g: 0, b: 0, alpha } } }).png().toBuffer()
const files = {}
let saved
const bucket = {
  download: async (path) => (files[path] ? { data: new Blob([files[path]]), error: null } : { data: null, error: { message: 'not found' } }),
  upload: async (path, bytes, options) => {
    if (saved[path]) return { data: null, error: { message: 'The resource already exists', statusCode: '409' } }
    if (path.includes('broken')) return { data: null, error: { message: 'down' } }
    saved[path] = { bytes, options }
    return { data: { path }, error: null }
  },
  getPublicUrl: (path) => ({ data: { publicUrl: BASE + path } }),
}
const db = { storage: { from: () => bucket } }
const crop = (name, extra = {}) => {
  saved ||= {}
  const url = `${BASE}landing-page/${STUDIO}/${name}`
  return cropEmailPhoto(db, { studioId: STUDIO, url, allowed: new Set([url]), shape: '16:9', focus: 'centre', ...extra })
}
const stored = (url) => saved[url.slice(BASE.length)]

beforeAll(async () => {
  saved = {}
  Object.assign(files, Object.fromEntries(await Promise.all([
    ['wide.png', 2000, 1000], ['tall.png', 1300, 2000], ['clear.png', 1600, 900, 0], ['narrow.png', 1199, 2000], ['short.png', 1600, 600],
  ].map(async ([n, ...a]) => [`landing-page/${STUDIO}/${n}`, await make(...a)]))))
  files[`landing-page/${STUDIO}/notes.png`] = Buffer.from('not a picture')
  const half = await sharp({ create: { width: 1200, height: 1000, channels: 3, background: '#0000ff' } }).png().toBuffer()
  files[`landing-page/${STUDIO}/split.png`] = await sharp({ create: { width: 1200, height: 2000, channels: 3, background: '#ff0000' } }).composite([{ input: half, top: 1000, left: 0 }]).png().toBuffer()
})

describe('cropEmailPhoto', () => {
  it.each(['wide.png', 'tall.png', 'clear.png'])('%s comes out at exactly the template’s shape', async (name) => {
    const r = await crop(name)
    expect(r.ok, r.message).toBe(true)
    const m = await sharp(stored(r.url).bytes).metadata()
    expect([m.width, m.height, m.format]).toEqual([1200, 675, 'jpeg'])
  })
  it('the member story is taller', async () => {
    const m = await sharp(stored((await crop('tall.png', { shape: '4:3' })).url).bytes).metadata()
    expect([m.width, m.height]).toEqual([1200, 900])
  })
  it('see-through parts go on white', async () => {
    const { dominant } = await sharp(stored((await crop('clear.png')).url).bytes).stats()
    expect(dominant.r).toBeGreaterThan(240)
  })
  it('keeps the part asked for', async () => {
    const [top, bottom] = await Promise.all(['top', 'bottom'].map(async (focus) => (await sharp(stored((await crop('split.png', { focus })).url).bytes).stats()).dominant))
    expect(top.r).toBeGreaterThan(200)
    expect(bottom.b).toBeGreaterThan(200)
  })
  it('refuses one that would look soft, and says the size it needs', async () => {
    expect((await crop('narrow.png')).message).toMatch(/1200 x 675/)
    expect((await crop('short.png')).ok).toBe(false)
  })
  it('refuses a photo that is not in this studio’s library, before reading it', async () => {
    const url = `${BASE}landing-page/s2/wide.png`
    expect((await cropEmailPhoto(db, { studioId: STUDIO, url, allowed: new Set(), shape: '16:9', focus: 'top' })).message).toMatch(/library/)
  })
  it('refuses a file that is not a picture', async () => expect((await crop('notes.png')).ok).toBe(false))
  it('gives the same address for the same photo and crop, outside the library folder', async () => {
    const [a, b, c] = [await crop('wide.png'), await crop('wide.png'), await crop('wide.png', { focus: 'top' })]
    expect(a.url).toBe(b.url)
    expect(c.url).not.toBe(a.url)
    expect(a.url).toMatch(new RegExp(`/branding/email-photos/${STUDIO}/[0-9a-f]{64}\\.jpg$`))
  })
  it('a failed store throws', async () => {
    const dead = { storage: { from: () => ({ ...bucket, upload: async () => ({ error: { message: 'down' } }) }) } }
    const url = `${BASE}landing-page/${STUDIO}/wide.png`
    await expect(cropEmailPhoto(dead, { studioId: STUDIO, url, allowed: new Set([url]), shape: '16:9', focus: 'bottom' })).rejects.toThrow(/down/)
  })
})
