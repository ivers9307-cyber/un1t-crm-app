// OPENSOON.1 — the round against the REAL consent gate and the REAL contact
// lookup (transactional-consent.js, race-contact-linking.js). Only the
// database and the mail transport are stand-ins.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from './event-waitlist.test-helpers'

vi.mock('./postmark', async (importOriginal) => ({ isTransientSendError: (await importOriginal()).isTransientSendError, sendTransactionalEmail: vi.fn(async () => ({})) }))
vi.mock('./log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { sendTransactionalEmail } = await import('./postmark')
const { runOpenNotices } = await import('./event-open-notices')

const NOW = Date.parse('2026-07-01T09:05:00Z')
const EVENT = {
  id: 'e1', name: 'Mobility Workshop', slug: 'mob', kind: 'workshop', race_date: '2026-07-18', active: true, status: 'published',
  location_id: 'L1', host_id: null, sending_location_id: null,
  registration_opens_at: '2026-07-01T09:00:00Z', registration_closes_at: null,
  venue_name: 'The Hall', accent_hex: null, hero_image_url: null,
  locations: { id: 'L1', name: 'Example Studio', is_host_anchor: false, organization_id: 'o1', timezone: 'Europe/Dublin' },
  waves: [],
}

// contacts: { id, email, location_id, email_status, contact_preferences }
function db({ contacts = [], consentReadFails = false }) {
  const rows = [{ id: 'n1', race_event_id: 'e1', location_id: 'L1', email: 'ann@example.test', status: 'waiting', attempts: 0, claimed_at: null, notified_at: null, created_at: '2026-06-20T10:00:00Z' }]
  const d = fakeDb((q) => {
    const eq = (c) => q.ops.find((o) => o[0] === 'eq' && o[1] === c)?.[2]
    if (q.table === 'race_events') return { data: [EVENT], error: null }
    if (q.table === 'locations') {
      if (eq('id')) return { data: { id: 'L1', organization_id: 'o1', name: 'Example Studio' }, error: null }
      return { data: [{ id: 'L1' }, { id: 'L2' }], error: null }
    }
    if (q.table === 'contacts') {
      // The consent read is by id; the lookup is by address.
      if (eq('id')) return consentReadFails ? { data: null, error: { message: 'boom' } } : { data: contacts.find((c) => c.id === eq('id')) || null, error: null }
      const pattern = q.ops.find((o) => o[0] === 'ilike')?.[2]
      return { data: contacts.filter((c) => c.email === pattern).map((c) => ({ id: c.id, email: c.email, created_at: '2026-01-01T00:00:00Z' })), error: null }
    }
    if (q.table !== 'event_open_notices') return { data: null, error: null }
    const match = (r) => q.ops.every((o) => (o[0] === 'eq' ? r[o[1]] === o[2] : o[0] === 'lt' ? r[o[1]] != null && r[o[1]] < o[2] : o[0] === 'in' ? o[2].includes(r[o[1]]) : o[0] === 'is' ? false : true))
    if (q.action === 'update') {
      const hit = rows.filter(match)
      for (const r of hit) Object.assign(r, q.payload)
      return { data: hit.map((r) => ({ id: r.id })), error: null }
    }
    if (q.ops.some((o) => o[0] === 'lt' && o[1] === 'race.race_date')) return { data: [], error: null }
    return { data: rows.filter(match).map((r) => ({ ...r })), error: null }
  })
  d.rows = rows
  return d
}
const contact = (patch = {}) => ({ id: 'c1', email: 'ann@example.test', location_id: 'L2', email_status: 'active', contact_preferences: [{ email_administrative: true }], ...patch })

beforeEach(() => { vi.clearAllMocks(); process.env.NEXT_PUBLIC_APP_URL = 'https://crm.example.test' })

describe('runOpenNotices with the real consent gate', () => {
  it('mails an address nobody in the organisation knows', async () => {
    const d = db({})
    expect((await runOpenNotices(d, { now: NOW })).sent).toBe(1)
    expect(sendTransactionalEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ann@example.test', contactId: null }))
  })

  it.each(['bounced', 'complained'])('does not mail an address the organisation holds as %s, and ends the row', async (email_status) => {
    const d = db({ contacts: [contact({ email_status })] })
    const out = await runOpenNotices(d, { now: NOW })
    expect(out).toMatchObject({ sent: 0, skipped: 1 })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(d.rows[0]).toMatchObject({ status: 'skipped', outcome: `email_status=${email_status}` })
  })

  it('still mails when the consent record cannot be read', async () => {
    const d = db({ contacts: [contact({ email_status: 'bounced' })], consentReadFails: true })
    expect((await runOpenNotices(d, { now: NOW })).sent).toBe(1)
    expect(sendTransactionalEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ann@example.test', contactId: 'c1' }))
    expect(d.rows[0].status).toBe('sent')
  })

  it('never writes a contact or a consent', async () => {
    const d = db({ contacts: [contact()] })
    await runOpenNotices(d, { now: NOW })
    expect(d.queries.filter((q) => q.action !== 'select' && q.table !== 'event_open_notices')).toEqual([])
  })
})
