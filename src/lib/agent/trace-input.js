// trace-input.js — MIATRACE.1. What a tool was called with, as the decision
// log may keep it.
//
// Each turn's row in agent_decisions records the tools the model called and
// the input it gave them (decision-log.js, meta.tools). The trace is there to
// answer "what did she do": which class, which booking, which date. It was
// also keeping what the customer typed to prove who they are (an email and a
// surname, on every verify), the name, email and phone given for a
// consultation or an event, and the reason written on a pause or a
// cancellation, which is often about someone's health. None of that helps
// read a turn, the reviewer was sent some of it, and every one of those
// values is already stored where it belongs (the contact, the request).
//
// So every field of every tool is in one of three lists:
//   PERSONAL   a person's own details: kept as the one word "[given]"
//   FREE TEXT  the customer's own words: kept as "[text, N chars]"
//   PLAIN      which class, booking, offer or date: kept as it is
// A field in no list is treated as personal, so a new field is safe before
// anyone has thought about it, and trace-input.test.js fails until it is
// classified. Rows written before this change keep what they held until the
// 180-day purge removes them.

export const GIVEN = '[given]'

/** A person's own details. */
export const PERSONAL_INPUT_KEYS = Object.freeze(['email', 'name', 'first_name', 'last_name', 'phone'])

/** The customer's own words. */
export const FREE_TEXT_INPUT_KEYS = Object.freeze(['reason', 'note', 'interest'])

/**
 * Which class, booking, event, offer, studio or date a call was about.
 * `date` must stay readable: a consultation booking is checked against the
 * dates earlier turns listed (listedConsultationDates in booking-tools.js).
 */
export const PLAIN_INPUT_KEYS = Object.freeze([
  'booking_id', 'class_name', 'class_time', 'confirm_late_fee', 'confirmed_label', 'date', 'days',
  'desired_date', 'end_date', 'event_date', 'event_id', 'event_name', 'new_wave_id', 'new_wave_time',
  'offer', 'offer_id', 'registration_id', 'set_name', 'slot_id', 'start_date', 'starts_at', 'studio',
  'target_event_id', 'target_wave_id', 'wave_id',
])

const PLAIN = new Set(PLAIN_INPUT_KEYS)
const FREE_TEXT = new Set(FREE_TEXT_INPUT_KEYS)

/**
 * A copy of a tool's input that is safe to keep on the turn's trace. Pure.
 * @param {unknown} input what the model called the tool with
 * @returns {Record<string, unknown>}
 */
export function traceSafeInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const out = {}
  for (const [key, value] of Object.entries(input)) {
    if (PLAIN.has(key)) out[key] = value
    else if (FREE_TEXT.has(key) && typeof value === 'string') out[key] = `[text, ${value.length} chars]`
    else out[key] = GIVEN
  }
  return out
}
