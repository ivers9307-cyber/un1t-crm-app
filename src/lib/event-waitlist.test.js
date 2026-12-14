// EVENT-WAITLIST.1 — the waitlist lib: room arithmetic, join (upsert, rejoin,
// host contacts, consent), the offer round (24 h rule, expiry, email +
// WhatsApp legs, stamping after the send, one failure never stops a round)
// and the claim. Fictional values only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb, eqOf } from './event-waitlist.test-helpers'

// Partial: event-email's merge tags need postmark's real applyMergeTags.
vi.mock('./postmark', async (importOriginal) => ({ ...(await importOriginal()), sendTransactionalEmail: vi.fn(async () => ({ ok: true })) }))
vi.mock('./transactional-consent', async (importOriginal) => ({ ...(await importOriginal()), checkTransactionalConsent: vi.fn(async () => ({ allowed: true })) }))
vi.mock('./event-comms-location', () => ({
  resolveEventCommsLocation: vi.fn(async () => ({ id: 'L-comms' })),
  pickAudienceVenueName: ({ venueName, eventLocation }) => venueName || eventLocation?.name || '',
}))
vi.mock('./app-url', () => ({ getAppUrl: () => 'https://crm.test' }))
// W1.L3b — the claim link's host is the event location's tenant host; defaults
// to the CRM host so the pre-existing 'https://crm.test' assertions hold.
vi.mock('./tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://crm.test') }))
vi.mock('./automations/booking-whatsapp-confirm', () => ({ maybeSendBookingWhatsappConfirm: vi.fn(async () => ({ sent: true })) }))
vi.mock('./race-contact-linking', () => ({ findOrCreateRaceContact: vi.fn(async () => 'c1') }))
vi.mock('./host-events', () => ({ resolveMasterLocationId: vi.fn(async () => 'L-master') }))
vi.mock('./marketing-consent', () => ({ applyFormMarketingConsent: vi.fn(async () => ({ ok: true })) }))
vi.mock('./log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))

const { sendTransactionalEmail } = await import('./postmark')
const { checkTransactionalConsent } = await import('./transactional-consent')
const { maybeSendBookingWhatsappConfirm } = await import('./automations/booking-whatsapp-confirm')
const { findOrCreateRaceContact } = await import('./race-contact-linking')
const { applyFormMarketingConsent } = await import('./marketing-consent')
const { logError, logWarn } = await import('./log')
const { resolveEventCommsLocation } = await import('./event-comms-location')
const { WhatsAppNumberMissingError } = await import('./whatsapp-number-missing')
const { resolveCustomerBaseUrl } = await import('./tenant-host')
const {
  eventHasRoom, isOfferDue, registrationWindowOpen, joinWaitlist, runWaitlistOffers,
  claimWaitlistOnRegistration, claimWaitlistByEmail, sendWaitlistOffer, buildWaitlistJoinedEmail, claimFellThrough,
  offerWaitlistRow,
} = await import('./event-waitlist.js')
const { signWaitlistClaimToken, verifyWaitlistClaimToken } = await import('./event-waitlist-tokens.js')

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-secret'

const NOW = Date.parse('2026-10-09T12:00:00Z')
const HOUR = 3600 * 1000
const RACE = {
  id: 'e1', name: 'Hatch Relay', slug: 'hatch-oct18-1100', kind: 'race', race_date: '2026-10-18', capacity_mode: 'teams',
  active: true, status: 'published', location_id: 'L1', host_id: null, sending_location_id: null,
  registration_opens_at: null, registration_closes_at: null, venue_name: 'Hatch St', accent_hex: null, hero_image_url: null,
  waitlist_email_subject: null, waitlist_email_intro: null,
  locations: { id: 'L1', name: 'UN1T Hatch', is_host_anchor: false, organization_id: 'o1' },
  waves: [{ id: 'w1', capacity: 1 }, { id: 'w2', capacity: 1 }],
}
const ROW = { id: 'wl1', race_event_id: 'e1', location_id: 'L1', contact_id: 'c1', name: 'Ann Example', email: 'ann@example.test',
  phone: '+353870000000', headcount: 1, status: 'waiting', source: 'public', last_offered_at: null, offer_count: 0 }
const confirmed = (wave, size = 1) => ({ wave_id: wave, status: 'confirmed', team: { size } })

beforeEach(() => {
  vi.clearAllMocks()
  checkTransactionalConsent.mockResolvedValue({ allowed: true })
  maybeSendBookingWhatsappConfirm.mockResolvedValue({ sent: true })
  findOrCreateRaceContact.mockResolvedValue('c1')
})

describe('eventHasRoom (the public route arithmetic, confirmed-only)', () => {
  it('room when any wave has room, none when every capped wave is full', () => {
    expect(eventHasRoom(RACE, [confirmed('w1')])).toBe(true)
    expect(eventHasRoom(RACE, [confirmed('w1'), confirmed('w2')])).toBe(false)
  })
  it('an uncapped wave, or no waves at all, is never full', () => {
    expect(eventHasRoom({ ...RACE, waves: [{ id: 'w1', capacity: 1 }, { id: 'w3', capacity: null }] }, [confirmed('w1')])).toBe(true)
    expect(eventHasRoom({ ...RACE, waves: [] }, [])).toBe(true)
  })
  // ENTRYPOLICY.1 — an unpaid entry holds its place for the event's
  // unpaid_hold_hours (default 48 h) and then stops counting; the row stays.
  it('a fresh unpaid entry holds its place; a lapsed one does not; a confirmed one always does', () => {
    const fresh = { wave_id: 'w2', status: 'pending_payment', registered_at: new Date(NOW - HOUR).toISOString(), team: { size: 1 } }
    const lapsed = { wave_id: 'w2', status: 'pending_payment', registered_at: new Date(NOW - 49 * HOUR).toISOString(), team: { size: 1 } }
    expect(eventHasRoom(RACE, [confirmed('w1'), fresh], NOW)).toBe(false)
    expect(eventHasRoom(RACE, [confirmed('w1'), lapsed], NOW)).toBe(true)
    expect(eventHasRoom({ ...RACE, entry_policy: { unpaid_hold_hours: 72 } }, [confirmed('w1'), lapsed], NOW)).toBe(false)
    expect(eventHasRoom(RACE, [confirmed('w1'), { ...confirmed('w2'), registered_at: '2020-01-01T00:00:00Z' }], NOW)).toBe(false)
  })
  it('cancelled, no_show and placed rows never take a place', () => {
    for (const status of ['cancelled', 'no_show', 'placed']) {
      expect(eventHasRoom(RACE, [confirmed('w1'), { wave_id: 'w2', status, registered_at: new Date(NOW).toISOString(), team: { size: 1 } }], NOW)).toBe(true)
    }
  })
  it('people mode counts heads: room for one more person', () => {
    const ev = { ...RACE, capacity_mode: 'people', waves: [{ id: 'w1', capacity: 4 }] }
    expect(eventHasRoom(ev, [confirmed('w1', 3)])).toBe(true)
    expect(eventHasRoom(ev, [confirmed('w1', 4)])).toBe(false)
  })
})

describe('isOfferDue and registrationWindowOpen', () => {
  it('due when never offered or offered 24 h ago; not when offered within 24 h or off the list', () => {
    expect(isOfferDue(ROW, NOW)).toBe(true)
    expect(isOfferDue({ ...ROW, status: 'offered', last_offered_at: new Date(NOW - 23 * HOUR).toISOString() }, NOW)).toBe(false)
    expect(isOfferDue({ ...ROW, status: 'offered', last_offered_at: new Date(NOW - 24 * HOUR).toISOString() }, NOW)).toBe(true)
    expect(isOfferDue({ ...ROW, status: 'removed' }, NOW)).toBe(false)
    expect(isOfferDue({ ...ROW, status: 'claimed' }, NOW)).toBe(false)
  })
  it('window: closed before opens_at and after closes_at', () => {
    expect(registrationWindowOpen(RACE, NOW)).toBe(true)
    expect(registrationWindowOpen({ ...RACE, registration_opens_at: '2026-10-10T00:00:00Z' }, NOW)).toBe(false)
    expect(registrationWindowOpen({ ...RACE, registration_closes_at: '2026-10-08T00:00:00Z' }, NOW)).toBe(false)
  })
})

describe('joinWaitlist', () => {
  function joinDb({ existing = null, insertError = null, updateError = null, host = null } = {}) {
    return fakeDb((q) => {
      if (q.table === 'event_hosts') return { data: host, error: null }
      if (q.table !== 'event_waitlist') return { data: null, error: null }
      if (q.action === 'insert') return insertError ? { data: null, error: insertError } : { data: { ...ROW, ...q.payload, id: 'wl-new' }, error: null }
      if (q.action === 'update') return updateError ? { data: null, error: updateError } : { data: { ...existing, ...q.payload }, error: null }
      return { data: existing, error: null }
    })
  }

  it('creates a waiting row keyed on the lower-cased email, links the contact, sends the joined email', async () => {
    const db = joinDb()
    const r = await joinWaitlist(db, { race: RACE, name: ' Ann Example ', email: ' Ann@Example.TEST ', phone: '0870000000', headcount: 2, consent: true, ip: '1.2.3.4' })
    expect(r.created).toBe(true)
    // IPLOG.1: the answer names the contact and their studio, for the route's IP log.
    expect(r).toMatchObject({ contactId: 'c1', contactLocationId: 'L1' })
    const ins = db.queries.find((q) => q.action === 'insert')
    expect(ins.payload).toMatchObject({ race_event_id: 'e1', location_id: 'L1', email: 'ann@example.test', name: 'Ann Example', phone: '0870000000', headcount: 2, contact_id: 'c1', marketing_consent: true, source: 'public' })
    expect(findOrCreateRaceContact).toHaveBeenCalledWith(expect.objectContaining({ locationId: 'L1', email: 'ann@example.test', insertFields: {} }))
    expect(applyFormMarketingConsent).toHaveBeenCalledWith(db, expect.objectContaining({ contactId: 'c1', consent: true, source: 'event_form', ipAddress: '1.2.3.4' }))
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
    const mail = sendTransactionalEmail.mock.calls[0][0]
    expect(mail).toMatchObject({ to: 'ann@example.test', subject: "You're on the waitlist for Hatch Relay", tag: 'event-waitlist-joined', locationId: 'L-comms' })
  })

  it('a host event places the contact at the org master, exempt from automations (the register route\'s flags)', async () => {
    const db = joinDb({ host: { id: 'h1', organization_id: 'o1', anchor_location_id: 'L-anchor' } })
    const r = await joinWaitlist(db, { race: { ...RACE, host_id: 'h1' }, name: 'Ann', email: 'ann@example.test' })
    expect(findOrCreateRaceContact).toHaveBeenCalledWith(expect.objectContaining({ locationId: 'L-master', insertFields: { automations_exempt: true } }))
    expect(r).toMatchObject({ contactId: 'c1', contactLocationId: 'L-master' })
  })

  it('no consent answer means no consent write', async () => {
    await joinWaitlist(joinDb(), { race: RACE, name: 'Ann', email: 'ann@example.test' })
    expect(applyFormMarketingConsent).not.toHaveBeenCalled()
  })

  it('a row still on the list is refreshed in place: status, offer timing, name and phone kept, no second email', async () => {
    const existing = { ...ROW, status: 'offered', last_offered_at: '2026-10-09T10:00:00Z' }
    const db = joinDb({ existing })
    const r = await joinWaitlist(db, { race: RACE, name: 'Someone Else', email: 'ann@example.test', phone: '0861111111', headcount: 3 })
    expect(r).toMatchObject({ created: false, rejoined: false })
    const upd = db.queries.find((q) => q.action === 'update')
    expect(upd.payload).not.toHaveProperty('status')
    expect(upd.payload).not.toHaveProperty('last_offered_at')
    expect(upd.payload).not.toHaveProperty('name')
    expect(upd.payload).not.toHaveProperty('phone')
    expect(upd.payload).toMatchObject({ headcount: 3 })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('a row still on the list with no phone gets the phone filled', async () => {
    const db = joinDb({ existing: { ...ROW, phone: null } })
    await joinWaitlist(db, { race: RACE, name: 'Ann', email: 'ann@example.test', phone: '0861111111' })
    expect(db.queries.find((q) => q.action === 'update').payload.phone).toBe('0861111111')
  })

  it.each(['removed', 'expired', 'claimed'])('a %s row that joins again is reset to waiting with fresh details, and told', async (status) => {
    const db = joinDb({ existing: { ...ROW, status, last_offered_at: '2026-10-01T10:00:00Z', removed_by_name: 'Staff' } })
    const r = await joinWaitlist(db, { race: RACE, name: 'Ann New', email: 'ann@example.test' })
    expect(db.queries.find((q) => q.action === 'update').payload.name).toBe('Ann New')
    expect(r.rejoined).toBe(true)
    const upd = db.queries.find((q) => q.action === 'update')
    expect(upd.payload).toMatchObject({ status: 'waiting', last_offered_at: null, removed_by_name: null })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
  })

  it('a double submit that loses the unique-key race is treated as the existing row', async () => {
    let reads = 0
    const db = fakeDb((q) => {
      if (q.action === 'insert') return { data: null, error: { code: '23505', message: 'duplicate key' } }
      if (q.action === 'update') return { data: { ...ROW, ...q.payload }, error: null }
      reads += 1
      return { data: reads === 1 ? null : ROW, error: null }
    })
    const r = await joinWaitlist(db, { race: RACE, name: 'Ann', email: 'ann@example.test' })
    expect(r.row.id).toBe('wl1')
    expect(r.created).toBe(false)
  })

  it('a failed write is an error, not a success', async () => {
    const r = await joinWaitlist(joinDb({ insertError: { code: '500', message: 'boom' } }), { race: RACE, name: 'Ann', email: 'ann@example.test' })
    expect(r).toEqual({ error: 'write_failed' })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('a joined email the consent gate refuses is skipped, never thrown', async () => {
    checkTransactionalConsent.mockResolvedValue({ allowed: false, reason: 'email_status=bounced' })
    const r = await joinWaitlist(joinDb(), { race: RACE, name: 'Ann', email: 'ann@example.test' })
    expect(r.created).toBe(true)
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('joined email copy is plain: no em-dash, no count, no capacity', () => {
    const { subject, htmlBody } = buildWaitlistJoinedEmail({ eventName: 'Hatch Relay', dateLabel: 'Sunday 18 October', locationName: 'Hatch St', firstName: 'Ann' })
    expect(subject + htmlBody).not.toMatch(/—/)
    expect(htmlBody).toMatch(/first to book gets it/)
  })
})

describe('sendWaitlistOffer', () => {
  // W1.L3b — the claim link (email + the WhatsApp body param) is minted on the
  // EVENT LOCATION's tenant host, so a second gym's waitlist never sees crm.repset.ie.
  it("W1.L3b — the claim link in both legs is on the event location's tenant host", async () => {
    resolveCustomerBaseUrl.mockResolvedValueOnce('https://gym-a.repset.ie')
    const db = offerDb()
    const res = await sendWaitlistOffer(db, { race: RACE, row: ROW, now: NOW })
    expect(res).toEqual({ email: 'sent', whatsapp: 'sent' })
    expect(resolveCustomerBaseUrl).toHaveBeenCalledWith(db, 'L1')
    const mail = sendTransactionalEmail.mock.calls[0][0]
    const link = mail.htmlBody.match(/href="(https:\/\/gym-a\.repset\.ie\/event\/hatch-oct18-1100\?wl=[^"]+)"/)[1]
    const token = decodeURIComponent(new URL(link.replaceAll('&amp;', '&')).searchParams.get('wl'))
    expect(verifyWaitlistClaimToken(token, 'test-secret', { now: NOW })).toEqual({ waitlistId: 'wl1' })
    expect(mail.htmlBody).not.toContain('crm.test')
    expect(maybeSendBookingWhatsappConfirm.mock.calls[0][0].bodyParams[2]).toMatch(/^https:\/\/gym-a\.repset\.ie\/event\/hatch-oct18-1100\?wl=/)
  })
  const offerDb = (contact = { id: 'c1', first_name: 'Ann', name: 'Ann Example', wa_phone: null, wa_status: null, contact_preferences: null }, numbers = [{ location_id: 'L1' }]) =>
    fakeDb((q) => {
      if (q.table === 'contacts') return { data: contact, error: null }
      if (q.table === 'location_whatsapp_numbers') return numbers instanceof Error ? { data: null, error: { message: numbers.message } } : { data: numbers, error: null }
      return { data: null, error: null }
    })

  it('emails the claim link (administrative, recoverable) and WhatsApps on the offer template with name, event, link', async () => {
    const res = await sendWaitlistOffer(offerDb(), { race: RACE, row: ROW, now: NOW })
    expect(res).toEqual({ email: 'sent', whatsapp: 'sent' })
    expect(checkTransactionalConsent).toHaveBeenCalledWith(expect.objectContaining({ channel: 'email' }))
    expect(checkTransactionalConsent.mock.calls[0][0].unrecoverable).toBeUndefined()
    const mail = sendTransactionalEmail.mock.calls[0][0]
    expect(mail.subject).toBe('A spot opened up for Hatch Relay')
    expect(mail.tag).toBe('event-waitlist-offer')
    const link = mail.htmlBody.match(/href="(https:\/\/crm\.test\/event\/hatch-oct18-1100\?wl=[^"]+)"/)[1]
    const token = decodeURIComponent(new URL(link.replaceAll('&amp;', '&')).searchParams.get('wl'))
    expect(verifyWaitlistClaimToken(token, 'test-secret', { now: NOW })).toEqual({ waitlistId: 'wl1' })
    const wa = maybeSendBookingWhatsappConfirm.mock.calls[0][0]
    // WAORGNUMBER.2 (R5): names the purpose, so the studio's own template is used.
    expect(wa).toMatchObject({ locationId: 'L1', purpose: 'event_waitlist_offer' })
    expect(wa.contact.phone).toBe('+353870000000')
    expect(wa.bodyParams[0]).toBe('Ann')
    expect(wa.bodyParams[1]).toBe('Hatch Relay')
    expect(wa.bodyParams[2]).toMatch(/^https:\/\/crm\.test\/event\/hatch-oct18-1100\?wl=/)
  })

  it('operator copy is used, with {{claim_url}} merged and escaped', async () => {
    const race = { ...RACE, waitlist_email_subject: 'Room at {{event_name}}', waitlist_email_intro: 'Grab it: {{claim_url}} <b>now</b>' }
    await sendWaitlistOffer(offerDb(), { race, row: ROW, now: NOW })
    const mail = sendTransactionalEmail.mock.calls[0][0]
    expect(mail.subject).toBe('Room at Hatch Relay')
    expect(mail.htmlBody).toMatch(/Grab it: https:\/\/crm\.test\/event\/hatch-oct18-1100\?wl=/)
    expect(mail.htmlBody).toMatch(/&lt;b&gt;now&lt;\/b&gt;/)
  })

  it('no phone: email only; WhatsApp-suppressed contact: no WhatsApp', async () => {
    expect(await sendWaitlistOffer(offerDb(), { race: RACE, row: { ...ROW, phone: null }, now: NOW })).toEqual({ email: 'sent', whatsapp: 'skipped:no_phone' })
    const res = await sendWaitlistOffer(offerDb({ id: 'c1', wa_status: 'opted_out' }), { race: RACE, row: ROW, now: NOW })
    expect(res.whatsapp).toBe('skipped:wa_status=opted_out')
    const res2 = await sendWaitlistOffer(offerDb({ id: 'c1', wa_status: null, contact_preferences: { whatsapp_administrative: false } }), { race: RACE, row: ROW, now: NOW })
    expect(res2.whatsapp).toBe('skipped:opted_out_administrative_whatsapp')
  })

  it('no approved template (or a studio with no number) is a quiet skip', async () => {
    maybeSendBookingWhatsappConfirm.mockResolvedValue({ sent: false, reason: 'template_not_found' })
    expect((await sendWaitlistOffer(offerDb(), { race: RACE, row: ROW, now: NOW })).whatsapp).toBe('skipped:template_not_found')
  })

  it('a studio with no active WhatsApp number is a quiet skip (no_number), never a send', async () => {
    const res = await sendWaitlistOffer(offerDb(undefined, []), { race: RACE, row: ROW, now: NOW })
    expect(res).toEqual({ email: 'sent', whatsapp: 'skipped:no_number' })
    expect(maybeSendBookingWhatsappConfirm).not.toHaveBeenCalled()
  })

  // WAORGNUMBER.1 — "has WhatsApp" is a number switched on at the event's
  // studio (location_whatsapp_numbers), whatever that number's home studio.
  it('asks the link table about the event studio, never whatsapp_numbers', async () => {
    const db = offerDb()
    await sendWaitlistOffer(db, { race: RACE, row: ROW, now: NOW })
    const reads = db.queries.filter((q) => q.table === 'location_whatsapp_numbers')
    expect(reads).toHaveLength(1)
    expect(reads[0].ops).toContainEqual(['in', 'location_id', ['L1']])
    expect(reads[0].ops).toContainEqual(['eq', 'whatsapp_numbers.is_active', true])
    expect(db.queries.some((q) => q.table === 'whatsapp_numbers')).toBe(false)
  })

  it('a failed number read is failed (logged), never a send and never no_number', async () => {
    const res = await sendWaitlistOffer(offerDb(undefined, new Error('boom')), { race: RACE, row: ROW, now: NOW })
    expect(res).toEqual({ email: 'sent', whatsapp: 'failed' })
    expect(logWarn).toHaveBeenCalledWith('event-waitlist', expect.stringContaining('WhatsApp number read failed'), expect.objectContaining({ waitlistId: 'wl1' }))
    expect(maybeSendBookingWhatsappConfirm).not.toHaveBeenCalled()
  })

  it('a WhatsAppNumberMissingError that escapes is no_number too; any other throw is failed, never escapes', async () => {
    maybeSendBookingWhatsappConfirm.mockRejectedValueOnce(new WhatsAppNumberMissingError('L1'))
    expect((await sendWaitlistOffer(offerDb(), { race: RACE, row: ROW, now: NOW })).whatsapp).toBe('skipped:no_number')
    maybeSendBookingWhatsappConfirm.mockRejectedValueOnce(new Error('meta down'))
    expect(await sendWaitlistOffer(offerDb(), { race: RACE, row: ROW, now: NOW })).toEqual({ email: 'sent', whatsapp: 'failed' })
  })

  it('uses the comms location it is given instead of resolving one', async () => {
    await sendWaitlistOffer(offerDb(), { race: RACE, row: ROW, now: NOW, commsLocationId: 'L-given' })
    expect(sendTransactionalEmail.mock.calls[0][0].locationId).toBe('L-given')
    expect(resolveEventCommsLocation).not.toHaveBeenCalled()
  })

  it('an email that throws is failed and logged, the WhatsApp leg still runs', async () => {
    sendTransactionalEmail.mockRejectedValueOnce(new Error('postmark down'))
    const res = await sendWaitlistOffer(offerDb(), { race: RACE, row: ROW, now: NOW })
    expect(res).toEqual({ email: 'failed', whatsapp: 'sent' })
    expect(logError).toHaveBeenCalled()
  })
})

describe('runWaitlistOffers', () => {
  function roundDb({ rows = [ROW], claimedRows = [], race = RACE, regs = [confirmed('w1'), confirmed('w2')], rowsError = null, stampError = null } = {}) {
    return fakeDb((q) => {
      const claimedRead = q.ops.some((o) => o[0] === 'eq' && o[1] === 'status' && o[2] === 'claimed')
      if (q.table === 'event_waitlist' && q.action === 'select') {
        if (claimedRead) return { data: claimedRows, error: null }
        return rowsError ? { data: null, error: rowsError } : { data: rows, error: null }
      }
      if (q.table === 'event_waitlist' && q.action === 'update' && q.payload.status === 'offered' && 'claimed_registration_id' in q.payload) {
        const r = claimedRows.find((x) => x.id === eqOf(q, 'id'))
        return { data: [{ ...r, registration: undefined, status: 'offered', claimed_registration_id: null }], error: null }
      }
      if (q.table === 'event_waitlist' && q.action === 'update') {
        if (stampError) return { data: null, error: stampError }
        if (q.payload.status === 'expired') return { data: rows.map((r) => ({ id: r.id })), error: null }
        return { data: [{ id: eqOf(q, 'id') }], error: null }
      }
      if (q.table === 'race_events') return { data: race ? [race] : [], error: null }
      if (q.table === 'race_registrations') return { data: regs, error: null }
      if (q.table === 'contacts') return { data: { id: 'c1', wa_status: null }, error: null }
      if (q.table === 'location_whatsapp_numbers') return { data: [{ location_id: 'L1' }], error: null }
      return { data: null, error: null }
    })
  }
  const stamps = (db) => db.queries.filter((q) => q.table === 'event_waitlist' && q.action === 'update' && q.payload.last_offered_at)
  const updatesWith = (db, status) => db.queries.filter((q) => q.table === 'event_waitlist' && q.action === 'update' && q.payload.status === status)

  it('offers nobody while every time is full', async () => {
    const db = roundDb()
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c).toMatchObject({ events: 0, offered: 0, no_room: 1 })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('offers EVERYONE due at once when a time has room, and stamps each after its send', async () => {
    const rows = [ROW, { ...ROW, id: 'wl2', email: 'bo@example.test', phone: null }, { ...ROW, id: 'wl3', status: 'offered', last_offered_at: new Date(NOW - 2 * HOUR).toISOString() }]
    const db = roundDb({ rows, regs: [confirmed('w1')] })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c).toMatchObject({ events: 1, offered: 2, skipped: 1, failed: 0 })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(2)
    const s = stamps(db)
    expect(s.map((q) => eqOf(q, 'id'))).toEqual(['wl1', 'wl2'])
    expect(s[0].payload).toEqual({ status: 'offered', last_offered_at: new Date(NOW).toISOString(), offer_count: 1 })
    // CAS: only a row still on the list is stamped.
    expect(s[0].ops).toContainEqual(['in', 'status', ['waiting', 'offered']])
  })

  it('expires the rows of an event whose date has passed and offers nothing for it', async () => {
    const db = roundDb({ race: { ...RACE, race_date: '2026-10-08' }, regs: [] })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c).toMatchObject({ expired: 1, offered: 0 })
    const exp = updatesWith(db, 'expired')[0]
    expect(exp.payload).toEqual({ status: 'expired' })
    expect(eqOf(exp, 'race_event_id')).toBe('e1')
  })

  it('an unpublished event, or one whose registration closed, offers nobody', async () => {
    for (const race of [{ ...RACE, status: 'draft' }, { ...RACE, active: false }, { ...RACE, registration_closes_at: '2026-10-08T00:00:00Z' }]) {
      sendTransactionalEmail.mockClear()
      const c = await runWaitlistOffers(roundDb({ race, regs: [] }), { now: NOW, todayStr: '2026-10-09' })
      expect(c.offered).toBe(0)
      expect(sendTransactionalEmail).not.toHaveBeenCalled()
    }
  })

  it('a row whose every send FAILED is still stamped and logged, so a dead address is retried once per 24 h, not every tick', async () => {
    sendTransactionalEmail.mockRejectedValueOnce(new Error('postmark down'))
    const rows = [{ ...ROW, phone: null }, { ...ROW, id: 'wl2', email: 'bo@example.test', phone: null }]
    const db = roundDb({ rows, regs: [] })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c).toMatchObject({ offered: 1, failed: 1, skipped: 0 })
    const s = stamps(db)
    expect(s.map((q) => eqOf(q, 'id'))).toEqual(['wl1', 'wl2'])
    expect(s[0].payload).toEqual({ status: 'offered', last_offered_at: new Date(NOW).toISOString(), offer_count: 1 })
    expect(logError).toHaveBeenCalledWith('event-waitlist', expect.stringMatching(/every channel failed/), expect.objectContaining({ waitlistId: 'wl1' }))
  })

  it('without force, a row offered within 24 h is skipped (the cron rule)', async () => {
    const rows = [{ ...ROW, status: 'offered', last_offered_at: new Date(NOW - 2 * HOUR).toISOString(), offer_count: 1 }]
    const db = roundDb({ rows, regs: [] })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09', eventId: 'e1' })
    expect(c).toMatchObject({ offered: 0, skipped: 1 })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('force (staff / host "Offer now") ignores the 24 h rule for every row on the list', async () => {
    const rows = [
      { ...ROW, phone: null },
      { ...ROW, id: 'wl2', email: 'bo@example.test', phone: null, status: 'offered', last_offered_at: new Date(NOW - 2 * HOUR).toISOString(), offer_count: 1 },
    ]
    const db = roundDb({ rows, regs: [] })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09', eventId: 'e1', force: true })
    expect(c).toMatchObject({ offered: 2, skipped: 0 })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(2)
    expect(stamps(db).find((q) => eqOf(q, 'id') === 'wl2').payload.offer_count).toBe(2)
  })

  it('force still never offers while every time is full', async () => {
    const c = await runWaitlistOffers(roundDb(), { now: NOW, todayStr: '2026-10-09', eventId: 'e1', force: true })
    expect(c).toMatchObject({ offered: 0, no_room: 1 })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('a row the consent gate suppresses on every channel is stamped (not re-tried every 10 minutes)', async () => {
    checkTransactionalConsent.mockResolvedValue({ allowed: false, reason: 'email_status=bounced' })
    const db = roundDb({ rows: [{ ...ROW, phone: null }], regs: [] })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c).toMatchObject({ offered: 0, skipped: 1 })
    expect(stamps(db)).toHaveLength(1)
  })

  it('a failed stamp is logged loudly and never stops the round', async () => {
    const db = roundDb({ regs: [], stampError: { message: 'boom' } })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c.offered).toBe(1)
    expect(logError).toHaveBeenCalledWith('event-waitlist', expect.stringMatching(/could not be stamped/), expect.anything())
  })

  it('eventId limits the round to one event', async () => {
    const db = roundDb({ regs: [] })
    await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09', eventId: 'e1' })
    const read = db.queries.find((q) => q.table === 'event_waitlist' && q.action === 'select')
    expect(eqOf(read, 'race_event_id')).toBe('e1')
  })

  it('throws when the list itself cannot be read (the cron withholds its stamp)', async () => {
    await expect(runWaitlistOffers(roundDb({ rowsError: { message: 'down' } }), { now: NOW })).rejects.toThrow(/event_waitlist read failed/)
  })

  it('nothing on any list is a clean, empty round', async () => {
    expect(await runWaitlistOffers(roundDb({ rows: [] }), { now: NOW })).toEqual({ events: 0, offered: 0, expired: 0, skipped: 0, failed: 0, no_room: 0, claimed: 0, reopened: 0 })
  })

  it('a row whose contact or email already holds a LIVE registration is marked claimed and never offered', async () => {
    const rows = [
      { ...ROW, id: 'wl1', contact_id: 'c1', email: 'ann@example.test' },
      { ...ROW, id: 'wl2', contact_id: null, email: 'Bo@Example.test' },
      { ...ROW, id: 'wl3', contact_id: 'c3', email: 'cy@example.test', phone: null },
    ]
    const regs = [
      { id: 'reg-a', wave_id: 'w1', status: 'confirmed', contact_id: 'c1', team: { size: 1 }, contact: { email: 'other@example.test' } },
      { id: 'reg-b', wave_id: 'w1', status: 'pending_payment', contact_id: 'c9', team: { size: 1 }, contact: { email: 'bo@example.test' } },
    ]
    const db = roundDb({ rows, regs })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c).toMatchObject({ claimed: 2, offered: 1 })
    const claims = updatesWith(db, 'claimed')
    expect(claims.map((q) => [eqOf(q, 'id'), q.payload.claimed_registration_id])).toEqual([['wl1', 'reg-a'], ['wl2', 'reg-b']])
    expect(claims[0].ops).toContainEqual(['in', 'status', ['waiting', 'offered']])
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
    expect(sendTransactionalEmail.mock.calls[0][0].to).toBe('cy@example.test')
    // The live read asks for confirmed AND pending entries.
    const read = db.queries.find((q) => q.table === 'race_registrations')
    expect(read.ops).toContainEqual(['in', 'status', ['pending_payment', 'confirmed']])
  })

  it('re-opens a claim whose registration was cancelled, or is gone, and offers it again', async () => {
    const claimedRows = [
      { ...ROW, id: 'wl-c', status: 'claimed', claimed_registration_id: 'reg-x', phone: null, registration: { id: 'reg-x', status: 'cancelled', race_event_id: 'e1' } },
      { ...ROW, id: 'wl-g', email: 'gone@example.test', status: 'claimed', claimed_registration_id: null, phone: null, registration: null },
      { ...ROW, id: 'wl-k', email: 'kept@example.test', status: 'claimed', claimed_registration_id: 'reg-k', registration: { id: 'reg-k', status: 'pending_payment', race_event_id: 'e1' } },
    ]
    const db = roundDb({ rows: [], claimedRows, regs: [] })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c).toMatchObject({ reopened: 2, offered: 2 })
    const reopens = db.queries.filter((q) => q.action === 'update' && 'claimed_registration_id' in q.payload && q.payload.status === 'offered')
    expect(reopens.map((q) => eqOf(q, 'id'))).toEqual(['wl-c', 'wl-g'])
    expect(reopens[0].payload).toEqual({ status: 'offered', claimed_registration_id: null })
    expect(reopens[0].ops).toContainEqual(['eq', 'status', 'claimed'])
    expect(reopens[0].ops).toContainEqual(['eq', 'claimed_registration_id', 'reg-x'])
    expect(reopens[1].ops).toContainEqual(['is', 'claimed_registration_id', null])
    expect(logWarn).toHaveBeenCalledWith('event-waitlist', expect.stringMatching(/claim re-opened/), expect.objectContaining({ waitlistId: 'wl-c', registrationStatus: 'cancelled' }))
    expect(sendTransactionalEmail.mock.calls.map((x) => x[0].to).sort()).toEqual(['ann@example.test', 'gone@example.test'])
    // The claimed read is bounded to events still ahead.
    const claimedRead = db.queries.find((q) => q.table === 'event_waitlist' && q.ops.some((o) => o[0] === 'eq' && o[2] === 'claimed'))
    expect(claimedRead.ops).toContainEqual(['gte', 'race.race_date', '2026-10-09'])
  })

  it('a claim moved to another event is re-opened too', async () => {
    const claimedRows = [{ ...ROW, id: 'wl-m', status: 'claimed', claimed_registration_id: 'reg-m', phone: null, registration: { id: 'reg-m', status: 'confirmed', race_event_id: 'e-other' } }]
    const c = await runWaitlistOffers(roundDb({ rows: [], claimedRows, regs: [] }), { now: NOW, todayStr: '2026-10-09' })
    expect(c.reopened).toBe(1)
  })

  it('resolves the sending location once per event, not per row', async () => {
    const rows = [{ ...ROW, phone: null }, { ...ROW, id: 'wl2', email: 'bo@example.test', phone: null }, { ...ROW, id: 'wl3', email: 'cy@example.test', phone: null }]
    await runWaitlistOffers(roundDb({ rows, regs: [] }), { now: NOW, todayStr: '2026-10-09' })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(3)
    expect(resolveEventCommsLocation).toHaveBeenCalledTimes(1)
    expect(sendTransactionalEmail.mock.calls.every((x) => x[0].locationId === 'L-comms')).toBe(true)
  })

  it('an event with no date never expires its rows', async () => {
    const db = roundDb({ race: { ...RACE, race_date: null }, regs: [] })
    const c = await runWaitlistOffers(db, { now: NOW, todayStr: '2026-10-09' })
    expect(c.expired).toBe(0)
    expect(updatesWith(db, 'expired')).toHaveLength(0)
  })
})

describe('claimWaitlistByEmail', () => {
  it('claims THIS event\'s row for the lead email, lower-cased, only while it is on the list', async () => {
    const db = fakeDb(() => ({ data: [{ id: 'wl1' }], error: null }))
    expect(await claimWaitlistByEmail(db, { raceEventId: 'e1', email: ' Ann@Example.TEST ', registrationId: 'r9' })).toEqual({ claimed: true, waitlistId: 'wl1' })
    const q = db.queries[0]
    expect(q.payload).toEqual({ status: 'claimed', claimed_registration_id: 'r9' })
    expect(eqOf(q, 'race_event_id')).toBe('e1')
    expect(eqOf(q, 'email')).toBe('ann@example.test')
    expect(q.ops).toContainEqual(['in', 'status', ['waiting', 'offered']])
  })
  it('not on the list is a quiet no-op; a failed write is reported, never thrown', async () => {
    expect((await claimWaitlistByEmail(fakeDb(() => ({ data: [], error: null })), { raceEventId: 'e1', email: 'a@example.test', registrationId: 'r9' })).reason).toBe('not_on_list')
    expect((await claimWaitlistByEmail(fakeDb(() => ({ data: null, error: { message: 'x' } })), { raceEventId: 'e1', email: 'a@example.test', registrationId: 'r9' })).reason).toBe('write_failed')
  })
})

describe('claimWaitlistOnRegistration', () => {
  const token = () => signWaitlistClaimToken({ waitlistId: 'wl1', now: NOW }, 'test-secret')
  const claimDb = (data = [{ id: 'wl1' }], error = null) => fakeDb(() => ({ data, error }))

  it('marks the row of THIS event claimed with the registration, only while it is on the list', async () => {
    const db = claimDb()
    const r = await claimWaitlistOnRegistration(db, { token: token(), registrationId: 'r9', raceEventId: 'e1', now: NOW })
    expect(r).toEqual({ claimed: true, waitlistId: 'wl1' })
    const q = db.queries[0]
    expect(q.payload).toEqual({ status: 'claimed', claimed_registration_id: 'r9' })
    expect(eqOf(q, 'id')).toBe('wl1')
    expect(eqOf(q, 'race_event_id')).toBe('e1')
    expect(q.ops).toContainEqual(['in', 'status', ['waiting', 'offered']])
  })

  it('a forged token claims nothing and writes nothing', async () => {
    const db = claimDb()
    expect(await claimWaitlistOnRegistration(db, { token: 'x.y', registrationId: 'r9', raceEventId: 'e1', now: NOW })).toEqual({ claimed: false, reason: 'invalid_token' })
    expect(db.queries).toHaveLength(0)
  })

  it('a row already off the list (or on another event) is not_on_list', async () => {
    expect((await claimWaitlistOnRegistration(claimDb([]), { token: token(), registrationId: 'r9', raceEventId: 'e1', now: NOW })).reason).toBe('not_on_list')
  })

  it('a failed write is reported, never thrown', async () => {
    const r = await claimWaitlistOnRegistration(claimDb(null, { message: 'boom' }), { token: token(), registrationId: 'r9', raceEventId: 'e1', now: NOW })
    expect(r).toMatchObject({ claimed: false, reason: 'write_failed' })
  })
})

// ENTRYPOLICY.1 — a claim on a lapsed unpaid entry has fallen through: the
// person goes back on the list and the place is offered again.
describe('claimFellThrough — the unpaid hold', () => {
  const claim = (registration) => ({ id: 'wl9', race_event_id: 'e1', claimed_registration_id: 'r9', registration })
  it('a fresh pending booking still stands; a lapsed one fell through; the hold is the event\'s', () => {
    const fresh = { id: 'r9', status: 'pending_payment', race_event_id: 'e1', registered_at: new Date(NOW - HOUR).toISOString() }
    const lapsed = { id: 'r9', status: 'pending_payment', race_event_id: 'e1', registered_at: new Date(NOW - 49 * HOUR).toISOString() }
    expect(claimFellThrough(claim(fresh), NOW, RACE)).toBe(false)
    expect(claimFellThrough(claim(lapsed), NOW, RACE)).toBe(true)
    expect(claimFellThrough(claim(lapsed), NOW, { ...RACE, entry_policy: { unpaid_hold_hours: 72 } })).toBe(false)
  })
  it('gone, cancelled, placed or moved still fall through; confirmed stands', () => {
    expect(claimFellThrough(claim(null), NOW, RACE)).toBe(true)
    expect(claimFellThrough(claim({ id: 'r9', status: 'cancelled', race_event_id: 'e1' }), NOW, RACE)).toBe(true)
    expect(claimFellThrough(claim({ id: 'r9', status: 'placed', race_event_id: 'e1' }), NOW, RACE)).toBe(true)
    expect(claimFellThrough(claim({ id: 'r9', status: 'confirmed', race_event_id: 'e2' }), NOW, RACE)).toBe(true)
    expect(claimFellThrough(claim({ id: 'r9', status: 'confirmed', race_event_id: 'e1' }), NOW, RACE)).toBe(false)
  })
})


describe('offerWaitlistRow (WAITLISTONE.1: one person, not the list)', () => {
  function oneDb({ row = ROW, race = RACE, regs = [confirmed('w1')], rowError = null } = {}) {
    return fakeDb((q) => {
      if (q.table === 'event_waitlist' && q.action === 'select') return rowError ? { data: null, error: rowError } : { data: row, error: null }
      if (q.table === 'event_waitlist' && q.action === 'update') return { data: [{ id: eqOf(q, 'id') }], error: null }
      if (q.table === 'race_events') return { data: race ? [race] : [], error: null }
      if (q.table === 'race_registrations') return { data: regs, error: null }
      if (q.table === 'contacts') return { data: { id: 'c1', wa_status: null }, error: null }
      if (q.table === 'location_whatsapp_numbers') return { data: [{ location_id: 'L1' }], error: null }
      return { data: null, error: null }
    })
  }
  const args = { eventId: 'e1', rowId: 'wl1', now: NOW, todayStr: '2026-10-09' }

  it('offers only that row when a time has room, past the 24 h rule, and stamps it', async () => {
    const db = oneDb({ row: { ...ROW, status: 'offered', last_offered_at: new Date(NOW - HOUR).toISOString(), offer_count: 2 } })
    const out = await offerWaitlistRow(db, args)
    expect(out).toMatchObject({ result: 'offered', email: 'sent', whatsapp: 'sent' })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
    expect(sendTransactionalEmail.mock.calls[0][0].to).toBe('ann@example.test')
    const read = db.queries.find((q) => q.table === 'event_waitlist' && q.action === 'select')
    expect(eqOf(read, 'id')).toBe('wl1')
    expect(eqOf(read, 'race_event_id')).toBe('e1')
    const stamp = db.queries.find((q) => q.table === 'event_waitlist' && q.action === 'update')
    expect(stamp.payload).toEqual({ status: 'offered', last_offered_at: new Date(NOW).toISOString(), offer_count: 3 })
    expect(stamp.ops).toContainEqual(['in', 'status', ['waiting', 'offered']])
  })

  it('sends nothing when every time is full, the event is not bookable or past, or the row is not on the list', async () => {
    expect((await offerWaitlistRow(oneDb({ regs: [confirmed('w1'), confirmed('w2')] }), args)).result).toBe('no_room')
    expect((await offerWaitlistRow(oneDb({ race: { ...RACE, status: 'draft' } }), args)).result).toBe('not_bookable')
    expect((await offerWaitlistRow(oneDb({ race: { ...RACE, race_date: '2026-10-08' } }), args)).result).toBe('past')
    expect((await offerWaitlistRow(oneDb({ row: null }), args)).result).toBe('not_found')
    expect((await offerWaitlistRow(oneDb({ rowError: { message: 'boom' } }), args)).result).toBe('load_failed')
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('marks them claimed instead when they already hold a place', async () => {
    const db = oneDb({ regs: [{ id: 'reg9', wave_id: 'w1', status: 'confirmed', contact_id: 'c1', team: { size: 1 } }] })
    expect((await offerWaitlistRow(db, args)).result).toBe('already_booked')
    const upd = db.queries.find((q) => q.table === 'event_waitlist' && q.action === 'update')
    expect(upd.payload).toEqual({ status: 'claimed', claimed_registration_id: 'reg9' })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('answers not_sent when every channel is suppressed', async () => {
    checkTransactionalConsent.mockResolvedValue({ allowed: false, reason: 'opted_out' })
    const out = await offerWaitlistRow(oneDb({ row: { ...ROW, phone: null } }), args)
    expect(out.result).toBe('not_sent')
  })
})
