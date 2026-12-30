// HOSTAPP.1 — a host's photo from the staff app: a slot only for their own
// event, and only real image bytes from that slot reach the public bucket.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

let db, session, event, held, live, store
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
const { POST: SIGN } = await import('./upload-sign/route.js')
const { POST: FINISH } = await import('./route.js')

const E1 = 'e0000000-0000-4000-8000-0000000000e1'
const SLOT = `${E1}/c0000000-0000-4000-8000-0000000000c1.jpg`
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(20).fill(0)])
const call = (handler, body, id = E1) => handler(new Request('https://crm.test/x', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id }) })
const sign = (file = { size: 1000, mime: 'image/jpeg' }, id) => call(SIGN, { files: [file] }, id)

beforeEach(() => {
  vi.clearAllMocks()
  session = { host: { id: 'h1' } }
  event = { id: E1, host_id: 'h1' }
  held = { [SLOT]: JPEG }
  live = {}
  const bucket = (files) => ({
    createSignedUploadUrl: vi.fn(async () => ({ data: { token: 't1' }, error: null })),
    download: vi.fn(async (p) => (files[p] ? { data: new Blob([files[p]]), error: null } : { data: null, error: { message: 'missing' } })),
    upload: vi.fn(async (p, b) => { files[p] = b; return { error: null } }),
    remove: vi.fn(async (ps) => { for (const p of ps) delete files[p]; return { error: null } }),
    list: vi.fn(async (dir) => ({ data: Object.keys(files).filter((p) => p.startsWith(`${dir}/`)).map((p) => ({ name: p.split('/').pop() })), error: null })),
    getPublicUrl: (p) => ({ data: { publicUrl: `https://files.example.test/${p}` } }),
  })
  store = bucket(held)
  const pub = bucket(live)
  db = { ...fakeDb(() => ({ data: event, error: null })), storage: { from: (b) => ({ branding: pub, 'event-photo-uploads': store })[b] } }
})

describe('a host photo from the app', () => {
  it('a slot is in the event\'s own folder of the private bucket', async () => {
    const res = await (await sign()).json()
    expect(res.slots[0]).toEqual({ path: expect.stringMatching(new RegExp(`^${E1}/[0-9a-f-]{36}\\.jpg$`)), token: 't1' })
  })
  it('404 for another host\'s event or a bad id, 401 signed out, and no slot', async () => {
    event.host_id = 'h2'
    expect((await sign()).status).toBe(404)
    expect((await call(FINISH, { path: SLOT })).status).toBe(404)
    expect((await sign(undefined, 'nope')).status).toBe(404)
    session = null
    expect((await sign()).status).toBe(401)
    expect(store.createSignedUploadUrl).not.toHaveBeenCalled()
    expect(store.download).not.toHaveBeenCalled()
  })
  it('a checked photo becomes the event\'s, and the upload is swept', async () => {
    const res = await (await call(FINISH, { path: SLOT })).json()
    expect(res).toMatchObject({ success: true, path: `race-hero/${E1}/hero.jpg` })
    expect(Object.keys(live)).toEqual([`race-hero/${E1}/hero.jpg`])
    expect(held).toEqual({})
  })
  it('bytes that are no image, or another event\'s slot, never become public', async () => {
    held[SLOT] = Buffer.from('<html>not a photo</html>')
    expect((await call(FINISH, { path: SLOT })).status).toBe(400)
    expect((await call(FINISH, { path: SLOT.replace(E1, 'e0000000-0000-4000-8000-0000000000e2') })).status).toBe(400)
    expect(live).toEqual({})
  })
})
