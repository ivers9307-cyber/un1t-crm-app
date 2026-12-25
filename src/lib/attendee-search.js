// HOSTTOOLS.1 — finding an attendee on ONE event's list, by name, email or
// team name. The host attendee list and the staff Teams page both hold every
// row of their event already (each is read in full, paged past the 1,000-row
// cap), so the search is a filter over those rows in the browser: it never
// asks the server, so it cannot reach another event or another host.
//
// Plain text, never a pattern: each word typed must appear somewhere in the
// entry (any order, any case, accents ignored). `%` and `_` are ordinary
// characters here, so "%" finds only an entry that contains a percent sign.
//
// Pure: no IO, no React.

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** The words of a query, folded; [] for a blank one. */
export function searchWords(query) {
  return fold(query).split(/\s+/).filter(Boolean)
}

/** Does every word of `query` appear in one of `fields`? A blank query matches everything. */
export function matchesAttendeeQuery(fields, query) {
  const words = searchWords(query)
  if (words.length === 0) return true
  const hay = (Array.isArray(fields) ? fields : [fields]).filter((f) => f !== null && f !== undefined && f !== '').map(fold)
  return words.every((w) => hay.some((h) => h.includes(w)))
}

/** A host attendee-table entry: its label (the team or lead name) and each person's name and email. */
export function hostEntryFields(entry) {
  const people = Array.isArray(entry?.people) ? entry.people : []
  return [entry?.label, ...people.flatMap((p) => [p?.name, p?.email])]
}

/** A staff Teams-page registration: the team name, each member, the lead contact and the booking email. */
export function staffRegistrationFields(reg) {
  const members = Array.isArray(reg?.teams?.team_members) ? reg.teams.team_members : []
  const c = reg?.contact
  return [
    reg?.teams?.name,
    ...members.flatMap((m) => [m?.name, m?.email]),
    c ? [c.first_name, c.last_name].filter(Boolean).join(' ') : null,
    c?.email,
    reg?.payment?.contact_name,
    reg?.payment?.contact_email,
  ]
}
