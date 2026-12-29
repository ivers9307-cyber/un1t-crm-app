// EVENTFORM.APP — what the staff app's event page reads: whether booking is
// open (on the studio's clock) and the page's one public address.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'

let row
vi.mock('@/lib/supabase', () => ({ createServerClient: () => fakeDb(() => ({ data: row, error: null })) }))
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: vi.fn(async () => ({ id: 'u1' })),
  assertLocationAccessOr404: () => null,
}))
vi.mock('@/lib/permissions', () => ({ hasPermissionAtAnyLocation: () => true, hasPermissionForLocation: () => true }))
vi.mock('@/lib/location-time', async (importOriginal) => ({ ...(await importOriginal()), getLocationZone: async () => 'Europe/Dublin' }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: async () => 'https://gym-a.example.test' }))

const { GET } = await import('./route.js')
const read = async () => (await (await GET(new Request('https://crm.test/x'), { params: Promise.resolve({ id: 'e1' }) })).json()).data

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-09T09:30:00Z') })
  row = { id: 'e1', location_id: 'l1', slug: 'rowing', race_date: '2027-01-09', registration_opens_at: null, registration_closes_at: null, waves: [{ start_time: '10:00:00' }] }
})
afterEach(() => vi.useRealTimers())

describe('GET /api/events/[id] for the app', () => {
  it('open until the last session starts, then closed', async () => {
    expect(await read()).toMatchObject({ booking_state: 'open', public_url: 'https://gym-a.example.test/event/rowing' })
    vi.setSystemTime(new Date('2027-01-09T10:01:00Z'))
    expect((await read()).booking_state).toBe('closed')
  })
  it('says when booking has not opened', async () => {
    row.registration_opens_at = '2027-01-09T09:45:00Z'
    expect((await read()).booking_state).toBe('not_yet_open')
  })
})
