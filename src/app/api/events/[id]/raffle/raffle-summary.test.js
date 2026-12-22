// W19b — GET /api/events/[id]/raffle?summary=1: what the phone's till reads.
// Only the raffle's id, name, open flag and prices; the sales and the draws
// are never read, so no buyer can be in the answer. Without the parameter the
// answer is the page's whole state, as before.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const EVENT = 'e0000000-0000-4000-8000-0000000000e1'
const RACE = { id: EVENT, name: 'Charity Day', location_id: 'L1', host_id: null }
const RAFFLE = {
  id: 'r1', race_event_id: EVENT, location_id: 'L1', name: 'Christmas Raffle', ticket_price_cents: 500, currency: 'EUR', sales_open: true,
  email_subject: 'Your tickets', email_intro: 'Thanks', next_ticket_number: 44,
  ticket_options: [{ tickets: 3, price_cents: 1200, note: 'internal' }], online_enabled: false, online_closes_at: null, created_at: '2026-10-01T10:00:00Z',
}
const SALES = [{ id: 's1', raffle_id: 'r1', contact_id: 'c0000000-0000-4000-8000-0000000000c1', buyer_name: 'Alex Example', buyer_email: 'alex@example.test', quantity: 3, total_cents: 1200, payment_method: 'cash', first_ticket: 41, last_ticket: 43, voided_at: null, channel: 'till' }]

let gate
let raffle
let raffleError
const db = { from: vi.fn(() => { throw new Error('the summary reads nothing but the raffle row') }) }

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn(async () => ({ id: 'u1' })), userAtLocation: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/raffle', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveStaffRaffleEvent: vi.fn(async () => {
    if (gate === 'notfound') return { response: new Response('{}', { status: 404 }) }
    return { db, race: RACE, isManager: gate === 'manager' }
  }),
  loadRaffle: vi.fn(async () => ({ data: raffle, error: raffleError })),
  loadRaffleState: vi.fn(async () => ({ raffle, sales: SALES, draws: [], totals: { tickets: 3, cents: 1200 } })),
  listSales: vi.fn(async () => ({ rows: SALES })),
  listDraws: vi.fn(async () => ({ rows: [] })),
}))

const { GET } = await import('./route.js')
const lib = await import('@/lib/raffle')
const get = (qs = '') => GET(new Request(`https://crm.test/api/events/${EVENT}/raffle${qs}`), { params: Promise.resolve({ id: EVENT }) })

beforeEach(() => {
  vi.clearAllMocks()
  gate = 'staff'
  raffle = { ...RAFFLE }
  raffleError = null
})

describe('GET /api/events/[id]/raffle?summary=1', () => {
  it('answers only what a till needs', async () => {
    const res = await get('?summary=1')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      data: {
        raffle: { id: 'r1', name: 'Christmas Raffle', sales_open: true, currency: 'EUR', ticket_price_cents: 500, ticket_options: [{ tickets: 3, price_cents: 1200 }] },
        event: { id: EVENT, name: 'Charity Day' },
      },
    })
  })

  it('reads no sale and no draw, so no buyer, contact or total can be in it', async () => {
    const res = await get('?summary=1')
    const text = JSON.stringify(await res.json())
    expect(lib.loadRaffleState).not.toHaveBeenCalled()
    expect(lib.listSales).not.toHaveBeenCalled()
    expect(lib.listDraws).not.toHaveBeenCalled()
    expect(db.from).not.toHaveBeenCalled()
    expect(text).not.toMatch(/buyer|email|contact|total|sales"|draws|example\.test|Alex|next_ticket_number|can_manage/)
  })

  it('a closed raffle and no raffle are both said', async () => {
    raffle = { ...RAFFLE, sales_open: false, ticket_options: null }
    expect((await (await get('?summary=1')).json()).data.raffle).toMatchObject({ sales_open: false, ticket_options: [] })
    raffle = null
    expect((await (await get('?summary=1')).json()).data.raffle).toBe(null)
  })

  it('keeps the route\'s own gate and its fixed words for a failed read', async () => {
    gate = 'notfound'
    expect((await get('?summary=1')).status).toBe(404)
    gate = 'staff'
    raffleError = { message: 'relation exploded' }
    const res = await get('?summary=1')
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'The raffle could not be read. Try again.' })
  })

  it('without the parameter (or with another value) the answer is the whole state, as before', async () => {
    for (const qs of ['', '?summary=0', '?summary=true']) {
      const json = await (await get(qs)).json()
      expect(lib.loadRaffleState).toHaveBeenCalled()
      expect(json.data.sales).toEqual(SALES)
      expect(json.data.draws).toEqual([])
      expect(json.data.totals).toEqual({ tickets: 3, cents: 1200 })
      expect(json.data.raffle).toEqual({ ...RAFFLE, online_closes_local: null })
      expect(json.data).toMatchObject({ event: { id: EVENT, name: 'Charity Day' }, can_manage: false, online_available: true })
    }
  })
})
