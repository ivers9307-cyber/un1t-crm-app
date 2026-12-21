// EVENTFORM.1 — the phone number on an event signup, judged one way by the
// public form (RaceSignupWidget) and by the register route.
//
// Whether a phone is required is the event's own setting,
// race_events.phone_required (mig 920): true on every event from before the
// migration, false by default on a new one, switched per event by staff and
// hosts. A phone that IS given is held to the same rule either way.
//
// Pure: no IO, no React/Next/Supabase.

export const ENTRY_PHONE_COPY = Object.freeze({
  required: 'Phone number is required',
  invalid: 'Enter a valid phone number',
})

/**
 * Does this event require a phone number? Only an explicit `false` makes it
 * optional: a row read without the column reads as required, which is what
 * every event did before the setting existed.
 * @param {{ phone_required?: boolean }|null|undefined} event
 */
export function eventPhoneRequired(event) {
  return event?.phone_required !== false
}

/**
 * Judge and normalise the phone typed on a signup.
 * Given: trimmed, and it must carry at least 7 digits. Absent (missing, null,
 * blank): refused when the event requires one, otherwise null.
 * @param {unknown} raw
 * @param {{ required: boolean }} opts
 * @returns {{ ok: true, phone: string|null } | { ok: false, error: string }}
 */
export function judgeEntryPhone(raw, { required }) {
  const phone = typeof raw === 'string' ? raw.trim() : ''
  if (!phone) return required ? { ok: false, error: ENTRY_PHONE_COPY.required } : { ok: true, phone: null }
  if (phone.replace(/\D/g, '').length < 7) return { ok: false, error: ENTRY_PHONE_COPY.invalid }
  return { ok: true, phone }
}
