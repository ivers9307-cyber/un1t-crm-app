// MCPWABROADCAST.2 — /api/account/whatsapp-test-number: the caller's OWN
// WhatsApp number for broadcast test messages. It is the only writer of
// staff_whatsapp_test_numbers, and the number it stores is the only place an
// agent tool can send a message to, so: the caller's own row only, never
// under "View as" or a support session, and only a real mobile number.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { createServerClient } = await import('@/lib/supabase')
const { getCurrentUser } = await import('@/lib/auth')
const { fakeDb, queriesOf } = await import('@/lib/time-off.test-helpers')
const { GET, PUT, DELETE } = await import('./route.js')

const ME = { id: '10000000-0000-0000-0000-00000000000a', email: 'coach@example.test' }
const TABLE = 'staff_whatsapp_test_numbers'

function makeDb(resolve = () => ({ data: null, error: null })) {
  const db = fakeDb(resolve)
  createServerClient.mockReturnValue(db)
  return db
}
const put = (body) => PUT(new Request('http://crm.test/api/account/whatsapp-test-number', {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}))

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(ME)
})

describe('/api/account/whatsapp-test-number', () => {
  it('401 without a session on every method, and nothing is read or written', async () => {
    getCurrentUser.mockResolvedValue(null)
    const db = makeDb()
    expect((await GET()).status).toBe(401)
    expect((await put({ phone: '087 123 4567' })).status).toBe(401)
    expect((await DELETE()).status).toBe(401)
    expect(db.queries).toEqual([])
  })

  it('reads only the caller\'s own row', async () => {
    const db = makeDb(() => ({ data: { wa_phone: '353871234567' }, error: null }))
    const res = await GET()
    expect(await res.json()).toEqual({ success: true, data: { number: '353871234567' } })
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const [q] = queriesOf(db, TABLE)
    expect(q.eq).toEqual({ profile_id: ME.id })
    expect(q.columns).toBe('wa_phone')
  })

  it('answers null when none is set, and 500 when the read fails', async () => {
    makeDb(() => ({ data: null, error: null }))
    expect(await (await GET()).json()).toEqual({ success: true, data: { number: null } })
    makeDb(() => ({ data: null, error: { message: 'down' } }))
    expect((await GET()).status).toBe(500)
  })

  it('saves the caller\'s number by the WhatsApp phone rule, on their own row', async () => {
    const db = makeDb()
    const res = await put({ phone: '087 123 4567' })
    expect(await res.json()).toEqual({ success: true, data: { number: '353871234567' } })
    const [q] = queriesOf(db, TABLE, 'upsert')
    expect(q.payload).toMatchObject({ profile_id: ME.id, wa_phone: '353871234567' })
    expect(Object.keys(q.payload).sort()).toEqual(['profile_id', 'set_at', 'wa_phone'])
  })

  it('ignores a profile id in the body: nobody sets another person\'s number', async () => {
    const db = makeDb()
    await put({ phone: '+44 7700 900123', profile_id: 'someone-else', id: 'someone-else' })
    expect(queriesOf(db, TABLE, 'upsert')[0].payload.profile_id).toBe(ME.id)
  })

  it('refuses what is not a mobile number, and writes nothing', async () => {
    const db = makeDb()
    for (const phone of ['01 234 5678', 'not a number', '3174278753', '+1 000 000 0000', '12']) {
      const res = await put({ phone })
      expect(res.status, phone).toBe(400)
    }
    expect((await put({})).status).toBe(400)
    expect(db.queries).toEqual([])
  })

  it('refuses a "View as" or support session on set and remove, and writes nothing', async () => {
    const db = makeDb()
    for (const acting of [{ impersonatingFrom: 'master-1' }, { supportSession: true }]) {
      getCurrentUser.mockResolvedValue({ ...ME, ...acting })
      expect((await put({ phone: '087 123 4567' })).status).toBe(403)
      expect((await DELETE()).status).toBe(403)
    }
    expect(db.queries).toEqual([])
  })

  it('removes only the caller\'s own row', async () => {
    const db = makeDb()
    const res = await DELETE()
    expect(await res.json()).toEqual({ success: true, data: { number: null } })
    const [q] = queriesOf(db, TABLE, 'delete')
    expect(q.eq).toEqual({ profile_id: ME.id })
  })

  it('answers 500 with a fixed line when a write fails', async () => {
    makeDb(() => ({ data: null, error: { message: 'relation does not exist' } }))
    const res = await put({ phone: '087 123 4567' })
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Could not save your test number.')
  })
})
