// MOBILE-CONTACTS.1 — the add and edit contact forms' rules: what the form
// starts with, what it refuses before asking the server, and the request body
// it sends. The screens (app/(staff)/contacts/new.jsx and edit/[id].jsx) hold
// the inputs and nothing else.
//
// The server decides everything that matters (who may create or edit, a
// duplicate phone or email, what a valid address is). What is here saves a
// round trip for the refusals the form can see for itself, and shapes the body
// the way each route's schema reads it:
//
//   POST /api/contacts       a name part is a string or ABSENT (null is
//                            refused), email and phone may be null, a lead
//                            source is a slug or absent.
//   PUT /api/contacts/[id]   a name part or the phone may be null, an email
//                            is a string or absent (one on file cannot be
//                            removed), a lead source is a slug or absent (one
//                            on file cannot be removed).
//
// An edit sends only what the person changed. The web form re-sends every
// field, which rewrites `name` from the two name parts on every save; on a
// phone, where the usual edit is one corrected number, a field nobody touched
// is left exactly as it is stored.
//
// The form holds five fields and the bodies below carry only those (plus
// `name`, which the server stores beside the parts, and the studio on create).
// Tags, the automations flag, Glofox ids and the rest of the web form are not
// here on purpose.
//
// Pure: no react-native import, so the repo's vitest collects the test.
import { DEFAULT_LEAD_SOURCES, leadSourceLabel } from 'shared/lead-sources'

// The routes' own limits (ContactCreateSchema / ContactUpdateSchema in
// src/app/api/contacts, `email` and `phone` in src/lib/schemas.js). The phone
// cannot import them; contact-form.test.js reads those files and fails when a
// limit moves.
export const NAME_PART_MAX = 100
export const NAME_MAX = 200
export const EMAIL_MAX = 320
export const PHONE_MIN = 3
export const PHONE_MAX = 50

export const CONTACT_FORM_ERRORS = Object.freeze({
  name: 'First name or last name is required.',
  namePartTooLong: `A first or last name can be at most ${NAME_PART_MAX} characters.`,
  nameTooLong: `The full name can be at most ${NAME_MAX} characters.`,
  reach: 'An email or a phone number is required.',
  email: 'Enter a valid email address.',
  emailTooLong: `An email address can be at most ${EMAIL_MAX} characters.`,
  emailOnFile: "An email on file can't be removed here.",
  phoneTooShort: `A phone number needs at least ${PHONE_MIN} characters.`,
  phoneTooLong: `A phone number can be at most ${PHONE_MAX} characters.`,
  studio: 'No active studio selected. Switch to a studio first.',
})

const text = (v) => (typeof v === 'string' ? v.trim() : '')

/** An empty form. */
export function blankContactForm() {
  return { firstName: '', lastName: '', phone: '', email: '', leadSource: '' }
}

function trimmed(values) {
  const v = values || {}
  return {
    firstName: text(v.firstName),
    lastName: text(v.lastName),
    phone: text(v.phone),
    email: text(v.email),
    leadSource: text(v.leadSource),
  }
}

const fullName = (v) => [v.firstName, v.lastName].filter(Boolean).join(' ')

/** "Alex Example Smith" → first "Alex", last "Example Smith". */
export function splitName(name) {
  const parts = text(name).split(/\s+/).filter(Boolean)
  return { firstName: parts[0] || '', lastName: parts.slice(1).join(' ') }
}

// A phone number as someone types it into a search box: digits with the usual
// spaces, brackets, dots and dashes, perhaps a leading +. Four digits is where
// the server's search starts matching phone columns too.
const PHONE_SHAPED = /^\+?[\d\s().-]+$/
const looksLikePhone = (s) => PHONE_SHAPED.test(s) && s.replace(/\D/g, '').length >= 4
// Loose on purpose: the server's check is the one that counts, and everything
// it accepts passes this. It only stops an obvious slip before the round trip.
const EMAIL_SHAPED = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * What the add form starts with when it is opened from a search that found
 * nobody: the term the person typed is a phone number, an email address or a
 * name, and goes in that field.
 *
 * @param {string|null|undefined} term
 * @returns {{ firstName: string, lastName: string, phone: string, email: string, leadSource: string }}
 */
export function contactFormFromSearch(term) {
  const form = blankContactForm()
  const q = text(term)
  if (!q) return form
  if (looksLikePhone(q)) return { ...form, phone: q }
  if (!/\s/.test(q) && q.includes('@')) return { ...form, email: q }
  return { ...form, ...splitName(q) }
}

/**
 * What the edit form starts with. A contact whose name parts were never
 * filled (an import, an integration) shows its stored name split in two, so
 * correcting a phone number does not first demand the name be typed again;
 * the parts are only written if the person then changes them. A stored name
 * that is just the email or the phone (the placeholder used when nobody gave
 * a name) is not offered as one.
 *
 * @param {object|null|undefined} contact
 */
export function contactFormFromContact(contact) {
  const c = contact || {}
  const form = {
    firstName: text(c.first_name),
    lastName: text(c.last_name),
    phone: text(c.phone),
    email: text(c.email),
    leadSource: text(c.lead_source),
  }
  if (!form.firstName && !form.lastName) {
    const name = text(c.name)
    if (name && name !== form.email && name !== form.phone) return { ...form, ...splitName(name) }
  }
  return form
}

/**
 * The first thing wrong with the form, as a sentence to show, or null.
 * `original` is the contact being edited (absent on create).
 *
 * On an edit, a field the person has not touched is not sent, so its stored
 * value is not judged here either: an old address or number this form would
 * refuse today must not stand in the way of correcting something else. The
 * two rules about the contact as a whole (it has a name, it can be reached)
 * always apply.
 *
 * @param {object} values
 * @param {{ original?: object|null }} [opts]
 * @returns {string|null}
 */
export function validateContactForm(values, { original = null } = {}) {
  const v = trimmed(values)
  const was = original ? contactFormFromContact(original) : null
  const touched = (key) => !was || v[key] !== was[key]
  const E = CONTACT_FORM_ERRORS
  if (!v.firstName && !v.lastName) return E.name
  if (touched('firstName') || touched('lastName')) {
    if (v.firstName.length > NAME_PART_MAX || v.lastName.length > NAME_PART_MAX) return E.namePartTooLong
    if (fullName(v).length > NAME_MAX) return E.nameTooLong
  }
  if (!v.email && !v.phone) return E.reach
  // The edit route keeps an address it already holds: say so rather than
  // drop the change in silence.
  if (was && !v.email && was.email) return E.emailOnFile
  if (v.email && touched('email')) {
    if (v.email.length > EMAIL_MAX) return E.emailTooLong
    if (!EMAIL_SHAPED.test(v.email)) return E.email
  }
  if (v.phone && touched('phone')) {
    if (v.phone.length < PHONE_MIN) return E.phoneTooShort
    if (v.phone.length > PHONE_MAX) return E.phoneTooLong
  }
  return null
}

/**
 * The body for POST /api/contacts. `locationId` is the studio the contact is
 * created at, always sent: the route would fall back to the caller's active
 * studio, and the form must create where its screen said it would.
 *
 * Call validateContactForm first; this does not refuse anything.
 *
 * @param {object} values
 * @param {{ locationId: string }} opts
 */
export function buildContactCreate(values, { locationId } = {}) {
  const v = trimmed(values)
  const body = {
    name: fullName(v) || v.email || v.phone,
    email: v.email || null,
    phone: v.phone || null,
    location_id: locationId,
  }
  // A blank name part is left out, never sent as null or '': the create
  // schema refuses null, and the route fills a missing part from `name`.
  if (v.firstName) body.first_name = v.firstName
  if (v.lastName) body.last_name = v.lastName
  if (v.leadSource) body.lead_source = v.leadSource
  return body
}

/**
 * The body for PUT /api/contacts/[id]: only the fields the person changed
 * from what the form opened with. An empty object means nothing changed and
 * there is nothing to send.
 *
 * Call validateContactForm (with `original`) first.
 *
 * @param {object} values
 * @param {object} original  the contact the form was opened on
 */
export function buildContactUpdate(values, original) {
  const v = trimmed(values)
  const was = contactFormFromContact(original)
  const body = {}
  if (v.firstName !== was.firstName || v.lastName !== was.lastName) {
    body.name = fullName(v) || v.email || v.phone
    body.first_name = v.firstName || null
    body.last_name = v.lastName || null
  }
  if (v.phone !== was.phone) body.phone = v.phone || null
  // A blank email is never sent: the route takes no null, and validation has
  // already refused blanking an address that is on file.
  if (v.email && v.email !== was.email) body.email = v.email
  // Likewise a lead source can be changed but not removed.
  if (v.leadSource && v.leadSource !== was.leadSource) body.lead_source = v.leadSource
  return body
}

/** Has the person changed anything the edit would send? */
export function contactFormChanged(values, original) {
  return Object.keys(buildContactUpdate(values, original)).length > 0
}

/**
 * The lead sources the picker offers.
 *
 * `sources` is the studio's vocabulary from GET /api/locations/[id]/lead-sources
 * ([{ value, label }]), or null when that route could not answer (no web
 * Contacts permission at the studio, a failed read): then the nine defaults,
 * as the web form does. The contact's current value is always offered, so
 * opening the form never blanks it.
 *
 * `allowNone` puts "None" first. The add form offers it; the edit form does
 * only when the contact has no lead source, because the route cannot remove
 * one and the picker should not offer what cannot be saved.
 *
 * @param {{ sources?: Array<{ value: string, label?: string }>|null, current?: string|null, allowNone?: boolean }} [a]
 * @returns {Array<{ value: string, label: string }>}
 */
export function leadSourceChoices({ sources = null, current = null, allowNone = true } = {}) {
  const listed = Array.isArray(sources)
    ? sources
      .filter((s) => s && typeof s.value === 'string' && s.value.trim())
      .map((s) => ({ value: s.value, label: text(s.label) || leadSourceLabel(s.value) }))
    : DEFAULT_LEAD_SOURCES.map((value) => ({ value, label: leadSourceLabel(value) }))
  const out = []
  const seen = new Set()
  for (const s of listed) {
    if (seen.has(s.value)) continue
    seen.add(s.value)
    out.push(s)
  }
  const cur = text(current)
  if (cur && !seen.has(cur)) out.push({ value: cur, label: leadSourceLabel(cur) })
  return allowNone ? [{ value: '', label: 'None' }, ...out] : out
}

// The words a field goes by when the server names it in a validation issue.
const FIELD_NAMES = Object.freeze({
  name: 'Name', first_name: 'First name', last_name: 'Last name',
  email: 'Email', phone: 'Phone', lead_source: 'Lead source', location_id: 'Studio',
})

/**
 * The sentence to show when a save was refused: the server's own.
 *
 *   • a validation refusal (400 with `issues`) → each issue, with its field
 *   • anything else with a message (a 409 duplicate, a refusal, a dropped
 *     connection as api() words it) → that message as it came
 *   • the edit route's bare `not_found` (its answer to a contact that is gone
 *     or that the caller may not edit) → a sentence, since the code is not one
 *
 * @param {object|null|undefined} res  api()'s answer
 * @param {string} fallback           shown when the answer carries no message
 */
export function contactSaveError(res, fallback = 'Could not save the contact. Please try again.') {
  const issues = Array.isArray(res?.issues) ? res.issues.filter((i) => i && typeof i.message === 'string' && i.message) : []
  if (issues.length > 0) {
    return issues
      .map((i) => {
        const field = FIELD_NAMES[Array.isArray(i.path) ? i.path[0] : i.path]
        return field ? `${field}: ${i.message}` : i.message
      })
      .join('\n')
  }
  const error = text(res?.error)
  if (error === 'not_found') return 'This contact could not be found, or you cannot edit it.'
  return error || fallback
}
