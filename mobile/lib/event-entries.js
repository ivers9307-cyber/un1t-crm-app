// W19 — what the phone's event entry screens say and offer: the entries list
// (move an entry to another time, cancel an entry) and the solo entrants
// waiting for a team (place one in a team). Pure: no React, no IO, no clock.
//
// NOTHING here decides whether an action is allowed. The staff web's own
// routes do, and they are the ones called (mobile/lib/event-tools-api.js):
//   POST /api/registrations/[id]/cancel        manager+ at the event's studio
//   GET  /api/event-registrations/[id]/move-targets   manager+ holding races
//   POST /api/event-registrations/[id]/move           the same, room checked
//   POST /api/registrations/[id]/place                the same
// What this module does is leave out a button the server would refuse anyway
// (a courtesy, never the gate), write the confirm step in plain words, and
// turn every answer into words. As in event-door.js: an action worked only
// when the answer says `success: true`; a refusal shows the server's reason; a
// request that got no answer says so and never claims either outcome.
//
// Money: a cancel or a move never refunds and never charges. Refunds are made
// from Orders on the web, and the confirm step says so.
//
// The rows are GET /api/events/[id]/teams → data (every entry of the event).

import { MANAGER_ROLES } from './schedule-manage'

const R = (kind, tone, title, detail = null) => ({ kind, tone, title, detail })
const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const lower = (s) => String(s ?? '').trim().toLowerCase()
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// ── who sees the tools ──────────────────────────────────────────────────────
/**
 * May this person be shown the move / cancel / place controls? The web gives
 * them to a manager role at the event's studio (MANAGER_ROLES); the routes
 * check that again, at the event's own studio, whatever this says.
 */
export function canManageEntries(profile) {
  return MANAGER_ROLES.includes(profile?.role)
}

// ── reading one entry ───────────────────────────────────────────────────────
export function entryMembers(reg) {
  const list = reg?.teams?.team_members
  return Array.isArray(list) ? list.filter(Boolean) : []
}

/** People on the entry: the roster, else the team's size, else one. */
export function entryHeadcount(reg) {
  const members = entryMembers(reg)
  if (members.length > 0) return members.length
  const size = Number(reg?.teams?.size)
  return Number.isFinite(size) && size > 0 ? size : 1
}

function contactName(reg) {
  const c = reg?.contact
  return clean([c?.first_name, c?.last_name].filter(Boolean).join(' '))
}

/** The person an entry is in the name of (the web's lead), or null. */
export function entryLeadName(reg) {
  const members = entryMembers(reg)
  const captain = members.find((m) => m.role === 'captain') || members[0]
  return clean(reg?.lead_name) || clean(captain?.name) || contactName(reg)
}

/**
 * The lead's email, so two entries in the same name can be told apart: the
 * captain's on the roster, else the contact's, else the payment's. Or null.
 */
export function entryLeadEmail(reg) {
  const members = entryMembers(reg)
  const captain = members.find((m) => m.role === 'captain') || members[0]
  return clean(captain?.email) || clean(reg?.contact?.email) || clean(reg?.payment?.contact_email)
}

/** What the screen calls an entry: the team for two or more people, else the person, else "Entry". */
export function entryName(reg) {
  const team = clean(reg?.teams?.name)
  if (team && entryHeadcount(reg) > 1) return team
  return entryLeadName(reg) || team || 'Entry'
}

/** A solo entrant's name, as the staff web shows it. */
export function soloName(reg) {
  return clean(reg?.lead_name) || contactName(reg) || 'Unnamed entrant'
}

/** '09:30', 'Wave A · 09:30', or '' for no time. A start time is the studio's own wall clock: printed as stored. */
export function waveText(wave) {
  if (!wave) return ''
  const time = String(wave.start_time ?? '').slice(0, 5)
  const label = clean(wave.label)
  return [label && label !== time ? label : null, time || null].filter(Boolean).join(' · ')
}

export const isWaitingSolo = (reg) => reg?.status === 'confirmed' && reg?.looking_for_team === true

// A tone is a colour AND the words say it: never colour alone.
const STATUS = {
  confirmed: ['Confirmed', 'ok'],
  pending_payment: ['Awaiting payment', 'warn'],
  cancelled: ['Cancelled', 'plain'],
  placed: ['Placed in a team', 'plain'],
  no_show: ['No show', 'bad'],
  expired: ['Expired', 'plain'],
}

/** The entry's state in words. */
export function entryStatusChip(reg) {
  if (reg?.status === 'pending_payment' && reg?.lapsed === true) return { label: 'Lapsed (unpaid)', tone: 'plain' }
  if (isWaitingSolo(reg)) return { label: 'Looking for a team', tone: 'warn' }
  const known = STATUS[reg?.status]
  if (known) return { label: known[0], tone: known[1] }
  return { label: clean(String(reg?.status ?? '').replace(/_/g, ' ')) || 'Unknown', tone: 'plain' }
}

/**
 * Is a payment recorded as completed on this entry? The list carries the
 * payment's status and no amount, so a free entry's zero payment reads as
 * completed too: the no-refund line is then shown, which is still true.
 */
export function entryHasPayment(reg) {
  return reg?.payment?.status === 'completed'
}

// ── what an entry offers ────────────────────────────────────────────────────
export const NO_REFUND_LINE = 'This does not refund them. Refund from Orders on the web.'

/**
 * The actions shown on one entry. `why` says, in words, why nothing (or not
 * everything) is offered. The server decides again on every request.
 * @returns {{ move: boolean, cancel: boolean, why: string|null }}
 */
export function entryActions(reg, { canManage = false } = {}) {
  const none = (why) => ({ move: false, cancel: false, why })
  if (!reg?.id) return none(null)
  if (!canManage) return none('Moving and cancelling entries is for managers.')
  if (reg.status === 'placed') return none('Placed in a team: their own entry is no longer active, so it cannot be moved or cancelled.')
  if (reg.status === 'cancelled') return none('This entry is already cancelled.')
  if (reg.status === 'pending_payment') {
    return { move: false, cancel: true, why: 'Awaiting payment: it cannot be moved until it is paid.' }
  }
  if (reg.status === 'confirmed') return { move: true, cancel: true, why: null }
  return none('This entry cannot be changed from the app.')
}

// ── the confirm step ────────────────────────────────────────────────────────
function who(reg) {
  const people = entryHeadcount(reg)
  const time = waveText(reg?.wave)
  return [entryName(reg), plural(people, 'person', 'people'), time || null].filter(Boolean).join(' · ')
}
// The line under the name on a confirm step: whose entry this is.
const emailLine = (reg) => { const e = entryLeadEmail(reg); return e ? [e] : [] }

/**
 * Cancel entry. The route (POST /api/registrations/[id]/cancel) frees the
 * place, keeps the row and its payment record, refunds nothing and sends the
 * customer nothing.
 */
export function cancelConfirm(reg) {
  const name = entryName(reg)
  return {
    title: `Cancel ${name}'s entry?`,
    lines: [
      who(reg),
      ...emailLine(reg),
      'Their place is freed. The entry and its payment record are kept.',
      ...(entryHasPayment(reg) ? [NO_REFUND_LINE] : []),
      'No message is sent to them about this. Tell them yourself.',
      'This cannot be undone from the app.',
    ],
    confirmLabel: 'Cancel entry',
    backLabel: 'Keep entry',
    destructive: true,
  }
}

/**
 * Move to another time of the same event.
 * @param {object} reg
 * @param {{ text: string, left?: number|null }} choice  the time picked (moveChoices)
 * @param {{ notify?: boolean, leadFirstName?: string|null, force?: boolean }} [opts]
 */
export function moveConfirm(reg, choice, { notify = true, leadFirstName = null, force = false } = {}) {
  const name = entryName(reg)
  const lead = clean(leadFirstName) || 'the customer'
  const from = waveText(reg?.wave)
  const to = clean(choice?.text) || 'the new time'
  const left = Number.isFinite(choice?.left) ? ` (${choice.left} left)` : ''
  return {
    title: `Move ${name} to ${to}?`,
    lines: [
      who(reg),
      ...emailLine(reg),
      from ? `From ${from} to ${to}.` : `To ${to}.`,
      'The entry, its people and its payment move together. Nothing is charged or refunded.',
      ...(force ? [`That time is full${left}. Moving anyway puts it over its limit.`] : []),
      notify
        ? `${lead === 'the customer' ? 'The customer' : lead} is emailed the new tickets and QR codes.`
        : `No email is sent. Tell ${lead} yourself.`,
    ],
    confirmLabel: force ? 'Move anyway' : 'Move entry',
    backLabel: "Don't move",
    destructive: false,
  }
}

/** The tick box on the move confirm (the web dialog's own words). */
export function moveNotifyLabel(leadFirstName) {
  return `Email ${clean(leadFirstName) || 'the customer'} the new tickets and QR codes`
}

/**
 * Place a solo entrant in a team. The route copies the person onto the team,
 * flips their own entry to "placed" and emails them; nothing un-places.
 * @param {object} solo  the solo's entry
 * @param {object} team  the team's entry
 */
export function placeConfirm(solo, team) {
  const name = soloName(solo)
  const teamName = entryName(team)
  const soloTime = waveText(solo?.wave)
  const teamTime = waveText(team?.wave)
  const otherTime = (solo?.wave_id || null) !== (team?.wave_id || null)
  return {
    title: `Place ${name} in ${teamName}?`,
    lines: [
      ...emailLine(solo),
      ...(otherTime
        ? [`${name} booked ${soloTime || 'no time'}, but this team runs at ${teamTime || 'another time'}. They will run with the team.`]
        : []),
      'They join this team and check in with it.',
      'Their payment stays on their own entry. Nothing is charged or refunded.',
      'They are emailed which team they are in, where their email settings allow it.',
      'This cannot be undone: there is no way to un-place someone yet.',
    ],
    confirmLabel: otherTime ? 'Place anyway' : 'Place in team',
    backLabel: "Don't place",
    destructive: false,
  }
}

// ── answers ─────────────────────────────────────────────────────────────────
const NO_ANSWER = 'No answer'
const SERVER_BUSY = 'The server could not take it just now. Refresh the list, then try again.'
const SIGNED_OUT = 'You are signed out. Sign in again.'
const NOT_ALLOWED = 'You cannot do this at this studio. It is for managers who have Events there.'
const GONE = 'That entry was not found. Refresh the list.'

const isEnvelope = (res) => !!res && typeof res === 'object'
const noAnswer = (res) => !isEnvelope(res) || res.transport === true
const isServer = (res) => typeof res.status === 'number' && res.status >= 500
// A WRITE the server answered 5xx with no words of its own (a crash, a
// timeout page): nothing says whether it landed, so it is read as no answer,
// never as a certain failure. A 5xx that carries the route's own `message`
// ("…could not be saved. Nothing changed.") is the route speaking and stands.
const unknownWrite = (res) => noAnswer(res) || (isServer(res) && !clean(res.message))
// A route's `error` is sometimes a code (not_active) with the words in
// `message`: a code is never shown to a person.
const isCode = (s) => /^[a-z0-9]+(_[a-z0-9]+)*$/.test(s)

/** Why a request the server answered did not land, in words. */
export function refusalReason(res, fallback) {
  if (!isEnvelope(res)) return fallback
  const message = clean(res.message)
  if (res.status === 401) return SIGNED_OUT
  if (isServer(res)) return message || SERVER_BUSY
  if (message) return message
  if (res.status === 403) return NOT_ALLOWED
  if (res.status === 404) return GONE
  const error = clean(res.error)
  return error && !isCode(error) ? error : fallback
}

/** The answer to "Cancel entry". */
export function cancelOutcome(res, { name = null } = {}) {
  const whose = name ? `${name}'s entry` : 'The entry'
  if (unknownWrite(res)) return R('unknown', 'bad', NO_ANSWER, `${whose} may or may not be cancelled. Check the list before trying again.`)
  if (res.success === true) {
    if (res.already_cancelled === true) return R('already', 'warn', 'Already cancelled', `${whose} was cancelled before. Nothing changed.`)
    return R('done', 'ok', name ? `${name}'s entry cancelled` : 'Entry cancelled', 'Their place is freed. No refund was made and no message was sent.')
  }
  if (isServer(res)) return R('failed', 'bad', 'Could not cancel', refusalReason(res, SERVER_BUSY))
  return R('refused', 'bad', 'Not cancelled', refusalReason(res, 'That entry could not be cancelled.'))
}

/**
 * The answer to a move. `wave_full` is its own kind: the screen then offers
 * "Move anyway" (the web's own second step), with the places the server gave.
 * @param {object} res
 * @param {{ name?: string|null, to?: string|null, notify?: boolean }} [known]
 */
export function moveOutcome(res, { name = null, to = null, notify = true } = {}) {
  const whose = name ? `${name}'s entry` : 'The entry'
  if (unknownWrite(res)) return R('unknown', 'bad', NO_ANSWER, `${whose} may or may not have moved. Check the list before trying again.`)
  if (res.success === true) {
    const title = [name ? `${name} moved` : 'Entry moved', to ? `to ${to}` : null].filter(Boolean).join(' ')
    const data = isEnvelope(res.data) ? res.data : {}
    if (!notify) return R('done', 'ok', title, 'No email was sent. Nothing was charged or refunded.')
    if (data.notified === true) return R('done', 'ok', title, 'They were emailed the new tickets. Nothing was charged or refunded.')
    return R('done_not_emailed', 'warn', title, 'The customer could not be emailed; tell them yourself.')
  }
  if (res.error === 'wave_full') {
    const left = Number.isFinite(res.spots_left) ? ` (${res.spots_left} left)` : ''
    return { ...R('wave_full', 'warn', 'That time is full', `Nothing was moved${left}. You can move it anyway, over the limit.`), spotsLeft: Number.isFinite(res.spots_left) ? res.spots_left : null }
  }
  if (isServer(res)) return R('failed', 'bad', 'Could not move', refusalReason(res, SERVER_BUSY))
  return R('refused', 'bad', 'Not moved', refusalReason(res, 'That entry could not be moved.'))
}

/** The answer to "Place in team". */
export function placeOutcome(res, { name = null, team = null } = {}) {
  const person = name || 'They'
  if (unknownWrite(res)) return R('unknown', 'bad', NO_ANSWER, `${person} may or may not have been placed. Check the list before trying again.`)
  if (res.success === true) {
    return R('done', 'ok', [name ? `${name} placed` : 'Placed', team ? `in ${team}` : null].filter(Boolean).join(' '), 'They are emailed which team they are in, where their email settings allow it.')
  }
  if (isServer(res)) return R('failed', 'bad', 'Could not place', refusalReason(res, SERVER_BUSY))
  return R('refused', 'bad', 'Not placed', refusalReason(res, 'That entrant could not be placed.'))
}

// ── the times an entry may move to ──────────────────────────────────────────
export const OTHER_DATES_NOTE = 'To move an entry to another date or event, use Teams on the web.'

/**
 * The other times of the entry's own event, from GET …/move-targets. The app
 * moves between times of one event only: a move to another date can carry a
 * price difference, which is settled on the web.
 * @param {object|null|undefined} res  what api() returned
 * @returns {{ state: 'failed', note: string }
 *   | { state: 'none', note: string }
 *   | { state: 'ok', eventId: string, leadFirstName: string|null,
 *       times: Array<{ id: string, text: string, current: boolean, left: number|null, hint: string }> }}
 */
export function moveChoices(res) {
  if (!isEnvelope(res) || res.success !== true || !isEnvelope(res.data)) {
    return { state: 'failed', note: noAnswer(res) ? 'The times could not be loaded. Check the connection and try again.' : refusalReason(res, 'The times could not be loaded.') }
  }
  const targets = Array.isArray(res.data.targets) ? res.data.targets.filter(Boolean) : []
  const own = targets.find((t) => t.same_event === true && t.id)
  const waves = Array.isArray(own?.waves) ? own.waves.filter((w) => w && w.id) : []
  if (!own || !waves.some((w) => w.current !== true)) {
    // The answer lists the entry's own event only when it is published, still
    // to come and has a second time; it does not say which of those failed.
    return { state: 'none', note: `No other time is available to move to. ${OTHER_DATES_NOTE}` }
  }
  return {
    state: 'ok',
    eventId: own.id,
    leadFirstName: clean(res.data.entry?.lead_first_name),
    times: waves.map((w) => {
      const left = Number.isFinite(w.spots_left) ? w.spots_left : null
      const current = w.current === true
      return {
        id: w.id,
        text: waveText(w) || 'Time',
        current,
        left,
        hint: current ? 'Current time' : left === null ? 'No limit' : left === 0 ? 'Full' : `${left} left`,
      }
    }),
  }
}

// ── the entries list ────────────────────────────────────────────────────────
/**
 * Why a LIST read failed, in words. A server fault or no answer gets fixed
 * words (never a raw server string); a 4xx keeps the server's own reason.
 * @param {object|null|undefined} res  what api() returned
 * @param {string} what  'entries' | 'the list'
 */
export function listLoadError(res, what = 'entries') {
  const fixed = `Could not load ${what}. Pull down to try again.`
  if (!isEnvelope(res) || res.transport === true || typeof res.status !== 'number' || res.status >= 500) return fixed
  if (res.status === 401) return SIGNED_OUT
  const said = clean(res.message) || clean(res.error)
  return said && !isCode(said) ? said : fixed
}

// GET /api/events/[id]/teams is one unpaged read: the database hands back at
// most this many rows, so a list of exactly this length may be cut short.
export const ENTRIES_CAP = 1000
export const ENTRIES_CAP_NOTE = 'Showing the first 1,000 entries. Use Teams on the web for the rest.'
const capNote = (regs) => (regs.length >= ENTRIES_CAP ? ENTRIES_CAP_NOTE : null)

function matches(reg, q) {
  if (!q) return true
  if (lower(reg?.teams?.name).includes(q) || lower(entryLeadName(reg)).includes(q) || lower(reg?.contact?.email).includes(q)) return true
  return entryMembers(reg).some((m) => lower(m.name).includes(q) || lower(m.email).includes(q))
}

/**
 * The entries as the list draws them, in the order the server sent, filtered
 * by the search (a team's name, or a person's name or email on it).
 * @param {Array} entries  GET /api/events/[id]/teams → data
 * @param {{ query?: string }} [opts]
 * @returns {{ total: number, capNote: string|null, rows: Array<{ id: string, reg: object, name: string,
 *   email: string|null, sub: string, chip: { label: string, tone: string }, placedInto: string|null }> }}
 */
export function buildEntriesView(entries, { query = '' } = {}) {
  const regs = (Array.isArray(entries) ? entries : []).filter((r) => r && r.id)
  const q = lower(query)
  const byId = new Map(regs.map((r) => [r.id, r]))
  const rows = regs.filter((r) => matches(r, q)).map((reg) => {
    const into = reg.placed_into_registration_id ? byId.get(reg.placed_into_registration_id) : null
    return {
      id: reg.id,
      reg,
      name: entryName(reg),
      email: entryLeadEmail(reg),
      sub: [plural(entryHeadcount(reg), 'person', 'people'), waveText(reg.wave) || null].filter(Boolean).join(' · '),
      chip: entryStatusChip(reg),
      placedInto: reg.status === 'placed' ? (into ? entryName(into) : null) : null,
    }
  })
  return { total: regs.length, capNote: capNote(regs), rows }
}

// ── solo entrants waiting for a team ────────────────────────────────────────
/** How many solo entrants are waiting, or null when the list is not one. */
export function soloCount(entries) {
  return Array.isArray(entries) ? entries.filter(isWaitingSolo).length : null
}

/** "3 solo entrants waiting" / "1 solo entrant waiting". */
export function solosHeading(n) {
  return `${plural(n, 'solo entrant', 'solo entrants')} waiting`
}

/**
 * A solo's payment in words, never a raw status. The list carries the
 * payment's status and no amount, so a completed payment cannot be told from
 * a free place: it reads "Confirmed" unless an amount is there to say which.
 */
export function soloPaymentChip(reg) {
  const p = reg?.payment
  if (!p) return { label: 'No payment recorded', tone: 'warn' }
  if (p.status === 'completed') {
    const cents = typeof p.amount_cents === 'number' && Number.isFinite(p.amount_cents) ? p.amount_cents : null
    if (cents === null) return { label: 'Confirmed', tone: 'ok' }
    return { label: cents > 0 ? 'Paid' : 'Free', tone: 'ok' }
  }
  if (p.status === 'pending') return { label: 'Awaiting payment', tone: 'warn' }
  return { label: 'Payment not completed', tone: 'warn' }
}

/**
 * The solos waiting and the teams they can join: the event's confirmed team
 * entries (the web's own list; a team has no size limit to run out of), those
 * in the solo's own time first.
 * @param {Array} entries  GET /api/events/[id]/teams → data
 * @returns {{ capNote: string|null, solos: Array<{ id: string, reg: object, name: string, email: string|null, time: string, paid: string, paidOk: boolean }>,
 *   teams: Array<{ id: string, reg: object, name: string, time: string, people: number, waveId: string|null }> }}
 */
export function buildSolosView(entries) {
  const regs = (Array.isArray(entries) ? entries : []).filter((r) => r && r.id)
  const solos = regs.filter(isWaitingSolo).map((reg) => {
    const chip = soloPaymentChip(reg)
    return { id: reg.id, reg, name: soloName(reg), email: entryLeadEmail(reg), time: waveText(reg.wave), paid: chip.label, paidOk: chip.tone === 'ok' }
  })
  const teams = regs.filter((r) => r.status === 'confirmed' && r.looking_for_team !== true).map((reg) => ({
    id: reg.id,
    reg,
    name: entryName(reg),
    time: waveText(reg.wave),
    people: entryHeadcount(reg),
    waveId: reg.wave_id || null,
  }))
  return { capNote: capNote(regs), solos, teams }
}

/** The teams for one solo: their own time first, then the others. */
export function teamsForSolo(solo, teams) {
  const waveId = solo?.reg?.wave_id || null
  const list = Array.isArray(teams) ? teams : []
  return { sameTime: list.filter((t) => t.waveId === waveId), otherTimes: list.filter((t) => t.waveId !== waveId) }
}
