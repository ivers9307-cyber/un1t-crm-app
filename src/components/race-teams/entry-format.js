// Words and amounts shared by the parts of the Teams page (RaceTeamsManager).

// EVENT-MOVE.1 — who made a move, for the chip and footer. A blank name
// (an actor with no profile name) reads "staff", never an empty gap.
export function actorOf(move) {
  const name = typeof move?.actor_name === 'string' ? move.actor_name.trim() : ''
  return name || 'staff'
}

// EVENT-MOVE.3 — a settled difference shows nothing on the card except this
// note on the "Moved from" tooltip: how, who and when.
export function settledNote(move) {
  if (!move?.gap_settled_at) return ''
  const how = move.gap_settled_how === 'waived' ? 'waived' : 'collected'
  const who = (typeof move.gap_settled_by_name === 'string' && move.gap_settled_by_name.trim()) || 'staff'
  return ` · difference ${how} by ${who} on ${new Date(move.gap_settled_at).toLocaleDateString('en-IE')}`
}

// EVENT-MOVE.5 — who the payment link goes to, by name: lead_name from the
// teams list (the person entryLeadEmail writes to), else the captain, else
// the first person, else the team.
export function leadOf(registration) {
  if (typeof registration?.lead_name === 'string' && registration.lead_name.trim()) return registration.lead_name.trim()
  const members = registration?.teams?.team_members || []
  const lead = members.find((m) => m?.role === 'captain') || members[0]
  return lead?.name || registration?.payment?.contact_name || registration?.teams?.name || 'the customer'
}

// Cents in the event's currency (same rendering as MoveEntryDialog).
export function money(cents, currency = 'EUR') {
  const major = (Math.abs(cents) / 100).toFixed(2)
  return currency === 'EUR' ? `€${major}` : currency === 'GBP' ? `£${major}` : `${major} ${currency}`
}

// A race_date ('YYYY-MM-DD') as "1 Nov". Read at noon so no timezone can tip
// it onto the day before.
export function shortRaceDate(d) {
  const at = new Date(`${String(d).slice(0, 10)}T12:00:00`)
  return Number.isNaN(at.getTime()) ? String(d) : at.toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })
}

export const waveTimeText = (w) => (w ? `${w.label ? `${w.label} · ` : ''}${(w.start_time || '').slice(0, 5)}` : '')
export const soloNameOf = (reg) => {
  const lead = typeof reg?.lead_name === 'string' ? reg.lead_name.trim() : ''
  if (lead) return lead
  const c = reg?.contact
  return [c?.first_name, c?.last_name].filter(Boolean).join(' ').trim() || 'Unnamed entrant'
}
export const paidText = (reg) => (reg?.payment?.status === 'completed' ? 'Paid' : (reg?.payment?.status || 'No payment').replaceAll('_', ' '))
