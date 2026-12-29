// HOSTAPP.1 — the event form for a host's own event. What it sends is judged
// by the host portal's real schema.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { HOST_EVENT_KINDS, HostEventSchema } from '../../src/lib/host-events'
import {
  FORM_KINDS, addSession, blankEventForm, canAddSession, chooseVenue, createBody, detailSummaries, editElsewhere, emailsOf, eventPatch,
  firstProblemPage, formErrors, formFromEvent, hostEventSetup, saleCard, saleConfirmLines, saveErrorText, setupRows,
} from './event-form'
import { eventSides } from './event-sides'

const api = vi.hoisted(() => vi.fn(async () => ({ success: true, data: {} })))
vi.mock('./api', () => ({ api }))
vi.mock('./upload-slots', () => ({ readPickedFiles: vi.fn(), resolvePhotoMime: vi.fn(), uploadToSlots: vi.fn() }))
const calls = await import('./event-form-api')
const door = await import('./event-checkin-api')

const S1 = 'a0000000-0000-4000-8000-0000000000a1'
const W1 = 'b0000000-0000-4000-8000-0000000000b1'
const STUDIO = { id: S1, name: 'Studio A', address: 'Main Street' }
const ROW = {
  id: 'e1', host_id: 'h1', status: 'published', active: true, kind: 'workshop', name: 'Run clinic', race_date: '2027-01-09', allowed_team_sizes: [1],
  non_member_fee_cents: 1500, venue_location_id: S1, venue_name: 'Studio A', venue_address: 'Main Street', waves: [{ id: W1, start_time: '10:00:00', capacity: 20 }],
  registrations: [{ id: 'r1', status: 'confirmed', wave_id: W1 }], booking_state: 'open', rating_email_subject: 'How was it?',
}
const filled = (over = {}) => ({
  ...blankEventForm({ mine: true }), name: 'Run clinic', date: '2027-01-09', price: '15', venue: { studioId: null, name: 'The park', address: '' },
  sessions: [{ key: 's1', id: null, time: '10', places: '20', label: null, booked: 0 }], ...over,
})
beforeEach(() => { api.mockClear() })

describe('a host\'s event on the form', () => {
  it('offers only kinds a host may make', () => {
    for (const k of FORM_KINDS) expect(HOST_EVENT_KINDS).toContain(k)
  })
  it('makes a body the host portal accepts, for every kind', () => {
    for (const kind of FORM_KINDS) expect(HostEventSchema.safeParse(createBody(filled({ kind }), null)).error, kind).toBeUndefined()
    expect(createBody(filled(), null)).toMatchObject({ ticket_price_cents: 1500, venue_name: 'The park', venue_address: null, venue_location_id: null, sessions: [{ start_time: '10:00', capacity: 20 }] })
    expect(createBody(filled({ price: '' }), null).ticket_price_cents).toBe(0)
  })
  it('sends nothing only a studio sets', () => {
    expect(Object.keys(createBody(filled(), null)).filter((k) => /member|active|location_id$|staff|waves/.test(k))).toEqual(['venue_location_id'])
  })
  it('has the three emails a host may reword, and no member price', () => {
    expect(emailsOf(filled()).map((e) => e.key)).toEqual(['confirmation', 'reminder', 'rating'])
    const setup = hostEventSetup(ROW)
    expect(detailSummaries(formFromEvent(setup)).emails).toBe('1 of 3 reworded')
    expect(setupRows(setup).map((r) => r.label)).not.toContain('Member price')
    expect(setupRows(setup).find((r) => r.label === 'Held at').value).toBe('Studio A')
  })
  it('needs a place to hold it and how many can book', () => {
    const bad = filled({ venue: { studioId: null, name: ' ', address: '' }, sessions: [{ key: 's1', id: null, time: '10', places: '', label: null, booked: 0 }] })
    const errors = formErrors(bad)
    expect(errors.venue).toBe('Say where it is held.')
    expect(errors.sessions.s1.places).toBe('Type how many can book.')
    expect(firstProblemPage(errors, bad)).toBe('main')
    expect(formErrors(filled({ price: '10001' })).price).toBeTruthy()
    expect(firstProblemPage(formErrors(filled()), filled())).toBeNull()
  })
  it('a studio brings its name and address; somewhere else starts empty', () => {
    const at = chooseVenue(filled(), STUDIO)
    expect(at.venue).toEqual({ studioId: S1, name: 'Studio A', address: 'Main Street' })
    expect(chooseVenue(at, STUDIO)).toBe(at)
    expect(chooseVenue(at, null).venue).toEqual({ studioId: null, name: '', address: '' })
  })
  it('stops at twelve sessions', () => {
    let f = filled()
    for (let i = 0; i < 20; i += 1) f = addSession(f)
    expect(f.sessions).toHaveLength(12)
    expect(canAddSession(f)).toBe(false)
  })
  it('an edit sends only what changed', () => {
    const original = formFromEvent(hostEventSetup(ROW))
    expect(eventPatch(original, original)).toEqual({})
    expect(eventPatch({ ...original, name: 'Hill clinic' }, original)).toEqual({ name: 'Hill clinic' })
    const moved = eventPatch(chooseVenue(original, null), original)
    expect(moved).toMatchObject({ venue_location_id: null })
  })
})

describe('where it stands', () => {
  const card = (over) => saleCard(hostEventSetup({ ...ROW, ...over }), { today: '2027-01-01' })
  it('is on sale only when published and not switched off by the studio', () => {
    expect(card()).toMatchObject({ title: 'On sale now', canShare: true })
    expect(card({ active: false })).toMatchObject({ title: 'Off sale', canPutOnSale: false })
    expect(card({ status: 'draft', registrations: [] })).toMatchObject({ title: 'Saved as a draft', canPutOnSale: true, canShare: false })
  })
  it('the check names the place', () => {
    expect(saleConfirmLines(hostEventSetup(ROW))).toEqual(expect.arrayContaining(['Studio A']))
  })
  it('is edited here, while a host\'s event on the studio side is not', () => {
    expect(editElsewhere(hostEventSetup(ROW))).toBeNull()
    expect(editElsewhere({ ...ROW })).toMatch(/run by a host/)
  })
  it('says the sentence, not the code', () => {
    expect(saveErrorText({ success: false, error: 'studio_locked', message: 'The studio is fixed.' })).toBe('The studio is fixed.')
  })
})

describe('what is asked of the server', () => {
  it('"My events" uses only the host\'s routes', async () => {
    api.mockResolvedValue({ success: true, data: ROW })
    await calls.listMyEvents()
    await calls.getEventSetup('e1', { mine: true })
    await calls.createEvent({}, { mine: true })
    await calls.updateEvent('e1', { name: 'x' }, { mine: true })
    await calls.publishMyEvent('e1')
    await door.getCheckinRoster('e1', { mine: true })
    await door.checkInMember('e1', { teamMemberId: 'm1', registrationId: 'r1', mine: true })
    await door.undoCheckInMember('e1', { teamMemberId: 'm1', registrationId: 'r1', mine: true })
    await door.checkInWholeTeam('e1', { registrationId: 'r1', mine: true })
    await door.scanCheckin('e1', { token: 't', mine: true })
    for (const [url] of api.mock.calls) expect(url).toMatch(/^\/api\/(host\/events|mobile\/host-events)/)
    expect(api.mock.calls.find(([, o]) => o?.method === 'PATCH')).toEqual(['/api/host/events/e1', expect.objectContaining({ body: { name: 'x' } })])
    expect(api.mock.calls.at(-1)).toEqual(['/api/host/events/e1/checkin', { method: 'POST', body: { code: 't' } }])
  })
  it('the studio\'s own events never touch them', async () => {
    api.mockResolvedValue({ success: true, data: ROW })
    await calls.getEventSetup('e1', {})
    await calls.updateEvent('e1', {}, {})
    await door.getCheckinRoster('e1', {})
    await door.scanCheckin('e1', { token: 't' })
    for (const [url] of api.mock.calls) expect(url).toMatch(/^\/api\/events\//)
  })
  it('the door list carries the event for its heading', async () => {
    api.mockImplementation(async (url) => (url.includes('checkin') ? { success: true, data: { registrations: [], counts: { expected: 0 } } } : { success: true, data: ROW }))
    const res = await door.getCheckinRoster('e1', { mine: true })
    expect(res.data).toMatchObject({ event: { name: 'Run clinic', isRace: false }, counts: { expected: 0 } })
  })
})

describe('whose events', () => {
  it('studio, own, both or neither', () => {
    expect(eventSides({ studio: true, host: null })).toEqual(['studio'])
    expect(eventSides({ studio: false, host: { id: 'h1' } })).toEqual(['mine'])
    expect(eventSides({ studio: true, host: { id: 'h1' } })).toEqual(['studio', 'mine'])
    expect(eventSides({ studio: false, host: null })).toEqual([])
  })
})
