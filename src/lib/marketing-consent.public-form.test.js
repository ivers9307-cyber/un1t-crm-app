import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/postmark-suppressions', () => ({
  unsuppressAtPostmark: vi.fn(async () => ({ ok: 1, failed: [], skipped: [] })),
}))
vi.mock('@/lib/postmark-server-for-location', () => ({ serverTokenForLocation: vi.fn(async () => null) }))
vi.mock('./log.js', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import { applyFormMarketingConsent } from './marketing-consent'
import { applyOfferFormConsent } from './offer-form-consent'
import { protectedOptOutSources } from './consent-sources'
const { unsuppressAtPostmark } = await import('@/lib/postmark-suppressions')

// A public form finds its contact by the email typed into it. That proves
// nothing about who is typing, so a tick on such a form never overturns the
// person's OWN explicit opt-out: a channel that is off stays off while the
// consent history holds an opt-out from a protected source (an unsubscribe
// link, the preference centre, a WhatsApp STOP, staff, a spam report) with no
// opt-in after it. Every other "off" (a box left unticked, an import, a sync,
// a standing rule, no history at all) is switched on by a tick, as it always
// was.

const CONTACT = 'c0000000-0000-4000-8000-000000000001'
const STUDIO = 'a0000000-0000-4000-8000-000000000001'
const OTHER = 'a0000000-0000-4000-8000-000000000002'
const HOST = 'b0000000-0000-4000-8000-000000000001'
const CHANNELS = ['email_marketing', 'sms_marketing', 'whatsapp_marketing']
const all = (v) => Object.fromEntries(CHANNELS.map((c) => [c, v]))
const EMAIL_OFF = { email_marketing: false, sms_marketing: true, whatsapp_marketing: true }
const UNSUB_AT = '2026-01-05T10:00:00.000Z'
const JAN = '2026-01-05T10:00:00.000Z'
const FEB = '2026-02-05T10:00:00.000Z'
const MAR = '2026-03-05T10:00:00.000Z'

const logRows = (action, channels, source, at, extra = {}) =>
  [].concat(channels).map((channel) => ({ contact_id: CONTACT, channel, action, source, created_at: at, ...extra }))
const optOut = (channels, source, at, extra) => logRows('opt_out', channels, source, at, extra)
const optIn = (channels, source, at, extra) => logRows('opt_in', channels, source, at, extra)

function seed({ prefs = all(true), studioRow = null, otherRow = null, log = [], errors } = {}) {
  const location_prefs = []
  if (studioRow) location_prefs.push({ contact_id: CONTACT, location_id: STUDIO, source: 'waitlist_form', unsubscribed_at: UNSUB_AT, ...studioRow })
  if (otherRow) location_prefs.push({ contact_id: CONTACT, location_id: OTHER, source: 'waitlist_form', unsubscribed_at: null, ...otherRow })
  return createFakeDb({
    tables: {
      contacts: [{ id: CONTACT, email: 'c@example.test', location_id: STUDIO, glofox_membership_status: 'lead', email_status: 'active' }],
      contact_preferences: prefs ? [{ contact_id: CONTACT, ...prefs }] : [],
      contact_location_preferences: location_prefs,
      consent_log: log,
    },
    errors,
  })
}
const prefsOf = (db) => db.tables.contact_preferences.find((r) => r.contact_id === CONTACT)
const studioRowOf = (db, loc = STUDIO) => db.tables.contact_location_preferences.find((r) => r.contact_id === CONTACT && r.location_id === loc)
const writes = (db) => db.calls.filter((c) => c.op !== 'select').map((c) => `${c.table}.${c.op}`)
const reads = (db, table) => db.calls.filter((c) => c.op === 'select' && c.table === table).length
const tick = (db, source = 'event_form', extra = {}) =>
  applyFormMarketingConsent(db, { contactId: CONTACT, consent: true, source, ipAddress: '192.0.2.10', locationId: STUDIO, ...extra })

beforeEach(() => { unsuppressAtPostmark.mockClear() })

describe('a public form never overturns the person\'s own opt-out', () => {
  it('an unsubscribe, then a ticked form: nothing is written and no suppression is lifted', async () => {
    const db = seed({ prefs: EMAIL_OFF, studioRow: EMAIL_OFF, log: optOut('email_marketing', 'one_click_unsubscribe', JAN) })
    const out = await tick(db, 'waitlist_form')

    expect(out).toMatchObject({ ok: true, changed: [], held: ['email_marketing'] })
    expect(writes(db)).toEqual([])
    expect(prefsOf(db)).toMatchObject(EMAIL_OFF)
    expect(studioRowOf(db)).toMatchObject({ ...EMAIL_OFF, source: 'waitlist_form', unsubscribed_at: UNSUB_AT })
    expect(db.tables.consent_log).toHaveLength(1)
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
    expect(db.tables.contacts[0].email_status).toBe('active')
  })

  it.each(protectedOptOutSources())('an opt-out recorded as %s holds every channel it names', async (source) => {
    const db = seed({ prefs: all(false), studioRow: all(false), log: optOut(CHANNELS, source, JAN) })
    const out = await tick(db)

    expect(out.changed).toEqual([])
    expect([...out.held].sort()).toEqual([...CHANNELS].sort())
    expect(writes(db)).toEqual([])
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
  })

  it('an opt-in from before the opt-out does not lift it', async () => {
    const db = seed({
      prefs: EMAIL_OFF,
      log: [...optIn('email_marketing', 'event_form', '2025-06-01T09:00:00.000Z'), ...optOut('email_marketing', 'preference_centre', JAN)],
    })
    const out = await tick(db, 'event_form', { locationId: null })

    expect(out.held).toEqual(['email_marketing'])
    expect(writes(db)).toEqual([])
  })

  it('a later opt-in that was not the person\'s own act does not lift it: a sync, an import, another typed form', async () => {
    for (const source of ['un1t_online_sync', 'glofox_sync', 'bulk_import', 'event_form', 'paid_trial']) {
      const db = seed({
        prefs: EMAIL_OFF,
        log: [...optOut('email_marketing', 'one_click_unsubscribe', JAN), ...optIn('email_marketing', source, FEB, { location_id: OTHER })],
      })
      const out = await tick(db, 'event_form', { locationId: null })

      expect(out.held, source).toEqual(['email_marketing'])
      expect(writes(db), source).toEqual([])
    }
  })

  it('the person\'s own later re-subscribe lifts it: the preference centre, a keyword, staff', async () => {
    for (const source of ['preference_centre', 'whatsapp_keyword', 'admin_panel', 'staff_studio']) {
      const db = seed({
        prefs: EMAIL_OFF,
        log: [...optOut('email_marketing', 'one_click_unsubscribe', JAN), ...optIn('email_marketing', source, FEB)],
      })
      const out = await tick(db, 'event_form', { locationId: null })

      expect(out.held, source).toEqual([])
      expect(prefsOf(db), source).toMatchObject(all(true))
    }
  })

  it('finds the opt-out behind any number of later machine-written rows', async () => {
    const machine = Array.from({ length: 40 }, (_, i) =>
      optOut(CHANNELS, 'auto_classpass', `2026-02-${String((i % 28) + 1).padStart(2, '0')}T08:00:00.000Z`)).flat()
    const db = seed({ prefs: all(false), log: [...optOut('email_marketing', 'one_click_unsubscribe', JAN), ...machine] })
    const out = await tick(db, 'event_form', { locationId: null })

    // Email is the person's own choice; the ClassPass rule's SMS and WhatsApp are not.
    expect(out.held).toEqual(['email_marketing'])
    expect([...out.changed].sort()).toEqual(['sms_marketing', 'whatsapp_marketing'])
    expect(prefsOf(db)).toMatchObject({ email_marketing: false, sms_marketing: true, whatsapp_marketing: true })
  })

  it('reads an opt-out stored in the older spelling of the action', async () => {
    const db = seed({
      prefs: { email_marketing: true, sms_marketing: true, whatsapp_marketing: false },
      log: logRows('opted_out', 'whatsapp_marketing', 'whatsapp_keyword', JAN),
    })
    const out = await tick(db, 'event_form', { locationId: null })

    expect(out.held).toEqual(['whatsapp_marketing'])
    expect(writes(db)).toEqual([])
  })

  it('an opt-out made at one studio holds the channel where it is off at another', async () => {
    const db = seed({
      prefs: all(true),
      otherRow: EMAIL_OFF,
      studioRow: { ...all(false), source: 'corp_promo' },
      log: [
        ...optOut('email_marketing', 'one_click_unsubscribe', JAN, { location_id: OTHER }),
        ...optOut(CHANNELS, 'corp_promo', FEB, { location_id: STUDIO }),
      ],
    })
    const out = await tick(db, 'booking_form')

    expect(out).toMatchObject({ changed: [], held: ['email_marketing'] })
    // The two channels the unticked form switched off come back on; email does not.
    expect(studioRowOf(db)).toMatchObject({ ...EMAIL_OFF, unsubscribed_at: UNSUB_AT })
    expect(studioRowOf(db, OTHER)).toMatchObject(EMAIL_OFF)
    expect(prefsOf(db)).toMatchObject(all(true))
    expect(db.tables.consent_log).toHaveLength(4)
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
  })

  it('with email held and WhatsApp not, writes only WhatsApp', async () => {
    const mixed = { email_marketing: false, sms_marketing: true, whatsapp_marketing: false }
    const db = seed({
      prefs: mixed,
      studioRow: mixed,
      log: [...optOut('email_marketing', 'preference_centre', JAN), ...optOut('whatsapp_marketing', 'bulk_import', JAN)],
    })
    const out = await tick(db)

    expect(out).toMatchObject({ ok: true, changed: ['whatsapp_marketing'], held: ['email_marketing'] })
    expect(prefsOf(db)).toMatchObject(EMAIL_OFF)
    expect(studioRowOf(db)).toMatchObject({ ...EMAIL_OFF, unsubscribed_at: UNSUB_AT })
    const added = db.tables.consent_log.slice(2)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ channel: 'whatsapp_marketing', action: 'opt_in', source: 'event_form', location_id: STUDIO })
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
  })

  it('a first row at the form\'s studio starts with the held channel off', async () => {
    const db = seed({ prefs: EMAIL_OFF, log: optOut('email_marketing', 'preference_centre', JAN) })
    await tick(db)

    expect(prefsOf(db)).toMatchObject(EMAIL_OFF)
    expect(studioRowOf(db)).toMatchObject({ ...EMAIL_OFF, source: 'event_form' })
    expect(studioRowOf(db).unsubscribed_at).toBeTruthy()
    expect(db.tables.consent_log).toHaveLength(1)
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
  })

  it('never turns a studio row that is on back off because the organisation row is off', async () => {
    const db = seed({
      prefs: all(false),
      studioRow: { ...all(true), unsubscribed_at: null },
      log: optOut(CHANNELS, 'preference_centre', JAN),
    })
    await tick(db)

    expect(studioRowOf(db)).toMatchObject(all(true))
    expect(prefsOf(db)).toMatchObject(all(false))
  })

  it('a form with no studio (a host list) does not re-subscribe either', async () => {
    const db = seed({ prefs: all(false), log: optOut(CHANNELS, 'admin_panel', JAN) })
    await applyFormMarketingConsent(db, { contactId: CONTACT, consent: true, source: 'host_mailing_list' })

    expect(writes(db)).toEqual([])
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
  })

  it('the optional-box forms follow the same rule when the box is ticked', async () => {
    const db = seed({ prefs: all(false), studioRow: all(false), log: optOut(CHANNELS, 'staff_studio', JAN, { location_id: STUDIO }) })
    await applyOfferFormConsent(db, { contactId: CONTACT, created: false, consent: true, source: 'embed_form', locationId: STUDIO })

    expect(writes(db)).toEqual([])
  })

  it('writes nothing when the consent history cannot be read', async () => {
    const db = seed({ prefs: all(false), studioRow: all(false), errors: { consent_log: { select: { message: 'read failed' } } } })
    const out = await tick(db)

    expect(out).toMatchObject({ ok: false, changed: [] })
    expect(writes(db)).toEqual([])
    expect(unsuppressAtPostmark).not.toHaveBeenCalled()
  })

  it('writes nothing when the recorded choice cannot be read', async () => {
    const db = seed({ prefs: all(true), errors: { contact_location_preferences: { select: { message: 'read failed' } } } })
    const out = await tick(db)

    expect(out.ok).toBe(false)
    expect(writes(db)).toEqual([])
  })
})

describe('an "off" the person did not choose is switched on by a tick, as before', () => {
  it.each([
    ['a bulk import', optOut(CHANNELS, 'bulk_import', JAN)],
    ['an older import', optOut(CHANNELS, 'import', JAN)],
    ['a form whose box was left unticked', optOut(CHANNELS, 'event_form', JAN, { location_id: STUDIO })],
    ['the ClassPass rule, for someone no longer on ClassPass', optOut(CHANNELS, 'auto_classpass', JAN)],
    ['a hard bounce', optOut('email_marketing', 'postmark_hard_bounce', JAN)],
    ['a source nobody has registered', optOut(CHANNELS, 'some_future_import_2027', JAN)],
    ['nothing in the consent history at all', []],
  ])('off because of %s', async (_why, log) => {
    const db = seed({ prefs: all(false), studioRow: all(false), log })
    const out = await tick(db)

    expect(out.ok).toBe(true)
    expect([...out.changed].sort()).toEqual([...CHANNELS].sort())
    expect(out.held).toEqual([])
    expect(prefsOf(db)).toMatchObject(all(true))
    expect(studioRowOf(db)).toMatchObject({ ...all(true), source: 'event_form', unsubscribed_at: null })
    const added = db.tables.consent_log.slice(log.length)
    expect(added).toHaveLength(3)
    for (const row of added) expect(row).toMatchObject({ contact_id: CONTACT, action: 'opt_in', source: 'event_form', location_id: STUDIO })
    expect(unsuppressAtPostmark).toHaveBeenCalledWith('c@example.test', { serverToken: null })
  })

  it('an explicit opt-out, a later opt-in, then a form left unticked', async () => {
    const db = seed({
      prefs: all(false),
      studioRow: all(false),
      log: [
        ...optOut('email_marketing', 'one_click_unsubscribe', JAN),
        ...optIn('email_marketing', 'admin_panel', FEB),
        ...optOut(CHANNELS, 'event_form', MAR, { location_id: STUDIO }),
      ],
    })
    const out = await tick(db)

    expect(out.held).toEqual([])
    expect(prefsOf(db)).toMatchObject(all(true))
    expect(studioRowOf(db)).toMatchObject({ ...all(true), unsubscribed_at: null })
    expect(unsuppressAtPostmark).toHaveBeenCalledTimes(1)
  })

  it('a host\'s own mailing list is a separate matter: its rows hold nothing', async () => {
    const db = seed({
      prefs: all(false),
      studioRow: all(false),
      log: [
        ...optOut('email_marketing', 'postmark_one_click_unsubscribe', JAN, { host_id: HOST }),
        ...optOut('host_email_marketing', 'host_unsubscribe_page', JAN, { host_id: HOST }),
      ],
    })
    const out = await tick(db)

    expect(out.held).toEqual([])
    expect(prefsOf(db)).toMatchObject(all(true))
  })
})

describe('a host\'s list never lifts an opt-out either', () => {
  it('a host opt-in after the person\'s unsubscribe leaves the channel held', async () => {
    const db = seed({
      prefs: EMAIL_OFF,
      log: [...optOut('email_marketing', 'one_click_unsubscribe', JAN), ...optIn('email_marketing', 'host_resubscribe', FEB, { host_id: HOST })],
    })
    const out = await tick(db, 'event_form', { locationId: null })

    expect(out.held).toEqual(['email_marketing'])
    expect(writes(db)).toEqual([])
  })
})

describe('what a public form still does', () => {
  it('a contact with nothing switched off joins the studio list without the history being read', async () => {
    const db = seed({ prefs: all(true) })
    const out = await tick(db, 'waitlist_form')

    expect(out).toMatchObject({ ok: true, changed: [], held: [] })
    expect(studioRowOf(db)).toMatchObject({ ...all(true), source: 'waitlist_form', unsubscribed_at: null })
    expect(reads(db, 'consent_log')).toBe(0)
  })

  it('a contact with no preference row at all joins as before', async () => {
    const db = seed({ prefs: null })
    await tick(db, 'waitlist_form')

    expect(studioRowOf(db)).toMatchObject(all(true))
    expect(reads(db, 'consent_log')).toBe(0)
  })

  it('a channel that was never decided (NULL) is switched on and logged, as before', async () => {
    const db = seed({ prefs: { email_marketing: null, sms_marketing: true, whatsapp_marketing: null } })
    const out = await tick(db)

    expect(out.changed.sort()).toEqual(['email_marketing', 'whatsapp_marketing'])
    expect(prefsOf(db)).toMatchObject(all(true))
    expect(db.tables.consent_log.map((r) => r.action)).toEqual(['opt_in', 'opt_in'])
    expect(reads(db, 'consent_log')).toBe(0)
  })

  it('an opt-out is still recorded organisation wide and at the studio', async () => {
    const db = seed({ prefs: all(true), studioRow: { ...all(true), unsubscribed_at: null } })
    const out = await applyFormMarketingConsent(db, { contactId: CONTACT, consent: false, source: 'event_form', locationId: STUDIO })

    expect(out.changed).toHaveLength(3)
    expect(prefsOf(db)).toMatchObject(all(false))
    expect(studioRowOf(db)).toMatchObject(all(false))
    expect(db.tables.consent_log.every((r) => r.action === 'opt_out')).toBe(true)
    expect(reads(db, 'consent_log')).toBe(0)
  })

  it('a caller that has proof of who the person is can still re-subscribe them', async () => {
    const db = seed({ prefs: all(false), studioRow: all(false), log: optOut(CHANNELS, 'one_click_unsubscribe', JAN) })
    const out = await tick(db, 'whatsapp_flow', { identityVerified: true })

    expect(out.changed).toHaveLength(3)
    expect(prefsOf(db)).toMatchObject(all(true))
    expect(studioRowOf(db)).toMatchObject({ ...all(true), unsubscribed_at: null })
    expect(db.tables.consent_log).toHaveLength(6)
    expect(unsuppressAtPostmark).toHaveBeenCalledWith('c@example.test', { serverToken: null })
    expect(reads(db, 'consent_log')).toBe(0)
  })
})

// The proof is a property of the caller, so it is pinned here: a route under
// /api/public (and every other lib caller) must never claim it. The WhatsApp
// Flow is the one caller that has it: the Flow is completed from the contact's
// own WhatsApp account.
describe('who may claim a verified identity', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const files = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(js|jsx)$/.test(name) && !/\.test\.jsx?$/.test(name)) files.push(p)
    }
  }
  walk(root)

  it('only the WhatsApp Flow completion passes identityVerified', () => {
    const claimers = files
      .filter((f) => /identityVerified\s*:/.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f))
    expect(claimers).toEqual(['lib/whatsapp-flow/completion.js'])
  })
})
