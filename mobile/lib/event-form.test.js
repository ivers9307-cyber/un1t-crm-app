import { describe, it, expect } from 'vitest'
import { KINDS } from '../../src/components/race-event-form/kinds'
import { EventCreateSchema, EventUpdateSchema } from '../../src/lib/event-save-schemas'
import {
  DEFAULT_STAFF, FORM_KINDS, addSession, blankEventForm, bookedLine, canRemoveSession, createBody, detailSummaries, editElsewhere,
  emailState, eurosText, eventPatch, eventSetup, firstProblemPage, formErrors, formFromEvent, formWords, isBareDraft, isFormDirty, parseEuros,
  photoChange, removeSession, saleCard, saleConfirmLines, saveErrorText, setupRows, sizeOptions, toggleSize, updateSession, warningText,
} from './event-form'

const W1 = 'b0000000-0000-4000-8000-0000000000b1'
const W2 = 'b0000000-0000-4000-8000-0000000000b2'
const LOC = 'a0000000-0000-4000-8000-0000000000a1'
const ROW = {
  id: 'e0000000-0000-4000-8000-0000000000e1', location_id: LOC, name: 'Rowing technique workshop', kind: 'workshop', description: 'Two hours.',
  race_date: '2027-01-09', active: false, capacity_mode: 'people', host_id: null, allowed_team_sizes: [1, 2, 4],
  non_member_fee_cents: 2500, member_pricing_enabled: true, member_fee_cents: 2000, hero_image_url: 'https://files.example.test/hero.jpg',
  confirmation_email_subject: 'You are in', confirmation_email_intro: null, pricing_tiers: [{ price_cents: 1500 }],
  waves: [{ id: W2, start_time: '13:00:00', capacity: 24, label: 'Late', display_order: 1 }, { id: W1, start_time: '10:00:00', capacity: 24, label: null, display_order: 0 }],
  registrations: [
    { id: 'r1', status: 'confirmed', wave_id: W1, teams: { team_members: [{ name: 'Alex Example', email: 'alex@example.test' }] } },
    { id: 'r2', status: 'pending_payment', wave_id: W1 },
    { id: 'r3', status: 'cancelled', wave_id: W2 },
  ],
}
const setup = (over = {}) => eventSetup({ ...ROW, ...over })
const filled = (over = {}) => ({ ...blankEventForm(), name: ' Rowing ', date: '2027-01-09', price: '25', sessions: [{ key: 's1', id: null, time: '10', places: '24', label: null, booked: 0 }], ...over })

describe('money', () => {
  it('reads what people type', () => {
    expect(['25', '€25', '25.50', '25,5', '0', ' 19.99 '].map(parseEuros)).toEqual([2500, 2500, 2550, 2550, 0, 1999])
    expect(parseEuros('')).toBeNull()
    for (const bad of ['abc', '-5', '1.234', '1,000.50']) expect(parseEuros(bad)).toBeNaN()
  })
  it('writes it back', () => {
    expect([2500, 2550, 0, null].map(eurosText)).toEqual(['25', '25.50', '0', ''])
  })
})

describe('a new event', () => {
  it('uses the website\'s own staffing defaults for every kind it offers', () => {
    for (const k of FORM_KINDS) expect(DEFAULT_STAFF[k], k).toBe(KINDS.find((x) => x.value === k).defaultStaffRequired)
  })
  it('is sent as a draft the server accepts', () => {
    const body = createBody(filled(), LOC)
    expect(EventCreateSchema.safeParse(body).error).toBeUndefined()
    expect(body).toMatchObject({
      name: 'Rowing', kind: 'workshop', active: false, capacity_mode: 'people', staff_required: 1, race_date: '2027-01-09', description: null,
      non_member_fee_cents: 2500, member_pricing_enabled: false, member_fee_cents: null, confirmation_email_subject: null,
      waves: [{ start_time: '10:00', capacity: 24, label: null, display_order: 0 }],
    })
  })
  it('a race counts teams, and an empty price and capacity mean free and no limit', () => {
    const body = createBody(filled({ kind: 'race', price: '', sessions: [{ key: 's1', id: null, time: '9:30', places: '', label: null, booked: 0 }] }), LOC)
    expect(body).toMatchObject({ capacity_mode: 'teams', staff_required: 4, non_member_fee_cents: null, waves: [{ start_time: '09:30', capacity: null }] })
  })
  it('puts sessions in time order', () => {
    const f = addSession(filled())
    // A change worked out from the session as it is now, not as it was drawn.
    expect(updateSession(updateSession(f, f.sessions[1].key, { time: '9' }), f.sessions[1].key, (x) => ({ time: `${x.time}am` })).sessions[1].time).toBe('9am')
    const g = updateSession(f, f.sessions[1].key, { time: '8am' })
    expect(createBody(g, LOC).waves.map((w) => [w.start_time, w.display_order])).toEqual([['08:00', 0], ['10:00', 1]])
  })
})

describe('checking', () => {
  it('names each thing that is missing', () => {
    const f = blankEventForm()
    const e = formErrors(f)
    expect(e).toEqual({ name: 'Give the event a name.', date: 'Choose a date.', sessions: { s1: { time: 'Add a start time.' } } })
    expect(firstProblemPage(e, f)).toBe('main')
  })
  it('passes a filled form', () => {
    expect(formErrors(filled())).toEqual({})
    expect(firstProblemPage({}, filled())).toBeNull()
  })
  it('refuses two sessions at one time, however they are typed', () => {
    let f = addSession(filled())
    f = updateSession(f, 's2', { time: '10am' })
    const e = formErrors(f)
    expect(e.sessions.s2.time).toBe('Another session starts at 10:00.')
    expect(firstProblemPage(e, f)).toBe('sessions')
  })
  it('refuses bad numbers', () => {
    const e = formErrors(filled({ price: 'ten', sessions: [{ key: 's1', time: '25:00', places: '2.5', booked: 0 }] }))
    expect(e.price).toMatch(/Type a price/)
    expect(e.sessions.s1).toEqual({ time: 'Type a time like 10:00.', places: expect.stringMatching(/whole number/) })
    expect(formErrors(filled({ sessions: [{ key: 's1', time: '10', places: '0', booked: 0 }] })).sessions.s1.places).toBeTruthy()
  })
  it('asks for the member price once it is switched on, and takes 0', () => {
    const e = formErrors(filled({ memberOn: true }))
    expect(firstProblemPage(e, filled({ memberOn: true }))).toBe('member')
    expect(formErrors(filled({ memberOn: true, memberPrice: '0' }))).toEqual({})
  })
  it('a race needs a team size; nothing else does', () => {
    expect(formErrors(filled({ kind: 'race', sizes: [] })).sizes).toBeTruthy()
    expect(formErrors(filled({ sizes: [] })).sizes).toBeUndefined()
  })
})

describe('a saved event', () => {
  it('keeps no name or email address from its entries', () => {
    const s = setup()
    expect(JSON.stringify(s)).not.toMatch(/alex|registrations/i)
    expect(s).toMatchObject({ booked: 2, bookedByWave: { [W1]: 2 } })
  })
  it('opened and saved untouched, sends nothing', () => {
    const f = formFromEvent(setup())
    expect(eventPatch(f, formFromEvent(setup()))).toEqual({})
    expect(isFormDirty(f, formFromEvent(setup()))).toBe(false)
  })
  it('sends only what changed, and never a website-only setting', () => {
    const o = formFromEvent(setup())
    expect(eventPatch({ ...o, price: '30' }, o)).toEqual({ non_member_fee_cents: 3000 })
  })
  it('a changed session keeps every session\'s id and label', () => {
    const o = formFromEvent(setup())
    const patch = eventPatch(updateSession(o, W1, { places: '30' }), o)
    expect(patch).toEqual({ waves: [
      { id: W1, start_time: '10:00', capacity: 30, label: null, display_order: 0 },
      { id: W2, start_time: '13:00', capacity: 24, label: 'Late', display_order: 1 },
    ] })
    expect(EventUpdateSchema.safeParse(patch).success).toBe(true)
  })
  it('a session people have booked cannot be taken away, an empty one can', () => {
    const o = formFromEvent(setup())
    expect(canRemoveSession(o, o.sessions[0])).toBe(false)
    expect(removeSession(o, W1)).toBe(o)
    const left = removeSession(o, W2)
    expect(left.sessions.map((s) => s.id)).toEqual([W1])
    expect(removeSession(left, W1)).toBe(left)
  })
  it('member pricing with no stored price has always been free, and stays unsent', () => {
    const o = formFromEvent(setup({ member_fee_cents: null }))
    expect(o.memberPrice).toBe('0')
    expect(formErrors(o)).toEqual({})
    expect(eventPatch({ ...o, name: 'New' }, o)).toEqual({ name: 'New' })
  })
  it('a hosted event and a sign-up form are changed on the website', () => {
    expect(editElsewhere(setup())).toBeNull()
    expect(editElsewhere(setup({ host_id: 'h1' }))).toMatch(/host/)
    expect(editElsewhere(setup({ kind: 'lead_gen' }))).toMatch(/sign-up form/)
  })
  it('knows what happened to the photo', () => {
    const o = formFromEvent(setup())
    expect(photoChange(o, o)).toBeNull()
    expect(photoChange({ ...o, photo: { url: null, picked: null } }, o)).toBe('remove')
    expect(photoChange({ ...o, photo: { url: null, picked: { uri: 'x' } } }, o)).toBe('upload')
    expect(photoChange(blankEventForm(), null)).toBeNull()
  })
})

describe('team sizes', () => {
  it('keeps a size the website set', () => {
    const f = { ...blankEventForm(), sizes: [2, 3] }
    expect(sizeOptions(f)).toEqual([1, 2, 3, 4, 6])
    expect(toggleSize(f, 1).sizes).toEqual([1, 2, 3])
    expect(toggleSize(f, 3).sizes).toEqual([2])
  })
})

describe('words', () => {
  it('labels follow the kind and the number of sessions', () => {
    expect(formWords(filled()).time).toBe('Start time')
    expect(formWords(addSession(filled())).time).toBe('First session')
    expect(formWords(filled({ kind: 'race' }))).toMatchObject({ time: 'First wave', places: 'Teams', sessionsTitle: 'Waves', addSession: 'Add a wave' })
  })
  it('sums up each page', () => {
    expect(detailSummaries(blankEventForm())).toEqual({ photo: 'None yet', member: 'Same price for everyone', sessions: 'One session', emails: 'Usual wording' })
    expect(detailSummaries(formFromEvent(setup()))).toEqual({ photo: 'Photo added', member: '€20 per person', sessions: '2 sessions, 10:00, 13:00', emails: '1 of 5 reworded' })
    expect(emailState({ subject: ' ', intro: '', template: false })).toBe('Usual')
    expect(emailState({ subject: '', intro: '', template: true })).toBe('Reworded')
  })
  it('lists the details', () => {
    expect(Object.fromEntries(setupRows(setup()).map((r) => [r.label, r.value]))).toEqual({
      Type: 'Workshop', Date: 'Saturday 9 January', Sessions: '10:00 and 13:00', Places: '48 places', Price: '€25 per person',
      'Member price': '€20 per person', Photo: 'Added', Emails: '1 of 5 reworded',
    })
    const race = setupRows(setup({ kind: 'race', capacity_mode: 'teams', waves: [{ id: W1, start_time: '09:00:00', capacity: null }] }))
    expect(race.find((r) => r.label === 'Teams').value).toBe('No limit')
    expect(race.find((r) => r.label === 'People in a team').value).toBe('1, 2, 4')
  })
  it('says where it stands and what going on sale means', () => {
    const card = (over, today = '2027-01-01') => saleCard(setup(over), { today })
    expect(card({ registrations: [] })).toMatchObject({ title: 'Saved as a draft', canPutOnSale: true, canShare: false })
    expect(card({})).toMatchObject({ title: 'Off sale', canPutOnSale: true })
    expect(card({ active: true })).toMatchObject({ title: 'On sale now', canPutOnSale: false, canShare: true })
    expect(card({ active: true, booking_state: 'open' }, '2027-01-09').title).toBe('On sale now')
    expect(card({ active: true, booking_state: 'closed' }).title).toBe('Booking is closed')
    expect(card({ active: true, booking_state: 'not_yet_open' }).title).toBe('Booking opens later')
    expect(card({ active: true }, '2027-01-10')).toMatchObject({ title: 'This event is over', canShare: false })
    expect(card({}, '2027-01-10').canPutOnSale).toBe(false)
    expect(isBareDraft(setup({ registrations: [] }))).toBe(true)
    expect(isBareDraft(setup())).toBe(false)
    expect(isBareDraft(null)).toBe(false)
    expect(saleConfirmLines(setup())).toEqual(['Rowing technique workshop', 'Saturday 9 January at 10:00 and 13:00', '48 places, €25 per person', 'Members: €20 per person'])
    expect(bookedLine(setup())).toMatch(/^2 bookings have/)
    expect(bookedLine(setup({ registrations: [] }))).toBeNull()
  })
  it('a lost answer to a create says to check first', () => {
    expect(saveErrorText({ transport: true, error: 'Network error: x' }, { creating: true })).toMatch(/Check the events list/)
    expect(saveErrorText({ transport: true, error: 'x' })).toMatch(/connection/)
    expect(saveErrorText({ success: false, error: 'This event cannot go on sale yet: Set the date.' })).toMatch(/cannot go on sale/)
    expect(warningText({ warnings: [{ message: 'The date has passed.' }] })).toBe('The date has passed.')
    expect(warningText({})).toBeNull()
  })
})
