// IPLOG.1 — the contact IP log: what is written, what is refused, who may
// read which studio's rows, and what the card calls a row.
//
// WHAT IT MUST DO:
//   • write nothing for an address that is missing, 'unknown' or too long, for
//     a missing contact or studio, or for an action that is not on the list;
//   • never throw and never fail its caller, whatever the database does;
//   • hand a viewer only the rows of the studios they are an owner or manager
//     at (a master: every studio; anyone else: nothing is read);
//   • call a purchase "Paid" only when its own row says it was paid.

import { describe, it, expect, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import {
  IP_LOG_ACTIONS, IP_LOG_ACTION, IP_LOG_RETENTION_DAYS, IP_LOG_CARD_ROWS,
  requestAddress, ipLogRow, recordContactIp, ipLogStudiosFor, loadContactIpLog, loadContactIpLogFor, ipLogLabel, ipLogExportSection, mayReadAddressesAt,
} from './contact-ip-log'

const C1 = 'cccccccc-0000-4000-8000-000000000001'
const C2 = 'cccccccc-0000-4000-8000-000000000002'
const S1 = 'a0000000-0000-4000-8000-00000000000a'
const S2 = 'd0000000-0000-4000-8000-00000000000d'
const P1 = 'bbbbbbbb-0000-4000-8000-000000000001'
const P2 = 'bbbbbbbb-0000-4000-8000-000000000002'
const IP = '203.0.113.7'

const good = { contactId: C1, locationId: S1, action: 'lead_form', ip: IP }

describe('the fixed values', () => {
  it('keeps a row for 365 days and shows 50 on the card', () => {
    expect(IP_LOG_RETENTION_DAYS).toBe(365)
    expect(IP_LOG_CARD_ROWS).toBe(50)
  })

  it('names every action, and nothing else', () => {
    expect(Object.keys(IP_LOG_ACTIONS).sort()).toEqual([
      'booking', 'booking_cancel', 'booking_move', 'class_booking', 'donation', 'entry_move', 'event_entry',
      'event_waitlist', 'fee_appeal', 'host_list_signup', 'host_list_unsubscribe', 'lead_form', 'membership_form',
      'preferences', 'promo_claim', 'purchase', 'trial_help', 'unsubscribe',
    ])
  })
})

describe('IP_LOG_ACTION', () => {
  it('names every action once, in capitals, for a file that may not write a bare action word', () => {
    expect(IP_LOG_ACTION.PREFERENCES).toBe('preferences')
    expect(IP_LOG_ACTION.UNSUBSCRIBE).toBe('unsubscribe')
    expect(Object.values(IP_LOG_ACTION).sort()).toEqual(Object.keys(IP_LOG_ACTIONS).sort())
    for (const [name, key] of Object.entries(IP_LOG_ACTION)) expect(name).toBe(key.toUpperCase())
    expect(Object.isFrozen(IP_LOG_ACTION)).toBe(true)
  })
})

describe('requestAddress', () => {
  it('reads the address the hosting platform saw, and the browser', () => {
    const request = new Request('https://x.test/', {
      headers: { 'x-vercel-forwarded-for': IP, 'x-forwarded-for': '198.51.100.24', 'user-agent': 'UA/1' },
    })
    expect(requestAddress(request)).toEqual({ ip: IP, userAgent: 'UA/1' })
  })

  it('says unknown and no browser when the request carries neither', () => {
    expect(requestAddress(new Request('https://x.test/'))).toEqual({ ip: 'unknown', userAgent: null })
  })
})

describe('ipLogRow', () => {
  it('builds the row for a known person, studio, action and address', () => {
    expect(ipLogRow({ ...good, userAgent: 'UA/1', detail: '14 day trial', sourceType: 'trial_purchase', sourceId: P1 })).toEqual({
      contact_id: C1, location_id: S1, action: 'lead_form', ip_address: IP,
      user_agent: 'UA/1', detail: '14 day trial', source_type: 'trial_purchase', source_id: P1,
    })
  })

  it.each([
    ['an unknown address', { ip: 'unknown' }],
    ['an empty address', { ip: '' }],
    ['no address', { ip: null }],
    ['an address over 64 characters', { ip: '1'.repeat(65) }],
    ['text that is not an address', { ip: '<b>203.0.113.7</b>' }],
    ['no contact', { contactId: null }],
    ['no studio', { locationId: null }],
    ['an action that is not on the list', { action: 'nope' }],
  ])('writes nothing for %s', (_name, patch) => {
    expect(ipLogRow({ ...good, ...patch })).toBeNull()
  })

  it('cuts a long browser string to 512 characters and a long label to 200', () => {
    const row = ipLogRow({ ...good, userAgent: 'u'.repeat(600), detail: 'd'.repeat(300) })
    expect(row.user_agent).toHaveLength(512)
    expect(row.detail).toHaveLength(200)
  })

  it('stores no browser and no label when it is given blank ones', () => {
    const row = ipLogRow({ ...good, userAgent: '   ', detail: '' })
    expect(row.user_agent).toBeNull()
    expect(row.detail).toBeNull()
  })
})

describe('recordContactIp', () => {
  it('writes one row and says so', async () => {
    const db = createFakeDb({ tables: { contact_ip_log: [] } })
    expect(await recordContactIp(db, { ...good, userAgent: 'UA/1' })).toBe(true)
    expect(db.tables.contact_ip_log).toHaveLength(1)
    expect(db.tables.contact_ip_log[0]).toMatchObject({ contact_id: C1, location_id: S1, action: 'lead_form', ip_address: IP, user_agent: 'UA/1' })
  })

  it('writes nothing, and asks the database nothing, for an unknown address', async () => {
    const db = createFakeDb({ tables: { contact_ip_log: [] } })
    expect(await recordContactIp(db, { ...good, ip: 'unknown' })).toBe(false)
    expect(db.calls).toHaveLength(0)
  })

  // One row per source (a purchase, a donation): the table's unique index on
  // (source_type, source_id) and an insert that ignores a duplicate, so a
  // caller that sees the same paid donation on every poll records it once.
  it('records a source once, however many times it is asked', async () => {
    const db = createFakeDb({ tables: { contact_ip_log: [] } })
    const entry = { ...good, action: 'donation', sourceType: 'donation', sourceId: P1 }
    expect(await recordContactIp(db, entry)).toBe(true)
    expect(await recordContactIp(db, { ...entry, ip: '198.51.100.24' })).toBe(true)
    expect(db.tables.contact_ip_log).toHaveLength(1)
    expect(db.tables.contact_ip_log[0].ip_address).toBe(IP)
  })

  it('keeps every row that names no source', async () => {
    const db = createFakeDb({ tables: { contact_ip_log: [] } })
    await recordContactIp(db, good)
    await recordContactIp(db, good)
    expect(db.tables.contact_ip_log).toHaveLength(2)
  })

  it('keeps a row for each different source', async () => {
    const db = createFakeDb({ tables: { contact_ip_log: [] } })
    await recordContactIp(db, { ...good, action: 'purchase', sourceType: 'trial_purchase', sourceId: P1 })
    await recordContactIp(db, { ...good, action: 'purchase', sourceType: 'trial_purchase', sourceId: P2 })
    await recordContactIp(db, { ...good, action: 'purchase', sourceType: 'offer_purchase', sourceId: P1 })
    expect(db.tables.contact_ip_log).toHaveLength(3)
  })

  it('answers false, without throwing, when the insert fails', async () => {
    const db = createFakeDb({ tables: { contact_ip_log: [] }, errors: { contact_ip_log: { insert: { message: 'boom' } } } })
    await expect(recordContactIp(db, good)).resolves.toBe(false)
  })

  it('answers false, without throwing, when the client itself throws', async () => {
    const db = { from() { throw new Error('no client') } }
    await expect(recordContactIp(db, good)).resolves.toBe(false)
  })
})

describe('ipLogStudiosFor', () => {
  it('lets a master read every studio', () => {
    expect(ipLogStudiosFor({ profileRole: 'master', rolesByLocation: {} })).toBeNull()
  })

  it('gives an owner or manager only the studios they hold that role at', () => {
    expect(ipLogStudiosFor({ rolesByLocation: { [S1]: 'manager', [S2]: 'staff', s3: 'head_coach', s4: 'owner' } }).sort())
      .toEqual([S1, 's4'].sort())
  })

  it('gives staff, a head coach and a signed-out viewer nothing', () => {
    expect(ipLogStudiosFor({ rolesByLocation: { [S1]: 'staff', [S2]: 'head_coach' } })).toEqual([])
    expect(ipLogStudiosFor(null)).toEqual([])
  })
})

describe('loadContactIpLog', () => {
  const rows = [
    { id: 'r1', contact_id: C1, location_id: S1, action: 'lead_form', ip_address: IP, created_at: '2026-12-01T10:00:00Z' },
    { id: 'r2', contact_id: C1, location_id: S2, action: 'class_booking', ip_address: '198.51.100.24', created_at: '2026-12-02T10:00:00Z' },
    { id: 'r3', contact_id: C1, location_id: S1, action: 'purchase', detail: '14 day trial', ip_address: IP, source_type: 'trial_purchase', source_id: P1, created_at: '2026-12-03T10:00:00Z' },
    { id: 'r4', contact_id: C1, location_id: S1, action: 'purchase', detail: '14 day trial', ip_address: IP, source_type: 'trial_purchase', source_id: P2, created_at: '2026-12-04T10:00:00Z' },
    { id: 'r5', contact_id: C2, location_id: S1, action: 'lead_form', ip_address: '198.51.100.99', created_at: '2026-12-05T10:00:00Z' },
  ]
  const seed = () => createFakeDb({
    tables: {
      contact_ip_log: rows.map((r) => ({ ...r })),
      trial_purchases: [{ id: P1, paid_at: '2026-12-03T10:05:00Z' }, { id: P2, paid_at: null }],
      offer_purchases: [],
    },
  })

  it('gives a studio\'s manager that studio\'s rows for the contact, newest first', async () => {
    const out = await loadContactIpLog(seed(), { contactId: C1, studioIds: [S1] })
    expect(out.error).toBe(false)
    expect(out.rows.map((r) => r.id)).toEqual(['r4', 'r3', 'r1'])
  })

  it('gives a master every studio\'s rows for the contact', async () => {
    const out = await loadContactIpLog(seed(), { contactId: C1, studioIds: null })
    expect(out.rows.map((r) => r.id)).toEqual(['r4', 'r3', 'r2', 'r1'])
  })

  it('reads nothing at all for a viewer with no studio', async () => {
    const db = seed()
    const out = await loadContactIpLog(db, { contactId: C1, studioIds: [] })
    expect(out).toEqual({ rows: [], error: false })
    expect(db.calls).toHaveLength(0)
  })

  it('calls a purchase paid only when its own row has a paid time', async () => {
    const out = await loadContactIpLog(seed(), { contactId: C1, studioIds: [S1] })
    const paid = Object.fromEntries(out.rows.map((r) => [r.id, r.paid]))
    expect(paid).toEqual({ r4: false, r3: true, r1: null })
  })

  it('hands back no browser string and no source pointer', async () => {
    const out = await loadContactIpLog(seed(), { contactId: C1, studioIds: [S1] })
    expect(Object.keys(out.rows[0]).sort()).toEqual(['action', 'created_at', 'detail', 'id', 'ip_address', 'location_id', 'paid'])
  })

  it('says so, with no rows, when the read fails', async () => {
    const db = createFakeDb({ tables: { contact_ip_log: [] }, errors: { contact_ip_log: { select: { message: 'boom' } } } })
    expect(await loadContactIpLog(db, { contactId: C1, studioIds: [S1] })).toEqual({ rows: [], error: true })
  })

  it('leaves a purchase unlabelled (never "paid") when its row could not be read', async () => {
    const db = createFakeDb({
      tables: { contact_ip_log: rows.map((r) => ({ ...r })), trial_purchases: [] },
      errors: { trial_purchases: { select: { message: 'boom' } } },
    })
    const out = await loadContactIpLog(db, { contactId: C1, studioIds: [S1] })
    expect(out.rows.find((r) => r.id === 'r3').paid).toBeNull()
  })
})

// The contact page's one call: the gate and the read together.
// One answer to "may this person be shown an address recorded at this studio",
// for every screen and file that carries one (the card, the export, and the
// consent history's own consent_log.ip_address).
describe('mayReadAddressesAt', () => {
  it('says yes to a master anywhere, and to an owner or manager at that studio', () => {
    expect(mayReadAddressesAt({ profileRole: 'master', rolesByLocation: {} }, S1)).toBe(true)
    expect(mayReadAddressesAt({ isMaster: true }, S2)).toBe(true)
    expect(mayReadAddressesAt({ rolesByLocation: { [S1]: 'owner' } }, S1)).toBe(true)
    expect(mayReadAddressesAt({ rolesByLocation: { [S1]: 'manager' } }, S1)).toBe(true)
  })

  it('says no to everyone else: staff, a head coach, a manager of another studio, nobody', () => {
    expect(mayReadAddressesAt({ rolesByLocation: { [S1]: 'staff' } }, S1)).toBe(false)
    expect(mayReadAddressesAt({ rolesByLocation: { [S1]: 'head_coach' } }, S1)).toBe(false)
    expect(mayReadAddressesAt({ rolesByLocation: { [S2]: 'manager', [S1]: 'staff' } }, S1)).toBe(false)
    expect(mayReadAddressesAt({ rolesByLocation: { [S1]: 'manager' } }, null)).toBe(false)
    expect(mayReadAddressesAt(null, S1)).toBe(false)
    expect(mayReadAddressesAt({}, S1)).toBe(false)
  })
})

describe('loadContactIpLogFor', () => {
  const seed = () => createFakeDb({
    tables: {
      contact_ip_log: [
        { id: 'r1', contact_id: C1, location_id: S1, action: 'lead_form', ip_address: IP, created_at: '2026-12-01T10:00:00Z' },
        { id: 'r2', contact_id: C1, location_id: S2, action: 'class_booking', ip_address: '198.51.100.24', created_at: '2026-12-02T10:00:00Z' },
      ],
    },
  })

  it('answers null, and reads nothing, for a viewer who is not an owner or manager anywhere', async () => {
    for (const user of [null, { rolesByLocation: {} }, { rolesByLocation: { [S1]: 'staff', [S2]: 'head_coach' } }]) {
      const db = seed()
      expect(await loadContactIpLogFor(db, user, C1)).toBeNull()
      expect(db.calls).toHaveLength(0)
    }
  })

  it('gives a manager only the rows recorded at their own studio, for a person at two', async () => {
    const out = await loadContactIpLogFor(seed(), { rolesByLocation: { [S1]: 'manager', [S2]: 'staff' } }, C1)
    expect(out.rows.map((r) => r.id)).toEqual(['r1'])
  })

  it('gives a master every row', async () => {
    const out = await loadContactIpLogFor(seed(), { profileRole: 'master', rolesByLocation: {} }, C1)
    expect(out.rows.map((r) => r.id)).toEqual(['r2', 'r1'])
  })

  it('gives an allowed viewer an empty card, not nothing, for a person with no rows', async () => {
    expect(await loadContactIpLogFor(seed(), { rolesByLocation: { [S1]: 'owner' } }, C2)).toEqual({ rows: [], error: false })
  })
})

// The subject-access export (src/lib/contact-export.js) holds the person's own
// data, so it carries their IP log too: behind the card's gate, every row and
// not only the latest 50, and never a silent hole.
describe('ipLogExportSection', () => {
  const seed = (extra = {}) => createFakeDb({
    tables: {
      contact_ip_log: [
        { id: 'r1', contact_id: C1, location_id: S1, action: 'lead_form', detail: null, ip_address: IP, user_agent: 'UA/1', source_type: null, source_id: null, created_at: '2026-12-01T10:00:00Z' },
        { id: 'r2', contact_id: C1, location_id: S2, action: 'purchase', detail: '14 day trial', ip_address: '198.51.100.24', user_agent: null, source_type: 'trial_purchase', source_id: P1, created_at: '2026-12-02T10:00:00Z' },
        { id: 'r3', contact_id: C2, location_id: S1, action: 'lead_form', detail: null, ip_address: '198.51.100.99', user_agent: null, source_type: null, source_id: null, created_at: '2026-12-03T10:00:00Z' },
      ],
    },
    ...extra,
  })

  it('is withheld, and reads nothing, when the person exporting is not an owner or manager', async () => {
    for (const user of [null, undefined, { rolesByLocation: { [S1]: 'head_coach', [S2]: 'staff' } }]) {
      const db = seed()
      expect(await ipLogExportSection(db, user, C1)).toEqual({ withheld: 'owner_or_manager_only' })
      expect(db.calls).toHaveLength(0)
    }
  })

  it('gives a master every row the person has, oldest first, in words, with the browser', async () => {
    const out = await ipLogExportSection(seed(), { profileRole: 'master', rolesByLocation: {} }, C1)
    expect(out).toEqual({
      count: 2,
      truncated: false,
      not_included_other_studios: 0,
      rows: [
        { created_at: '2026-12-01T10:00:00Z', action: 'lead_form', what: 'Submitted a lead form', detail: null, ip_address: IP, user_agent: 'UA/1', location_id: S1 },
        { created_at: '2026-12-02T10:00:00Z', action: 'purchase', what: 'Started checkout', detail: '14 day trial', ip_address: '198.51.100.24', user_agent: null, location_id: S2 },
      ],
    })
  })

  it('gives a manager their own studio\'s rows and says how many are held at other studios', async () => {
    const out = await ipLogExportSection(seed(), { rolesByLocation: { [S1]: 'manager', [S2]: 'staff' } }, C1)
    expect(out.rows.map((r) => r.ip_address)).toEqual([IP])
    expect(out).toMatchObject({ count: 1, truncated: false, not_included_other_studios: 1 })
  })

  it('says unavailable, never an empty list, when the log cannot be read', async () => {
    const db = seed({ errors: { contact_ip_log: { select: { message: 'boom' } } } })
    expect(await ipLogExportSection(db, { profileRole: 'master' }, C1)).toEqual({ error: 'unavailable' })
    expect(await ipLogExportSection({ from() { throw new Error('no client') } }, { profileRole: 'master' }, C1)).toEqual({ error: 'unavailable' })
  })

  it('reads past one page', async () => {
    const many = Array.from({ length: 1001 }, (_, i) => ({
      id: `m${String(i).padStart(4, '0')}`, contact_id: C1, location_id: S1, action: 'lead_form', detail: null, ip_address: IP, user_agent: null,
      source_type: null, source_id: null, created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
    }))
    const out = await ipLogExportSection(createFakeDb({ tables: { contact_ip_log: many } }), { profileRole: 'master' }, C1)
    expect(out.count).toBe(1001)
    expect(out.truncated).toBe(false)
  })
})

describe('ipLogLabel', () => {
  it('names the action', () => {
    expect(ipLogLabel({ action: 'lead_form', detail: null, paid: null })).toBe('Submitted a lead form')
  })

  it('adds the label the row carries', () => {
    expect(ipLogLabel({ action: 'event_entry', detail: 'Winter games', paid: null })).toBe('Submitted an event entry form: Winter games')
  })

  // These three are recorded when the form arrives and the person is known,
  // before the route decides (a full class, a used promo code, an entry already
  // made): the label says what the person did, never an outcome it cannot know.
  it('names every public form a person can send', () => {
    expect(IP_LOG_ACTIONS).toMatchObject({
      membership_form: 'Submitted a cancel or pause form',
      fee_appeal: 'Appealed a class fee',
      event_waitlist: 'Joined an event waitlist',
      booking_cancel: 'Cancelled a booking',
      booking_move: 'Moved a booking',
      entry_move: 'Submitted an event entry change',
      host_list_unsubscribe: 'Left a mailing list',
    })
  })

  it('calls a form a form, not its outcome', () => {
    expect(IP_LOG_ACTIONS.class_booking).toBe('Submitted a class booking form')
    expect(IP_LOG_ACTIONS.event_entry).toBe('Submitted an event entry form')
    expect(IP_LOG_ACTIONS.promo_claim).toBe('Submitted a promo claim form')
    for (const label of Object.values(IP_LOG_ACTIONS)) expect(label).not.toMatch(/^(Booked|Entered|Claimed)\b/)
  })

  it('says Paid for a purchase that was paid, Started checkout for one that was not', () => {
    expect(ipLogLabel({ action: 'purchase', detail: '14 day trial', paid: true })).toBe('Paid: 14 day trial')
    expect(ipLogLabel({ action: 'purchase', detail: '14 day trial', paid: false })).toBe('Started checkout: 14 day trial')
    expect(ipLogLabel({ action: 'purchase', detail: '14 day trial', paid: null })).toBe('Started checkout: 14 day trial')
  })

  it('falls back to the stored word for an action no longer on the list', () => {
    expect(ipLogLabel({ action: 'retired_action', detail: null, paid: null })).toBe('retired_action')
  })
})
