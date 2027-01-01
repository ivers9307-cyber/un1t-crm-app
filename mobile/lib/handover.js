// HANDOVER.1 — the phone's side of handover notes. The server decides who may
// read, write and sort. Pure helpers are tested in handover.test.js.
import { api } from './api'
import { shiftSpan } from './home-logic'
import { isoDate } from './dates'

const PATH = '/api/schedule/handovers'
const MINUTE = 60_000
export const PROMPT_BEFORE_MIN = 30
export const PROMPT_AFTER_MIN = 120

async function ask(path, options, fallback) {
  const res = await api(path, options)
  if (res?.success === true) return res.data
  throw new Error(res?.issues?.[0]?.message || (!res?.transport && typeof res?.error === 'string' && res.error) || fallback)
}

/** @returns {Promise<{ notes: object[], timezone: string, can_write: boolean, can_sort: boolean, wrote_today: boolean }>} */
export const listHandovers = (locationId) => ask(`${PATH}?location_id=${encodeURIComponent(locationId)}`, {}, 'Could not load the handover notes.')
export const addHandover = (locationId, body) => ask(PATH, { method: 'POST', body: { location_id: locationId, body } }, 'Could not save the note. Check the list before you try again.')
export const editHandover = (id, body) => ask(`${PATH}/${encodeURIComponent(id)}`, { method: 'PATCH', body: { body } }, 'Could not save the change. Try again.')
export const deleteHandover = (id) => ask(`${PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' }, 'Could not delete the note. Try again.')
export const sortHandover = (id) => ask(`${PATH}/${encodeURIComponent(id)}/sorted`, { method: 'POST' }, 'Could not mark it as sorted. Try again.')

// ── Pure helpers ───────────────────────────────────────────────────

// The server's own rule (isLiveAssignment): a 'swapped' shift is one this person took on.
const working = (shift) => shift?.status !== 'cancelled' && shift?.published !== false

const today = (shifts, now) => (shifts || [])
  .filter((s) => working(s) && s.shift_date === isoDate(now))
  .map((s) => ({ locationId: s.location_id, ...shiftSpan(s) }))
  .filter((s) => s.locationId && s.end)

/**
 * The end-of-shift question for one studio: asked from 30 minutes before the
 * person's LAST shift there today ends until 2 hours after. Null = do not ask.
 * @returns {{ key: string, time: string, finished: boolean } | null}
 */
export function handoverPrompt(shifts, locationId, now = new Date()) {
  const ends = today(shifts, now).filter((s) => s.locationId === locationId).map((s) => s.end)
  if (!ends.length) return null
  const end = ends.reduce((a, b) => (b > a ? b : a))
  const past = (now - end) / MINUTE
  if (past < -PROMPT_BEFORE_MIN || past > PROMPT_AFTER_MIN) return null
  const two = (n) => String(n).padStart(2, '0')
  return { key: `${locationId}:${isoDate(now)}`, time: `${two(end.getHours())}:${two(end.getMinutes())}`, finished: past >= 0 }
}

/**
 * The studio whose notes Home shows: the one they are standing in; otherwise
 * the one they are on shift at (the later shift where two overlap), then the
 * one they have just finished at, then the next one today. Null = none today.
 */
export function handoverStudio(shifts, standingIn, now = new Date()) {
  if (standingIn) return standingIn
  const mine = today(shifts, now).sort((a, b) => a.start - b.start)
  return mine.filter((s) => s.start <= now && s.end > now).at(-1)?.locationId
    || mine.find((s) => handoverPrompt(shifts, s.locationId, now))?.locationId
    || mine.find((s) => s.end > now)?.locationId
    || null
}
