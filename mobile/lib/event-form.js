// EVENTFORM.APP — the rules of the staff app's event form (create and edit).
//
// Pure: no React, no network. The screens draw what these functions answer.
// The form holds what a person typed; `eventBody` turns it into the fields
// POST /api/events takes, and `eventPatch` sends an edit only the fields that
// changed, so settings the phone does not show (early bird prices, sign-up
// questions, the booking window…) are never touched from here.
//
// HOSTAPP.1 — `mine` marks the event of a host the person is linked to ("My
// events"). A host says where it is held, sets a number of places, has no member
// price and three emails; the body is the host portal's (HostEventSchema).
import { eventKindLabel, isRaceKind } from 'shared/events'
import { eventDayParts } from 'shared/event-list'
import { parseTimeInput } from './availability-form'

/** The kinds the phone can make. Lead Gen has no date or time: website only. */
export const FORM_KINDS = Object.freeze(['workshop', 'masterclass', 'seminar', 'open_day', 'race'])
/** The website form's own staffing defaults (race-event-form/kinds.js). */
export const DEFAULT_STAFF = Object.freeze({ workshop: 1, masterclass: 1, seminar: 1, open_day: 2, race: 4 })
export const TEAM_SIZES = Object.freeze([1, 2, 4, 6])
const DEFAULT_SIZES = Object.freeze([1, 2, 4])

export const NAME_MAX = 200
export const TEXT_MAX = 4000
const CAPACITY_MAX = 10000
const SESSIONS_MAX = 50
const HOST_SESSIONS_MAX = 12
const HOST_PRICE_MAX = 1000000
const HOST_SUBJECT_MAX = 300
const VENUE_MAX = 200
const ADDRESS_MAX = 500

/** `key` is the column prefix: `<key>_email_subject`, `<key>_email_intro`. */
export const EVENT_EMAILS = Object.freeze([
  { key: 'confirmation', label: 'Booking confirmation', when: 'As soon as someone books', hint: 'Put {{manage_url}} in your message to keep the link people use to change their booking.' },
  { key: 'reminder', label: 'Reminder', when: '3 days and 1 day before' },
  { key: 'moved', label: 'Booking moved', when: 'When a booking changes event' },
  { key: 'gap', label: 'Pay the difference', when: 'When a move costs more' },
  { key: 'waitlist', label: 'Waiting list offer', when: 'When a place opens up' },
])

export const HOST_EMAILS = Object.freeze([
  { key: 'confirmation', label: 'Booking confirmation', when: 'As soon as someone books' },
  EVENT_EMAILS.find((e) => e.key === 'reminder'),
  { key: 'rating', label: 'Rating request', when: 'After the event' },
])
export const emailsOf = (form) => (form.mine ? HOST_EMAILS : EVENT_EMAILS)

const blankEmails = (list) => Object.fromEntries(list.map((e) => [e.key, { subject: '', intro: '', template: false }]))
const newSession = (key, places = '') => ({ key, id: null, time: '', places, label: null, booked: 0 })

export function blankEventForm({ mine = false } = {}) {
  return {
    ...(mine ? { mine: true, venue: { studioId: null, name: '', address: '' } } : {}),
    kind: 'workshop',
    name: '',
    date: '',
    price: '',
    sizes: [...DEFAULT_SIZES],
    description: '',
    photo: { url: null, picked: null },
    memberOn: false,
    memberPrice: '',
    sessions: [newSession('s1')],
    emails: blankEmails(mine ? HOST_EMAILS : EVENT_EMAILS),
  }
}

// ── money ───────────────────────────────────────────────────────────────────

/** '25', '€25', '25.50', '25,5' → cents; '' → null (free); anything else → NaN. */
export function parseEuros(text) {
  const s = String(text ?? '').replace(/[€\s]/g, '').replace(',', '.')
  if (!s) return null
  return /^\d{1,6}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN
}

/** 2500 → '25', 2550 → '25.50', null → ''. */
export function eurosText(cents) {
  if (!Number.isFinite(cents)) return ''
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
}

export function priceWords(cents) {
  return cents > 0 ? `€${eurosText(cents)} per person` : 'Free'
}

// ── reading a saved event ───────────────────────────────────────────────────

const byTime = (a, b) => String(a.start_time || '').localeCompare(String(b.start_time || ''))

/**
 * GET /api/events/[id]'s row → what the phone keeps. The entries carry names
 * and email addresses; only how many there are leaves this function.
 */
export function eventSetup(row) {
  if (!row?.id) return null
  const { registrations, ...event } = row
  const live = (registrations || []).filter((r) => r && r.status !== 'cancelled')
  const bookedByWave = {}
  for (const r of live) if (r.wave_id) bookedByWave[r.wave_id] = (bookedByWave[r.wave_id] || 0) + 1
  return { ...event, waves: [...(event.waves || [])].sort(byTime), booked: live.length, bookedByWave }
}

/**
 * The same for GET /api/mobile/host-events/[id]. A host's event is public only
 * when it is published AND the studio has not switched it off (`held`).
 */
export function hostEventSetup(row) {
  const setup = eventSetup(row)
  if (!setup) return null
  const published = setup.status === 'published'
  return { ...setup, mine: true, active: published && setup.active === true, held: published && setup.active !== true }
}

/** Why this event is not edited here, or null when it can be. */
export function editElsewhere(setup) {
  if (setup?.host_id && !setup.mine) return 'This event is run by a host. Change it on the website.'
  if (!FORM_KINDS.includes(setup?.kind || 'race')) return 'This is a sign-up form with no date. Change it on the website.'
  return null
}

export function formFromEvent(setup) {
  const form = blankEventForm({ mine: setup.mine })
  const waves = setup.waves || []
  return {
    ...form,
    ...(setup.mine ? { venue: { studioId: setup.venue_location_id || null, name: setup.venue_name || '', address: setup.venue_address || '' } } : {}),
    kind: setup.kind || 'race',
    name: setup.name || '',
    date: setup.race_date || '',
    price: eurosText(setup.non_member_fee_cents),
    sizes: setup.allowed_team_sizes?.length ? [...setup.allowed_team_sizes].sort((a, b) => a - b) : [...DEFAULT_SIZES],
    description: setup.description || '',
    photo: { url: setup.hero_image_url || null, picked: null },
    memberOn: Boolean(setup.member_pricing_enabled),
    // On with no price stored has always charged members nothing.
    memberPrice: setup.member_pricing_enabled ? eurosText(setup.member_fee_cents ?? 0) : eurosText(setup.member_fee_cents),
    sessions: waves.length
      ? waves.map((w) => ({
          key: w.id,
          id: w.id,
          time: String(w.start_time || '').slice(0, 5),
          places: w.capacity == null ? '' : String(w.capacity),
          label: w.label || null,
          booked: setup.bookedByWave?.[w.id] || 0,
        }))
      : form.sessions,
    emails: Object.fromEntries(emailsOf(form).map(({ key }) => [key, {
      subject: setup[`${key}_email_subject`] || '',
      intro: setup[`${key}_email_intro`] || '',
      template: Boolean(setup[`${key}_email_template_id`]),
    }])),
  }
}

// ── the sessions ────────────────────────────────────────────────────────────

export const canAddSession = (form) => form.sessions.length < (form.mine ? HOST_SESSIONS_MAX : SESSIONS_MAX)

export function addSession(form) {
  if (!canAddSession(form)) return form
  const n = form.sessions.reduce((max, s) => Math.max(max, Number(/^s(\d+)$/.exec(s.key)?.[1]) || 0), 0)
  const last = form.sessions[form.sessions.length - 1]
  return { ...form, sessions: [...form.sessions, newSession(`s${n + 1}`, last?.places || '')] }
}

/** `patch` is what changed, or (session) => what changed. */
export function updateSession(form, key, patch) {
  return { ...form, sessions: form.sessions.map((s) => (s.key === key ? { ...s, ...(typeof patch === 'function' ? patch(s) : patch) } : s)) }
}

/**
 * A session with bookings is never taken away here: the server would leave
 * those people with no time at all.
 */
export function canRemoveSession(form, session) {
  return form.sessions.length > 1 && !(session.booked > 0)
}

export function removeSession(form, key) {
  const session = form.sessions.find((s) => s.key === key)
  return session && canRemoveSession(form, session) ? { ...form, sessions: form.sessions.filter((s) => s.key !== key) } : form
}

export function toggleSize(form, size) {
  const sizes = form.sizes.includes(size) ? form.sizes.filter((n) => n !== size) : [...form.sizes, size]
  return { ...form, sizes: sizes.sort((a, b) => a - b) }
}

/** The usual sizes, plus any other the event already allows. */
export function sizeOptions(form) {
  return [...new Set([...TEAM_SIZES, ...form.sizes])].sort((a, b) => a - b)
}

// ── checking ────────────────────────────────────────────────────────────────

const capacityOf = (text) => {
  const s = String(text ?? '').trim()
  if (!s) return null
  const n = /^\d+$/.test(s) ? Number(s) : NaN
  return n >= 1 && n <= CAPACITY_MAX ? n : NaN
}

/** Where it is held: one of the studios (its name and address come along), or null for somewhere else. */
export function chooseVenue(form, studio) {
  if ((studio?.id || null) === form.venue.studioId) return form
  return { ...form, venue: studio ? { studioId: studio.id, name: studio.name, address: studio.address || '' } : { studioId: null, name: '', address: '' } }
}

/**
 * Everything wrong with the form, by field: { name, date, price, venue, sizes,
 * description, member, sessions: { [key]: { time, places } }, emails }. Empty
 * when it can be saved. Two sessions at one time are refused by the server too.
 */
export function formErrors(form) {
  const race = isRaceKind(form.kind)
  const out = {}
  const name = form.name.trim()
  if (!name) out.name = 'Give the event a name.'
  else if (name.length > NAME_MAX) out.name = `Keep the name under ${NAME_MAX} characters.`
  if (!form.date) out.date = 'Choose a date.'
  if (Number.isNaN(parseEuros(form.price))) out.price = 'Type a price like 25 or 25.50, or leave it empty for free.'
  else if (form.mine && parseEuros(form.price) > HOST_PRICE_MAX) out.price = 'The most a ticket can cost is €10,000.'
  if (form.mine) {
    const { name: place, address } = form.venue
    if (!place.trim()) out.venue = 'Say where it is held.'
    else if (place.trim().length > VENUE_MAX || address.trim().length > ADDRESS_MAX) out.venue = 'Keep the place and its address shorter.'
  }
  if (race && form.sizes.length === 0) out.sizes = 'Choose at least one team size.'
  if (form.description.length > TEXT_MAX) out.description = `Keep the description under ${TEXT_MAX} characters.`
  if (form.memberOn) {
    const cents = parseEuros(form.memberPrice)
    if (cents === null || Number.isNaN(cents)) out.member = 'Type what members pay, or 0 if it is free for them.'
  }
  const sessions = {}
  const seen = new Set()
  for (const s of form.sessions) {
    const row = {}
    const time = parseTimeInput(s.time)
    if (!time) row.time = String(s.time).trim() ? 'Type a time like 10:00.' : 'Add a start time.'
    else if (seen.has(time)) row.time = `Another ${race ? 'wave' : 'session'} starts at ${time}.`
    if (time) seen.add(time)
    const places = capacityOf(s.places)
    if (form.mine && !(places >= 1)) row.places = 'Type how many can book.'
    else if (Number.isNaN(places)) row.places = 'Type a whole number, or leave it empty for no limit.'
    if (row.time || row.places) sessions[s.key] = row
  }
  if (Object.keys(sessions).length) out.sessions = sessions
  const subjectMax = form.mine ? HOST_SUBJECT_MAX : TEXT_MAX
  if (emailsOf(form).some(({ key }) => form.emails[key].subject.length > subjectMax || form.emails[key].intro.length > TEXT_MAX)) {
    out.emails = form.mine ? `Keep each subject under ${HOST_SUBJECT_MAX} characters and each message under ${TEXT_MAX}.` : `Keep each email under ${TEXT_MAX} characters.`
  }
  return out
}

/** Where the first problem is: 'main' or the page it sits on; null when none. */
export function firstProblemPage(errors, form) {
  if (errors.name || errors.date || errors.venue || errors.price || errors.sizes || errors.description) return 'main'
  // With one session its fields are on the main page.
  if (errors.sessions) return form.sessions.length > 1 ? 'sessions' : 'main'
  if (errors.member) return 'member'
  if (errors.emails) return 'emails'
  return null
}

// ── what is sent ────────────────────────────────────────────────────────────

const textOrNull = (s) => String(s || '').trim() || null

function hostEventBody(form) {
  return {
    name: form.name.trim(),
    description: textOrNull(form.description),
    race_date: form.date,
    allowed_team_sizes: [...form.sizes],
    ticket_price_cents: parseEuros(form.price) ?? 0,
    venue_name: form.venue.name.trim(),
    venue_address: textOrNull(form.venue.address),
    venue_location_id: form.venue.studioId,
    sessions: form.sessions
      .map((s) => ({ ...(s.id ? { id: s.id } : {}), start_time: parseTimeInput(s.time), capacity: capacityOf(s.places), label: s.label || null }))
      .sort(byTime),
    ...emailBody(form),
  }
}

const emailBody = (form) => Object.fromEntries(emailsOf(form).flatMap(({ key }) => [
  [`${key}_email_subject`, textOrNull(form.emails[key].subject)],
  [`${key}_email_intro`, textOrNull(form.emails[key].intro)],
]))

/** The fields both a create and an edit send. The form has passed formErrors. */
export function eventBody(form) {
  if (form.mine) return hostEventBody(form)
  return {
    name: form.name.trim(),
    description: textOrNull(form.description),
    race_date: form.date,
    allowed_team_sizes: [...form.sizes],
    non_member_fee_cents: parseEuros(form.price),
    member_pricing_enabled: form.memberOn,
    member_fee_cents: form.memberOn ? parseEuros(form.memberPrice) : null,
    waves: form.sessions
      .map((s) => ({ ...(s.id ? { id: s.id } : {}), start_time: parseTimeInput(s.time), capacity: capacityOf(s.places), label: s.label || null }))
      .sort(byTime)
      .map((w, i) => ({ ...w, display_order: i })),
    ...emailBody(form),
  }
}

/** A new event is a draft: a staff-made event is hidden while it is not active. */
export function createBody(form, locationId) {
  // The host route makes every event a draft at the host's own place.
  if (form.mine) return { ...eventBody(form), kind: form.kind }
  return {
    ...eventBody(form),
    location_id: locationId,
    kind: form.kind,
    capacity_mode: isRaceKind(form.kind) ? 'teams' : 'people',
    staff_required: DEFAULT_STAFF[form.kind] ?? 1,
    active: false,
  }
}

/** Only what changed since the form was opened; {} when nothing did. */
export function eventPatch(form, original) {
  const now = eventBody(form)
  // An untouched original always reads cleanly: it came from the server.
  const then = eventBody(original)
  return Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(then[k])))
}

export function photoChange(form, original) {
  if (form.photo.picked) return 'upload'
  return !form.photo.url && original?.photo?.url ? 'remove' : null
}

export function isFormDirty(form, original) {
  return JSON.stringify(form) !== JSON.stringify(original)
}

// ── words ───────────────────────────────────────────────────────────────────

const sessionNoun = (kind) => (isRaceKind(kind) ? 'wave' : 'session')

/** Labels that follow the kind and how many times it runs. */
export function formWords(form) {
  const race = isRaceKind(form.kind)
  const noun = sessionNoun(form.kind)
  const many = form.sessions.length > 1
  return {
    noun,
    time: many ? `First ${noun}` : race ? 'First wave' : 'Start time',
    places: race ? 'Teams' : 'Places',
    placesEmpty: form.mine ? 'How many' : 'No limit',
    sessionsTitle: race ? 'Waves' : 'Sessions',
    sessionsHint: race ? 'Each wave has its own start time and number of teams.' : 'Run it more than once in the day. People pick a time when they book.',
    addSession: `Add a ${noun}`,
  }
}

const isReworded = (m) => Boolean(m.subject.trim() || m.intro.trim() || m.template)
export const emailState = (m) => (isReworded(m) ? 'Reworded' : 'Usual')

/** The one-line summary under each "More details" row. */
export function detailSummaries(form) {
  const times = form.sessions.map((s) => parseTimeInput(s.time)).filter(Boolean).sort()
  const noun = sessionNoun(form.kind)
  const count = form.sessions.length > 1 ? `${form.sessions.length} ${noun}s` : `One ${noun}`
  const mails = emailsOf(form)
  const reworded = mails.filter(({ key }) => isReworded(form.emails[key])).length
  const member = parseEuros(form.memberPrice)
  return {
    photo: form.photo.picked || form.photo.url ? 'Photo added' : 'None yet',
    member: !form.memberOn ? 'Same price for everyone' : member > 0 ? priceWords(member) : member === 0 ? 'Free for members' : 'No price yet',
    sessions: times.length ? `${count}, ${times.join(', ')}` : count,
    emails: reworded ? `${reworded} of ${mails.length} reworded` : 'Usual wording',
  }
}

const dayWords = (iso) => eventDayParts(iso)?.long || 'No date yet'
const joinTimes = (times) => (times.length > 1 ? `${times.slice(0, -1).join(', ')} and ${times[times.length - 1]}` : times[0] || '')

/** The Details list on the event page: [{ label, value }]. */
export function setupRows(setup) {
  const form = formFromEvent(setup)
  const sum = detailSummaries(form)
  const race = isRaceKind(form.kind)
  const caps = setup.waves.map((w) => w.capacity)
  // The website can count heads in a race; an older server does not say.
  const unit = race && setup.capacity_mode !== 'people' ? 'teams' : 'places'
  const places = !caps.length || caps.some((c) => c == null) ? 'No limit' : `${caps.reduce((a, b) => a + b, 0)} ${unit}`
  return [
    { label: 'Type', value: eventKindLabel(form.kind) },
    { label: 'Date', value: dayWords(form.date) },
    { label: form.sessions.length > 1 ? formWords(form).sessionsTitle : 'Start time', value: joinTimes(form.sessions.map((s) => s.time)) || 'None yet' },
    ...(form.mine ? [{ label: 'Held at', value: form.venue.name || 'Not said yet' }] : []),
    { label: race ? 'Teams' : 'Places', value: places },
    ...(race ? [{ label: 'People in a team', value: form.sizes.join(', ') }] : []),
    { label: 'Price', value: priceWords(setup.non_member_fee_cents) },
    ...(form.memberOn ? [{ label: 'Member price', value: priceWords(setup.member_fee_cents) }] : []),
    { label: 'Photo', value: form.photo.url ? 'Added' : 'None yet' },
    { label: 'Emails', value: sum.emails },
  ].map((r) => ({ ...r, value: String(r.value) }))
}

/**
 * Where the event stands, for the card on its page. `today` is the studio's
 * day; `booking_state` is the server's own word on the booking window (an older
 * server sends none, and then an event on sale is simply on sale).
 * @returns {{ title: string, body: string, canPutOnSale: boolean, canShare: boolean }}
 */
export function saleCard(setup, { today } = {}) {
  const card = (title, body, more = {}) => ({ title, body, canPutOnSale: false, canShare: false, ...more })
  const past = Boolean(setup.race_date && today && setup.race_date < today)
  if (setup.held && !past) return card('Off sale', 'The studio has taken this event off sale. Ask them to put it back.')
  if (setup.active) {
    if (past) return card('This event is over', 'Nobody can book it any more.')
    if (setup.booking_state === 'closed') return card('Booking is closed', 'The public page is up, but nobody can book.', { canShare: true })
    if (setup.booking_state === 'not_yet_open') return card('Booking opens later', 'The public page is up. The opening time is set on the website.', { canShare: true })
    return card('On sale now', 'People can book on the public page.', { canShare: true })
  }
  if (past) return card(setup.booked > 0 ? 'Off sale' : 'Saved as a draft', 'The date has passed. Choose a new date to put it on sale.')
  return setup.booked > 0
    ? card('Off sale', 'Nobody can book just now. The bookings already made are kept.', { canPutOnSale: true })
    : card('Saved as a draft', setup.mine ? 'It is not public. Nobody can book yet.' : 'Only staff can see it. Nobody can book yet.', { canPutOnSale: true })
}

/** A draft nobody has booked has no door list, sales or entries to show. */
export const isBareDraft = (setup) => Boolean(setup) && !setup.active && setup.booked === 0

/** The lines of "Put this on sale?". */
export function saleConfirmLines(setup) {
  const value = (label) => setupRows(setup).find((r) => r.label === label)?.value
  const times = joinTimes(setup.waves.map((w) => String(w.start_time || '').slice(0, 5)))
  const member = setup.member_pricing_enabled ? `Members: ${priceWords(setup.member_fee_cents).toLowerCase()}` : null
  return [
    setup.name,
    [dayWords(setup.race_date), times && `at ${times}`].filter(Boolean).join(' '),
    setup.mine ? value('Held at') : null,
    `${value('Places') || value('Teams')}, ${priceWords(setup.non_member_fee_cents).toLowerCase()}`,
    member,
  ].filter(Boolean)
}

/** Said on the edit form once anyone has booked; null before that. */
export function bookedLine(setup) {
  const n = setup?.booked || 0
  if (!n) return null
  return `${n} ${n === 1 ? 'booking has' : 'bookings have'} been made. Nobody is emailed when you change something here.`
}

/** The server's own reasons, or a plain sentence. Never a raw transport error. */
export function saveErrorText(res, { creating = false } = {}) {
  if (res?.transport) {
    return creating
      ? 'We could not tell if that saved. Check the events list before you try again.'
      : 'We could not reach the studio system. Check your connection and try again.'
  }
  if (res?.error === 'Validation failed' || res?.error === 'Invalid event') return 'Something on the form was not accepted. Check each part and try again.'
  // Some answers put a code in `error` and the sentence in `message`.
  return res?.message || res?.error || 'That did not save. Try again.'
}

export function warningText(res) {
  return (res?.warnings || []).map((w) => w?.message).filter(Boolean).join(' ') || null
}
