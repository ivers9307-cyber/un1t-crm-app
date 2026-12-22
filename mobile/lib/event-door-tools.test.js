import { describe, it, expect } from 'vitest'
import {
  canWalkUp, walkUpForm, walkUpDefaultTime, walkUpInput, walkUpConfirm, walkUpOutcome, walkUpShareMessage, walkUpPaidCheck,
  existingEntryLines, WALK_UP_NOT_AS_ENTERED, WALK_UP_PROMISE, WALK_UP_UNKNOWN, UPDATE_PENDING, NO_ANSWER,
  waitlistView, offerConfirm, offerOutcome, WAITLIST_ALL_NOTE, WAITLIST_OFFER_UNKNOWN,
  raffleOpen, raffleForm, raffleInput, raffleConfirm, raffleOutcome, ticketNumbersText, clampQuantity, newRequestId,
  saleRequest, quantityTyping, quantityOf, quantityOnBlur, quantityStep, RAFFLE_QUANTITY_EMPTY,
  RAFFLE_UNKNOWN, RAFFLE_UNKNOWN_RETRY, RAFFLE_METHODS,
} from './event-door-tools'

// What api() hands a screen: the server's envelope, or one api() minted.
const NETWORK = { success: false, transport: true, error: 'Network error: TypeError: Network request failed' }
const HTML_502 = { success: false, transport: true, status: 502, error: 'Non-JSON response (502)' }
const HTML_404 = { success: false, transport: true, status: 404, error: 'Non-JSON response (404)' }
const BARE_500 = { success: false, status: 500, error: 'HTTP 500' }
const money = (cents, currency = 'EUR') => `${currency === 'EUR' ? '€' : `${currency} `}${(cents / 100).toFixed(2)}`

const FORM = { success: true, data: { event: { id: 'e1', name: 'Winter Relay' }, times: [{ id: 'w1', label: null, start_time: '09:00:00' }, { id: 'w2', label: 'Late', start_time: '10:30:00' }], party_sizes: [1, 2, 4] } }
const CREATED = { success: true, data: { registration_id: 'r1', payment_id: 'p1', pay_url: 'https://gym-a.example.test/event-pay/p1', qr_data_url: 'data:image/png;base64,AAAA', amount_label: '€40', hold_note: 'Their place is held for 48 hours. If it is not paid by then, the place is released.', over_capacity: false, duplicate: false } }

describe('walk-up — who and the form', () => {
  it('is for the manager roles', () => {
    for (const role of ['master', 'owner', 'manager', 'head_coach']) expect(canWalkUp({ role })).toBe(true)
    for (const p of [{ role: 'staff' }, {}, null]) expect(canWalkUp(p)).toBe(false)
  })

  it('reads the times and party sizes the server gives', () => {
    const form = walkUpForm(FORM)
    expect(form).toEqual({ state: 'ok', eventName: 'Winter Relay', times: [{ id: 'w1', text: '09:00' }, { id: 'w2', text: 'Late · 10:30' }], sizes: [1, 2, 4] })
    expect(walkUpDefaultTime(form)).toBe(null)
    const one = walkUpForm({ success: true, data: { times: [{ id: 'w1', start_time: '09:00:00' }], party_sizes: [] } })
    expect(one.sizes).toEqual([1])
    expect(walkUpDefaultTime(one)).toBe('w1')
    expect(walkUpForm({ success: true, data: {} })).toEqual({ state: 'ok', eventName: null, times: [], sizes: [1] })
  })

  it('a server without the route says "Not available yet. Update pending."', () => {
    expect(walkUpForm(HTML_404)).toEqual({ state: 'pending_update', note: 'Not available yet. Update pending.' })
    expect(UPDATE_PENDING).toBe('Not available yet. Update pending.')
  })

  it('a failed read gets fixed words; a refusal keeps the server\'s', () => {
    for (const res of [NETWORK, HTML_502, BARE_500, null, undefined]) {
      expect(walkUpForm(res)).toEqual({ state: 'failed', note: 'The form could not be loaded. Pull down to try again.' })
    }
    expect(walkUpForm({ success: false, status: 404, error: 'Not found' }).note).toBe('That event was not found. Go back and open it again.')
    expect(walkUpForm({ success: false, status: 403, error: 'Forbidden' }).note).toMatch(/managers/)
    // An event that cannot take a walk-up: the server's own reason, not a form.
    expect(walkUpForm({ success: false, status: 409, code: 'free_event', error: 'This event is free. Add them from Teams on the web.', message: 'This event is free. Add them from Teams on the web.' }))
      .toEqual({ state: 'failed', note: 'This event is free. Add them from Teams on the web.' })
  })

  it('checks what was typed lightly', () => {
    const form = walkUpForm(FORM)
    const good = { name: ' Alex Example ', email: 'alex@example.test', phone: ' ', partySize: 2, waveId: 'w2' }
    expect(walkUpInput(form, good)).toEqual({ ok: true, input: { name: 'Alex Example', email: 'alex@example.test', phone: null, partySize: 2, waveId: 'w2', timeText: 'Late · 10:30' } })
    expect(walkUpInput(form, { ...good, name: '  ' })).toEqual({ ok: false, error: 'Type their name.' })
    expect(walkUpInput(form, { ...good, email: 'alex' }).ok).toBe(false)
    expect(walkUpInput(form, { ...good, waveId: null })).toEqual({ ok: false, error: 'Choose a time.' })
    expect(walkUpInput(form, { ...good, partySize: 3 })).toEqual({ ok: false, error: 'Choose how many people.' })
    expect(walkUpInput(walkUpForm(HTML_404), good).ok).toBe(false)
    expect(walkUpInput(form).ok).toBe(false)
    // An event with no times asks for none.
    const noTimes = walkUpForm({ success: true, data: { times: [], party_sizes: [1] } })
    expect(walkUpInput(noTimes, { name: 'Alex Example', email: 'alex@example.test', partySize: 1 }).input).toMatchObject({ waveId: null, timeText: null })
  })
})

describe('walk-up — the confirm step', () => {
  const input = { name: 'Alex Example', email: 'alex@example.test', partySize: 2, waveId: 'w1', timeText: '09:00' }

  it('names the person, the time and the party, and says what happens', () => {
    expect(walkUpConfirm(input)).toEqual({
      title: 'Add Alex Example as a walk-up?',
      lines: ['Alex Example · 2 people · 09:00', 'alex@example.test', 'This holds their place and creates a payment link. Nothing is charged until they pay. Nothing is sent to them now. When they pay, their ticket is emailed. If they never pay, any follow-up this studio sends for unfinished bookings applies.'],
      confirmLabel: 'Create payment link',
      backLabel: 'Back',
      destructive: false,
    })
    expect(WALK_UP_PROMISE).toBe('This holds their place and creates a payment link. Nothing is charged until they pay. Nothing is sent to them now. When they pay, their ticket is emailed. If they never pay, any follow-up this studio sends for unfinished bookings applies.')
    expect(walkUpConfirm({ ...input, partySize: 1, timeText: null }).lines[0]).toBe('Alex Example · 1 person')
  })

  it('over the limit: the server\'s sentence, and "Add anyway"', () => {
    const c = walkUpConfirm(input, { over: '09:00 is full. Adding these 2 puts it over its limit.' })
    expect(c.lines[3]).toBe('09:00 is full. Adding these 2 puts it over its limit.')
    expect(c.confirmLabel).toBe('Add anyway')
  })

  it('never throws on nothing', () => {
    expect(walkUpConfirm(undefined).title).toBe('Add this person as a walk-up?')
  })
})

describe('walk-up — the answer', () => {
  it('a link only on success: true', () => {
    const out = walkUpOutcome(CREATED, { name: 'Alex Example' })
    expect(out).toMatchObject({ kind: 'created', tone: 'ok', title: 'Payment link for Alex Example' })
    expect(out.result).toEqual({
      registrationId: 'r1', payUrl: 'https://gym-a.example.test/event-pay/p1', qr: 'data:image/png;base64,AAAA', amount: '€40',
      holdNote: 'Their place is held for 48 hours. If it is not paid by then, the place is released.', again: null, existing: null, differs: null, over: null,
    })
  })

  describe('a link that belongs to an entry made earlier', () => {
    const typed = { name: 'Alex Example', partySize: 2, waveId: 'w1', timeText: '09:00' }
    const found = (over = {}) => ({ ...CREATED.data, duplicate: true, party_size: 2, wave_id: 'w1', time_label: '09:00', ...over })

    it('says what that entry holds, under the name', () => {
      expect(existingEntryLines(found(), typed)).toEqual({ existing: 'Existing entry: 2 people · 09:00', differs: null })
      expect(existingEntryLines(found({ party_size: 1, wave_id: null, time_label: null }), { ...typed, partySize: 1, waveId: null })).toEqual({ existing: 'Existing entry: 1 person', differs: null })
      const out = walkUpOutcome({ success: true, data: found() }, { name: 'Alex Example', input: typed })
      expect(out.result).toMatchObject({ existing: 'Existing entry: 2 people · 09:00', differs: null, again: 'They already have an unpaid entry. This is its payment link. No second entry was added.' })
    })

    it('says so when it is not what was typed just now', () => {
      const words = 'This is not what you entered. To change it, cancel that entry in Entries first.'
      expect(WALK_UP_NOT_AS_ENTERED).toBe(words)
      expect(existingEntryLines(found({ party_size: 4 }), typed)).toEqual({ existing: 'Existing entry: 4 people · 09:00', differs: words })
      expect(existingEntryLines(found({ wave_id: 'w2', time_label: 'Late' }), typed)).toEqual({ existing: 'Existing entry: 2 people · Late', differs: words })
      expect(walkUpOutcome({ success: true, data: found({ party_size: 4 }) }, { input: typed }).result.differs).toBe(words)
    })

    it('an older server without the fields, or a new entry, shows neither line', () => {
      const none = { existing: null, differs: null }
      expect(existingEntryLines({ ...CREATED.data, duplicate: true }, typed)).toEqual(none)
      expect(existingEntryLines(found({ duplicate: false }), typed)).toEqual(none)
      expect(existingEntryLines(found({ party_size: 0 }), typed)).toEqual(none)
      expect(existingEntryLines(null, typed)).toEqual(none)
      // No wave id in the answer: the time is not compared, the size still is.
      const noId = found({ party_size: 2 })
      delete noId.wave_id
      expect(existingEntryLines(noId, { ...typed, waveId: 'w2' }).differs).toBe(null)
      expect(existingEntryLines(found(), null)).toEqual({ existing: 'Existing entry: 2 people · 09:00', differs: null })
    })
  })

  it('a repeat says no second entry was added; over the limit says so', () => {
    const out = walkUpOutcome({ success: true, data: { ...CREATED.data, duplicate: true, over_capacity: true } })
    expect(out.result.again).toBe('They already have an unpaid entry. This is its payment link. No second entry was added.')
    expect(out.result.over).toBe('They were added over the limit for that time.')
  })

  it('a picture that is not an image data URL is dropped, and the link still shows', () => {
    for (const qr of [undefined, null, 'https://evil.example.test/x.png', 'javascript:alert(1)', 42]) {
      expect(walkUpOutcome({ success: true, data: { ...CREATED.data, qr_data_url: qr } }).result.qr).toBe(null)
    }
  })

  it('success without a usable link claims nothing', () => {
    for (const data of [{}, { registration_id: 'r1' }, { ...CREATED.data, pay_url: 'http://plain.example.test/x' }, { ...CREATED.data, registration_id: '' }, null]) {
      const out = walkUpOutcome({ success: true, data })
      expect(out.kind).toBe('unknown')
      expect(out.result).toBeUndefined()
      expect(out.detail).toMatch(/Check Entries before trying again/)
    }
  })

  it('no answer, or a bare 5xx, never claims either outcome', () => {
    for (const res of [NETWORK, HTML_502, BARE_500, null, undefined, { success: false, status: 500, code: 'not_added', error: 'The entry could not be made. Check Entries before trying again.' }]) {
      expect(walkUpOutcome(res)).toEqual({ kind: 'unknown', tone: 'bad', title: 'No answer', detail: 'The entry may or may not have been created. Check Entries before trying again.' })
    }
    expect(NO_ANSWER).toBe('No answer')
    expect(WALK_UP_UNKNOWN).toBe('The entry may or may not have been created. Check Entries before trying again.')
  })

  it('a 5xx that carries the route\'s own message is a certain refusal', () => {
    const out = walkUpOutcome({ success: false, status: 503, code: 'capacity_unknown', error: 'The places left could not be checked. Try again.', message: 'The places left could not be checked. Try again.' })
    expect(out).toEqual({ kind: 'failed', tone: 'bad', title: 'Could not add them', detail: 'The places left could not be checked. Try again.' })
  })

  it('a full time is its own kind, with the server\'s sentence', () => {
    const out = walkUpOutcome({ success: false, status: 409, code: 'over_capacity', error: '09:00 has 1 place left. Adding these 2 puts it over its limit.', message: '09:00 has 1 place left. Adding these 2 puts it over its limit.', spots_left: 1 })
    expect(out).toEqual({ kind: 'over_capacity', tone: 'warn', title: 'That time is full', detail: '09:00 has 1 place left. Adding these 2 puts it over its limit.' })
  })

  it('a refusal shows the server\'s words', () => {
    expect(walkUpOutcome({ success: false, status: 409, code: 'free_event', error: 'This event is free. Add them from Teams on the web.' }))
      .toEqual({ kind: 'refused', tone: 'bad', title: 'Not added', detail: 'This event is free. Add them from Teams on the web.' })
    expect(walkUpOutcome({ success: false, status: 401, error: 'Unauthorized' }).detail).toMatch(/signed out/i)
    expect(walkUpOutcome({ success: false, status: 400, error: 'Validation failed' }).kind).toBe('refused')
  })

  it('a server without the route says the update is pending, and that nobody was added', () => {
    expect(walkUpOutcome(HTML_404)).toEqual({ kind: 'pending_update', tone: 'warn', title: 'Not available yet', detail: 'Update pending. Nobody was added.' })
  })

  it('the share text is the link and what it is for', () => {
    const { result } = walkUpOutcome(CREATED)
    expect(walkUpShareMessage(result, { eventName: 'Winter Relay' })).toBe('Pay for your place at Winter Relay: https://gym-a.example.test/event-pay/p1')
    expect(walkUpShareMessage(result)).toBe('Pay for your place: https://gym-a.example.test/event-pay/p1')
  })
})

describe('walk-up — check if paid', () => {
  const list = (reg) => ({ success: true, data: [{ id: 'other', status: 'confirmed' }, ...(reg ? [reg] : [])] })

  it('reads the entry\'s own state from the entries list', () => {
    expect(walkUpPaidCheck(list({ id: 'r1', status: 'confirmed' }), 'r1')).toEqual({ kind: 'paid', tone: 'ok', title: 'Paid — they are on the list', detail: null })
    expect(walkUpPaidCheck(list({ id: 'r1', status: 'pending_payment', lapsed: false }), 'r1')).toEqual({ kind: 'unpaid', tone: 'warn', title: 'Not paid yet', detail: null })
    expect(walkUpPaidCheck(list({ id: 'r1', status: 'pending_payment', lapsed: true }), 'r1').kind).toBe('lapsed')
    expect(walkUpPaidCheck(list({ id: 'r1', status: 'cancelled' }), 'r1').kind).toBe('cancelled')
    expect(walkUpPaidCheck(list(null), 'r1').kind).toBe('missing')
  })

  it('a failed read says it could not check, never "not paid"', () => {
    for (const res of [NETWORK, HTML_502, BARE_500, null, { success: true, data: {} }]) {
      const out = walkUpPaidCheck(res, 'r1')
      expect(out.kind).toBe('unread')
      expect(out.title).toBe('Could not check')
    }
  })
})

describe('waitlist — the list', () => {
  const rows = [
    { id: 'a', name: 'Alex Example', email: 'alex@example.test', phone: '+353850000001', headcount: 2, status: 'offered', last_offered_at: '2026-10-03T13:05:00Z' },
    { id: 'b', name: 'Sam Example', email: 'sam@example.test', phone: null, headcount: 1, status: 'waiting', last_offered_at: null },
    { id: 'c', name: '', email: 'cy@example.test', phone: null, headcount: null, status: 'claimed' },
    { id: 'd', name: 'Jo Example', email: 'jo@example.test', phone: null, headcount: 3, status: 'expired' },
    { id: 'e', name: 'Pat Example', email: 'pat@example.test', phone: null, headcount: 1, status: 'removed' },
    { id: 'f', name: 'Ray Example', email: 'ray@example.test', phone: null, headcount: 1, status: 'waiting' },
  ]
  const res = { success: true, data: { rows, waiting: 3 } }

  it('a viewer in another zone sees the studio zone named after the time', () => {
    const view = waitlistView(res, { zone: 'Europe/Dublin', viewerZone: 'America/New_York', canManage: true })
    expect(view.rows[0].state.label).toMatch(/^Offered 3 Oct 2026, 14:05 \S+$/)
  })

  it('keeps the server\'s order, numbers the people still on it, and words every state', () => {
    // The viewer is named too: a device in another zone adds the studio's zone
    // suffix, so without it the label would depend on the machine running the test.
    const view = waitlistView(res, { zone: 'Europe/Dublin', viewerZone: 'Europe/Dublin', canManage: true })
    expect(view.state).toBe('ok')
    expect(view.waiting).toBe(3)
    expect(view.rows.map((r) => [r.id, r.position, r.name, r.party, r.state.label, r.canOffer])).toEqual([
      ['a', 1, 'Alex Example', '2 people', 'Offered 3 Oct 2026, 14:05', true],
      ['b', 2, 'Sam Example', '1 person', 'Waiting', true],
      ['c', null, 'No name given', '1 person', 'Booked', false],
      ['d', null, 'Jo Example', '3 people', 'Expired', false],
      ['e', null, 'Pat Example', '1 person', 'Removed', false],
      ['f', 3, 'Ray Example', '1 person', 'Waiting', true],
    ])
  })

  it('carries a name only: no email and no phone reaches a screen', () => {
    const text = JSON.stringify(waitlistView(res, { zone: 'Europe/Dublin', canManage: true }))
    expect(text).not.toMatch(/example\.test/)
    expect(text).not.toMatch(/\+353|8500000/)
    for (const row of waitlistView(res).rows) expect(Object.keys(row).sort()).toEqual(['canOffer', 'id', 'name', 'offeredBefore', 'party', 'position', 'state'])
  })

  it('offers nothing to someone who is not a manager', () => {
    expect(waitlistView(res, { canManage: false }).rows.every((r) => r.canOffer === false)).toBe(true)
    expect(waitlistView(res).rows.every((r) => r.canOffer === false)).toBe(true)
  })

  it('an unknown state is worded, never dropped; an unreadable time is just "Offered"', () => {
    const view = waitlistView({ success: true, data: { rows: [{ id: 'x', name: 'Alex Example', status: 'on_hold' }, { id: 'y', name: 'Sam Example', status: 'offered', last_offered_at: 'nope' }] } })
    expect(view.rows[0].state.label).toBe('on hold')
    expect(view.rows[1].state.label).toBe('Offered')
  })

  it('a failed read gets fixed words; a refusal keeps the server\'s', () => {
    for (const bad of [NETWORK, HTML_502, BARE_500, null, { success: true, data: {} }]) {
      expect(waitlistView(bad)).toEqual({ state: 'failed', note: 'Could not load the waitlist. Pull down to try again.' })
    }
    expect(waitlistView({ success: false, status: 500, error: 'load_failed', message: 'The waitlist could not be read. Try again.' }).note).toBe('Could not load the waitlist. Pull down to try again.')
  })

  it('says where to offer to everyone', () => {
    expect(WAITLIST_ALL_NOTE).toBe('To offer to everyone, use the web.')
  })
})

describe('waitlist — offering a place', () => {
  const row = { id: 'a', name: 'Alex Example', party: '2 people', offeredBefore: false }

  it('the confirm says what is sent and that nothing is held', () => {
    const c = offerConfirm(row)
    expect(c.title).toBe('Offer Alex Example a place?')
    expect(c.lines).toEqual([
      'Alex Example · 2 people',
      'They are sent an email with a link to book, and a WhatsApp message too where the studio has WhatsApp and they gave a number. Their own message settings can stop either one.',
      'The place is not held for them: it goes to whoever books first.',
      'The waitlist does not record a time. The link opens the event page and they choose from the times with room.',
    ])
    expect(c.confirmLabel).toBe('Send offer')
    expect(c.backLabel).toBe("Don't offer")
    expect(offerConfirm({ ...row, offeredBefore: true }).lines[4]).toBe('They have been offered a place before. This sends it again.')
    expect(offerConfirm(undefined).title).toBe('Offer this person a place?')
  })

  it('sent only when the server says a channel was sent', () => {
    const ok = (data) => offerOutcome({ success: true, data }, { name: 'Alex Example' })
    expect(ok({ result: 'offered', email: 'sent', whatsapp: 'sent' })).toEqual({ kind: 'offered', tone: 'ok', title: 'Offer sent to Alex Example', detail: 'Sent by email and WhatsApp. The place is not held: it goes to whoever books first.' })
    expect(ok({ result: 'offered', email: 'sent', whatsapp: 'skipped:no_phone' }).detail).toMatch(/^Sent by email\./)
    expect(ok({ result: 'offered', email: 'skipped:unsubscribed', whatsapp: 'sent' }).detail).toMatch(/^Sent by WhatsApp\./)
    expect(ok({ result: 'not_sent', email: 'skipped:unsubscribed', whatsapp: 'skipped:no_phone' })).toMatchObject({ kind: 'not_sent', tone: 'warn', title: 'No offer was sent' })
    expect(ok({ result: 'failed', email: 'failed', whatsapp: 'failed' })).toMatchObject({ kind: 'not_delivered', tone: 'bad', title: 'Offer not delivered' })
    // "offered" with no channel named, or an answer this app does not know: never "sent".
    expect(ok({ result: 'offered' }).kind).toBe('unclear')
    expect(ok({}).kind).toBe('unclear')
    expect(offerOutcome({ success: true }).kind).toBe('unclear')
  })

  it('a refusal shows the server\'s message', () => {
    expect(offerOutcome({ success: false, status: 409, error: 'no_room', message: 'Every time is still full. Free a place first, then offer it.' }))
      .toEqual({ kind: 'refused', tone: 'bad', title: 'No offer sent', detail: 'Every time is still full. Free a place first, then offer it.' })
    expect(offerOutcome({ success: false, status: 429, error: 'You can offer a space to the same person 3 times an hour. Try again later.' }).detail).toBe('You can offer a space to the same person 3 times an hour. Try again later.')
    expect(offerOutcome({ success: false, status: 409, error: 'already_booked', message: 'They have already booked a place.' }).detail).toBe('They have already booked a place.')
    // A code is never shown to a person.
    expect(offerOutcome({ success: false, status: 400, error: 'invalid_body' }).detail).toBe('The offer could not be sent.')
  })

  it('a 500 with the route\'s own message stands; no answer claims nothing', () => {
    expect(offerOutcome({ success: false, status: 500, error: 'load_failed', message: 'The waitlist could not be read. Try again.' }))
      .toEqual({ kind: 'failed', tone: 'bad', title: 'Could not send the offer', detail: 'The waitlist could not be read. Try again.' })
    for (const res of [NETWORK, HTML_502, BARE_500, null]) {
      expect(offerOutcome(res)).toEqual({ kind: 'unknown', tone: 'bad', title: 'No answer', detail: 'The offer may or may not have been sent. Check the list before trying again.' })
    }
    expect(WAITLIST_OFFER_UNKNOWN).toBe('The offer may or may not have been sent. Check the list before trying again.')
  })
})

describe('raffle — the form', () => {
  const RAFFLE = { id: 'rf1', name: 'Christmas Raffle', ticket_price_cents: 500, currency: 'EUR', sales_open: true, ticket_options: [{ tickets: 5, price_cents: 2000 }, { tickets: 3, price_cents: 1200 }] }
  const res = (raffle, extra = {}) => ({ success: true, data: { raffle, sales: [{ id: 's1', buyer_name: 'Alex Example', buyer_email: 'alex@example.test', total_cents: 500 }], draws: [], totals: { cents: 500 }, ...extra } })

  it('is open only when the server says the raffle\'s sales are open', () => {
    expect(raffleOpen(res(RAFFLE))).toBe(true)
    expect(raffleOpen(res({ ...RAFFLE, sales_open: false }))).toBe(false)
    expect(raffleOpen(res(null))).toBe(false)
    for (const bad of [NETWORK, HTML_502, BARE_500, null, undefined, { success: true }]) expect(raffleOpen(bad)).toBe(false)
  })

  it('shows the raffle\'s own price list and the web\'s quantity presets, and adds nothing up', () => {
    expect(raffleForm(res(RAFFLE), money)).toEqual({
      state: 'ok', name: 'Christmas Raffle', currency: 'EUR',
      priceLines: ['1 ticket: €5.00', '3 tickets: €12.00', '5 tickets: €20.00'],
      presets: [1, 3, 5],
    })
  })

  it('never carries the sales, the buyers or the totals', () => {
    const text = JSON.stringify(raffleForm(res(RAFFLE), money))
    expect(text).not.toMatch(/example\.test|Alex|totals|sales/)
  })

  it('no raffle, a closed one and a failed read are each said', () => {
    expect(raffleForm(res(null), money)).toEqual({ state: 'none', note: 'This event has no raffle.' })
    expect(raffleForm(res({ ...RAFFLE, sales_open: false }), money)).toEqual({ state: 'closed', note: 'Raffle sales are closed.' })
    for (const bad of [NETWORK, HTML_502, BARE_500, null]) expect(raffleForm(bad, money)).toEqual({ state: 'failed', note: 'Could not load the raffle. Pull down to try again.' })
  })

  it('checks the form lightly, inside the route\'s own limits', () => {
    const good = { quantity: 3, name: ' Alex Example ', email: 'alex@example.test', method: 'card' }
    expect(raffleInput(good)).toEqual({ ok: true, input: { quantity: 3, name: 'Alex Example', email: 'alex@example.test', method: 'card', methodLabel: 'card' } })
    expect(raffleInput({ ...good, quantity: 0 }).ok).toBe(false)
    expect(raffleInput({ ...good, quantity: 501 }).error).toBe('Choose between 1 and 500 tickets.')
    expect(raffleInput({ ...good, name: '' }).ok).toBe(false)
    expect(raffleInput({ ...good, email: 'x' }).ok).toBe(false)
    expect(raffleInput({ ...good, method: 'cheque' })).toEqual({ ok: false, error: 'Choose cash or card.' })
    expect(raffleInput()).toEqual({ ok: false, error: 'Enter how many tickets.' })
    // The field's own text is taken as typed.
    expect(raffleInput({ ...good, quantity: '12' }).input.quantity).toBe(12)
    expect(raffleInput({ ...good, quantity: '' })).toEqual({ ok: false, error: RAFFLE_QUANTITY_EMPTY })
    expect(RAFFLE_METHODS.map((m) => m.id)).toEqual(['cash', 'card'])
    expect([clampQuantity('7'), clampQuantity(0), clampQuantity('x'), clampQuantity(9999), clampQuantity(2.9)]).toEqual([7, 1, 1, 500, 2])
  })
})

describe('raffle — the quantity field', () => {
  it('may be empty while typing, and takes digits only', () => {
    expect(quantityTyping('')).toBe('')
    expect(quantityTyping('1')).toBe('1')
    expect(quantityTyping('1a2')).toBe('12')
    expect(quantityTyping('-3.5')).toBe('35')
    expect(quantityTyping('123456')).toBe('1234')
    expect(quantityTyping(undefined)).toBe('')
    // Nothing is clamped while typing: 0 and 9999 stay as typed.
    expect(quantityTyping('0')).toBe('0')
    expect(quantityTyping('9999')).toBe('9999')
  })

  it('is held to 1..500 only when the field is left, and an empty field stays empty', () => {
    expect(quantityOnBlur('')).toBe('')
    expect(quantityOnBlur('0')).toBe('1')
    expect(quantityOnBlur('9999')).toBe('500')
    expect(quantityOnBlur('007')).toBe('7')
    expect([quantityOf(''), quantityOf('3'), quantityOf('0'), quantityOf('900')]).toEqual([null, 3, 1, 500])
  })

  it('the minus and plus buttons count from what is there, an empty field from nothing', () => {
    expect(quantityStep('', 1)).toBe('1')
    expect(quantityStep('', -1)).toBe('1')
    expect(quantityStep('3', 1)).toBe('4')
    expect(quantityStep('1', -1)).toBe('1')
    expect(quantityStep('500', 1)).toBe('500')
  })
})

describe('raffle — one request id per sale', () => {
  const sale = { quantity: 3, name: 'Alex Example', email: 'alex@example.test', method: 'cash', methodLabel: 'cash' }
  const mint = () => { mint.n = (mint.n || 0) + 1; return `id-${mint.n}` }

  it('the same sale keeps its id across Back and Next; any change makes a new one', () => {
    mint.n = 0
    const first = saleRequest(null, sale, mint)
    expect(first.id).toBe('id-1')
    // Back, then Next with nothing changed (after a lost answer, say).
    expect(saleRequest(first, { ...sale }, mint)).toBe(first)
    expect(saleRequest(first, { ...sale, name: ' Alex Example ', email: 'ALEX@example.test' }, mint)).toBe(first)
    for (const change of [{ quantity: 4 }, { name: 'Sam Example' }, { email: 'sam@example.test' }, { method: 'card' }]) {
      const next = saleRequest(first, { ...sale, ...change }, mint)
      expect(next.id, JSON.stringify(change)).not.toBe('id-1')
      expect(next.key).not.toBe(first.key)
    }
  })

  it('a recorded sale and "Sell more" start from nothing: the same buyer buying again is a new sale', () => {
    mint.n = 0
    const first = saleRequest(null, sale, mint)
    expect(saleRequest(null, sale, mint).id).not.toBe(first.id)
  })

  it('a missing id is never reused, and the default id is uuid-shaped', () => {
    expect(saleRequest({ key: saleRequest(null, sale, mint).key, id: '' }, sale, () => 'fresh').id).toBe('fresh')
    expect(saleRequest(null, sale).id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('raffle — the confirm step and the answer', () => {
  const input = { quantity: 3, name: 'Alex Example', email: 'alex@example.test', method: 'cash', methodLabel: 'cash' }
  const SALE = { id: 's1', buyer_name: 'Alex Example', buyer_email: 'alex@example.test', quantity: 3, total_cents: 1200, payment_method: 'cash', option_label: '3 for €12', first_ticket: 41, last_ticket: 43, email_status: 'sent' }

  it('says it charges nobody, in the agreed words', () => {
    const c = raffleConfirm(input)
    expect(c.lines.slice(0, 3)).toEqual([
      'This records a sale of 3 tickets to Alex Example, paid by cash.',
      'It does not charge anyone: take the money first.',
      'They are emailed their ticket numbers, where their email settings allow it.',
    ])
    expect(c.confirmLabel).toBe('Record sale')
    expect(raffleConfirm({ ...input, quantity: 1 }).lines[0]).toBe('This records a sale of 1 ticket to Alex Example, paid by cash.')
    expect(raffleConfirm(undefined).lines[0]).toMatch(/0 tickets to the buyer/)
  })

  it('after no answer, the confirm says a repeat is safe from this screen', () => {
    const c = raffleConfirm(input, { retry: true })
    expect(c.lines).toContain(RAFFLE_UNKNOWN_RETRY)
    expect(c.confirmLabel).toBe('Record sale again')
  })

  it('shows the server\'s numbers and the server\'s total', () => {
    const out = raffleOutcome({ success: true, data: { sale: SALE } }, { formatMoney: money, currency: 'EUR' })
    expect(out).toMatchObject({ kind: 'sold', tone: 'ok', title: 'Sale recorded' })
    expect(out.sale).toEqual({ numbers: '#041, #042, #043', buyer: 'Alex Example', tickets: '3 tickets', total: '€12.00', deal: '3 for €12', email: 'Their ticket numbers were emailed to them.', emailed: true })
  })

  it('an email that did not go says to tell them their numbers', () => {
    for (const status of ['suppressed', 'failed', 'skipped', null, undefined, 'queued']) {
      const out = raffleOutcome({ success: true, data: { sale: { ...SALE, email_status: status } } }, { formatMoney: money })
      expect(out.sale.emailed).toBe(false)
      expect(out.sale.email).toMatch(/Tell them their numbers\.$/)
    }
  })

  it('ticket numbers: one, a short run, a long run, and nothing for a bad pair', () => {
    expect(ticketNumbersText(7, 7)).toBe('#007')
    expect(ticketNumbersText(998, 1001)).toBe('#998, #999, #1000, #1001')
    expect(ticketNumbersText(1, 200)).toBe('#001 to #200')
    for (const [a, b] of [[null, 3], [3, 2], [0, 2], ['x', 'y'], [undefined, undefined]]) expect(ticketNumbersText(a, b)).toBe(null)
  })

  it('success without numbers claims only that it was recorded', () => {
    for (const data of [{}, { sale: {} }, { sale: { ...SALE, first_ticket: null } }, null]) {
      expect(raffleOutcome({ success: true, data }, { formatMoney: money })).toEqual({ kind: 'unclear', tone: 'warn', title: 'Sale recorded', detail: 'The ticket numbers did not come back. Find the sale in Raffle on the web.' })
    }
  })

  it('no answer never claims either outcome', () => {
    for (const res of [NETWORK, HTML_502, BARE_500, null, undefined, { success: false, status: 500, error: 'The sale was not recorded. Try again.' }]) {
      expect(raffleOutcome(res)).toEqual({ kind: 'unknown', tone: 'bad', title: 'No answer', detail: 'The sale may or may not have been recorded. Check Raffle on the web before selling again.' })
    }
    expect(RAFFLE_UNKNOWN).toBe('The sale may or may not have been recorded. Check Raffle on the web before selling again.')
  })

  it('a refusal shows the server\'s words', () => {
    expect(raffleOutcome({ success: false, status: 409, error: 'Raffle sales are closed.' })).toEqual({ kind: 'refused', tone: 'bad', title: 'Sale not recorded', detail: 'Raffle sales are closed.' })
    expect(raffleOutcome({ success: false, status: 403, error: 'Forbidden' }).detail).toBe('You cannot sell raffle tickets at this studio. It needs Events there.')
    // A 404 with the route's own sentence shows that sentence.
    expect(raffleOutcome({ success: false, status: 404, error: 'This event has no raffle yet.' })).toEqual({ kind: 'refused', tone: 'bad', title: 'Sale not recorded', detail: 'This event has no raffle yet.' })
    // A bare 404 (the event is not theirs to see) keeps the event wording.
    expect(raffleOutcome({ success: false, status: 404, error: 'Not found' }).detail).toBe('That event was not found. Go back and open it again.')
    expect(raffleOutcome({ success: false, status: 400, error: 'Validation failed', issues: [] }).kind).toBe('refused')
  })

  it('a request id is uuid-shaped with or without crypto', () => {
    const shape = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    expect(newRequestId(null, () => 0.5)).toMatch(shape)
    expect(newRequestId({ getRandomValues: (b) => b.fill(7) })).toMatch(shape)
    expect(newRequestId({ randomUUID: () => 'c0000000-0000-4000-8000-0000000000c1' })).toBe('c0000000-0000-4000-8000-0000000000c1')
    expect(newRequestId(null, () => 0.1)).not.toBe(newRequestId(null, () => 0.9))
  })
})
