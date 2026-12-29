// MSGLIST.1 — GET /api/whatsapp/last-senders?location_id= names who wrote the
// last message of each chat we wrote last in, for the phone's list. Gated exactly
// like the WhatsApp list route. Fictional ids only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { person, LOC_A, LOC_B } from '../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn(() => db) }))
vi.mock('@/lib/last-senders', () => ({
  attachLastSenders: vi.fn(async (_db, _ch, rows) => { rows[0].last_sender = 'Mia' }),
}))
const scoped = vi.hoisted(() => ({ eq: [], answer: null }))
const db = vi.hoisted(() => ({ from: () => {
  const q = { then: (ok, no) => Promise.resolve(scoped.answer).then(ok, no) }
  for (const m of ['select', 'order', 'limit']) q[m] = () => q
  q.eq = (...args) => { scoped.eq.push(args); return q }
  return q
} }))

const { getCurrentUser } = await import('@/lib/auth')
const { attachLastSenders } = await import('@/lib/last-senders')
const { GET } = await import('./route.js')

const withWhatsApp = person({ [LOC_A]: { role: 'staff', permissions: { whatsapp: true } } }, LOC_A)
const mobileOnly = person({ [LOC_A]: { role: 'staff', permissions: { whatsapp: false, mobile: { whatsapp: true } } } }, LOC_A)
const withoutWhatsApp = person({ [LOC_A]: { role: 'staff', permissions: { whatsapp: false } } }, LOC_A)
const get = (qs = '') => GET(new Request(`http://localhost/api/whatsapp/last-senders${qs}`))

beforeEach(() => {
  vi.clearAllMocks()
  scoped.eq = []
  scoped.answer = { data: [{ id: 'c1' }, { id: 'c2' }], error: null }
  getCurrentUser.mockResolvedValue(withWhatsApp)
})

describe('GET /api/whatsapp/last-senders', () => {
  it("answers the names, at that studio only, for a caller who holds the studio", async () => {
    const res = await get(`?location_id=${LOC_A}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { c1: 'Mia' } })
    expect(scoped.eq).toContainEqual(['location_id', LOC_A])
    expect(attachLastSenders).toHaveBeenCalledWith(db, 'wa', expect.anything(), withWhatsApp.id)
  })

  it('refuses a studio the caller does not hold, reading nothing', async () => {
    const res = await get(`?location_id=${LOC_B}`)
    expect(res.status).toBe(403)
    expect((await res.json()).success).toBe(false)
    expect(scoped.eq).toEqual([])
  })

  it('answers a caller who holds WhatsApp on the phone only (web key off)', async () => {
    getCurrentUser.mockResolvedValue(mobileOnly)
    const res = await get(`?location_id=${LOC_A}`)
    expect(res.status).toBe(200)
    expect(attachLastSenders).toHaveBeenCalled()
  })

  it('refuses a caller with neither the web nor the mobile key', async () => {
    getCurrentUser.mockResolvedValue(person({ [LOC_A]: { role: 'staff', permissions: { whatsapp: false, mobile: { whatsapp: false } } } }, LOC_A))
    const res = await get(`?location_id=${LOC_A}`)
    expect(res.status).toBe(403)
    expect(scoped.eq).toEqual([])
  })

  it('refuses a caller without the WhatsApp inbox permission', async () => {
    getCurrentUser.mockResolvedValue(withoutWhatsApp)
    const res = await get(`?location_id=${LOC_A}`)
    expect(res.status).toBe(403)
    expect(scoped.eq).toEqual([])
  })

  it('answers 400 when location_id is missing', async () => {
    const res = await get()
    expect(res.status).toBe(400)
    expect(scoped.eq).toEqual([])
  })

  it('a failed read is a 500 with a plain sentence', async () => {
    scoped.answer = { data: null, error: { message: 'down' } }
    const res = await get(`?location_id=${LOC_A}`)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Could not load who replied.')
  })

  it('signed out is the 401 withAuth gives', async () => {
    getCurrentUser.mockResolvedValue(null)
    const res = await get(`?location_id=${LOC_A}`)
    expect(res.status).toBe(401)
  })
})
