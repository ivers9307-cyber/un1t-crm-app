// EVENTFORM.APP — the app's photo: who gets a slot and may use it, and that only
// real image bytes in this event's own slot ever reach the public bucket.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { logWarn } = await import('@/lib/log')
const { POST: SIGN } = await import('./upload-sign/route.js')
const { POST: FINISH } = await import('./route.js')

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const E2 = 'e0000000-0000-4000-8000-0000000000e2'
const L1 = 'a0000000-0000-4000-8000-0000000000a1'
const L2 = 'a0000000-0000-4000-8000-0000000000a2'
const SLOT = `${E1}/c0000000-0000-4000-8000-0000000000c1.jpg`
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(20).fill(0)])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(20).fill(0)])
const user = (loc, races = true) => ({
  id: 'u1', role: 'staff', profileRole: 'staff', activeLocation: { id: loc }, rolesByLocation: { [loc]: 'staff' },
  assignmentsByLocation: { [loc]: { role: 'staff', permissions: { races } } }, locations: [{ id: loc, role: 'staff', features: { races } }],
})
const call = (handler, body, id = E1) => handler(new Request('https://crm.test/x', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id }) })
const sign = (file = { file_name: 'a.jpg', size: 1000, mime: 'image/jpeg' }, id) => call(SIGN, { files: [file] }, id)
const finish = (path = SLOT, id) => call(FINISH, { path }, id)

let event, files, live, store, pub
beforeEach(() => {
  vi.clearAllMocks()
  event = { id: E1, location_id: L1 }
  files = { [SLOT]: JPEG }
  live = {}
  const bucket = (held) => ({
    createSignedUploadUrl: vi.fn(async () => ({ data: { token: 't1' }, error: null })),
    download: vi.fn(async (p) => (held[p] ? { data: new Blob([held[p]]), error: null } : { data: null, error: { message: 'missing' } })),
    upload: vi.fn(async (p, b) => { held[p] = b; return { error: null } }),
    remove: vi.fn(async (ps) => { for (const p of ps) delete held[p]; return { error: null } }),
    list: vi.fn(async (dir) => ({ data: Object.keys(held).filter((p) => p.startsWith(`${dir}/`)).map((p) => ({ name: p.split('/').pop() })), error: null })),
    getPublicUrl: (p) => ({ data: { publicUrl: `https://files.example.test/${p}` } }),
  })
  store = bucket(files)
  pub = bucket(live)
  db = { ...fakeDb(() => ({ data: event, error: null })), storage: { from: (b) => ({ branding: pub, 'event-photo-uploads': store })[b] } }
  getCurrentUser.mockResolvedValue(user(L1))
})

describe('who gets through', () => {
  it.each([['sign', sign], ['finish', finish]])('%s: 401, 403 and 404', async (_n, go) => {
    getCurrentUser.mockResolvedValue(null)
    expect((await go()).status).toBe(401)
    getCurrentUser.mockResolvedValue(user(L1, false))
    expect((await go()).status).toBe(403)
    getCurrentUser.mockResolvedValue(user(L2))
    expect((await go()).status).toBe(404)
    getCurrentUser.mockResolvedValue(user(L1))
    event = null
    expect((await go()).status).toBe(404)
    expect(store.createSignedUploadUrl).not.toHaveBeenCalled()
    expect(store.download).not.toHaveBeenCalled()
  })
})

describe('upload-sign', () => {
  it('mints a slot in the private bucket, in the event\'s own folder', async () => {
    const res = await sign()
    const { slots } = await res.json()
    expect(slots).toEqual([{ path: expect.stringMatching(new RegExp(`^${E1}/[0-9a-f-]{36}\\.jpg$`)), token: 't1' }])
  })
  it('refuses another type and a file over 10 MB', async () => {
    for (const f of [{ size: 1000, mime: 'image/heic' }, { size: 1000, mime: 'constructor' }, { size: 11 * 1024 * 1024, mime: 'image/png' }]) {
      expect((await sign(f)).status).toBe(400)
    }
    expect(store.createSignedUploadUrl).not.toHaveBeenCalled()
  })
})

describe('using the upload', () => {
  it('makes the photo the event\'s, and sweeps the slot and an older type', async () => {
    live[`race-hero/${E1}/hero.png`] = PNG
    files[`${E1}/c0000000-0000-4000-8000-0000000000c2.jpg`] = JPEG // never finished
    files[`${E2}/c0000000-0000-4000-8000-0000000000c3.jpg`] = JPEG // another event's
    const res = await finish()
    expect(res.status).toBe(200)
    expect(Object.keys(live)).toEqual([`race-hero/${E1}/hero.jpg`])
    expect(Object.keys(files)).toEqual([`${E2}/c0000000-0000-4000-8000-0000000000c3.jpg`])
    expect((await res.json()).url).toMatch(new RegExp(`/race-hero/${E1}/hero\\.jpg\\?t=\\d+$`))
  })
  it('the bytes decide the type, not the name', async () => {
    files[SLOT] = PNG
    await finish()
    expect(pub.upload.mock.calls[0][0]).toBe(`race-hero/${E1}/hero.png`)
  })
  it('refuses bytes that are not an image, and removes them', async () => {
    files[SLOT] = Buffer.from('<svg onload="x()"></svg>')
    expect((await finish()).status).toBe(400)
    expect(files).toEqual({})
    expect(live).toEqual({})
  })
  it('refuses a path that is not this event\'s slot', async () => {
    for (const p of [`${E2}/c0000000-0000-4000-8000-0000000000c1.jpg`, `race-hero/${E1}/hero.jpg`, `${E1}/../../x.jpg`, 'logos/a.png']) {
      expect((await finish(p)).status, p).toBe(400)
    }
    expect(store.download).not.toHaveBeenCalled()
  })
  it('a sweep that fails is logged and never costs the photo', async () => {
    store.remove.mockResolvedValue({ error: { message: 'down' } })
    expect((await finish()).status).toBe(200)
    expect(logWarn).toHaveBeenCalledOnce()
  })
  it('says so when the upload never arrived', async () => {
    delete files[SLOT]
    expect((await finish()).status).toBe(400)
  })
})
