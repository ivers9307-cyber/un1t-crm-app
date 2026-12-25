// HOSTTOOLS.1 — the shape of a party a host adds by hand: the sizes it may be
// and who is on its roster. Pure (no IO), so the attendee page can read the
// sizes without loading the write path (src/lib/host-manual-entry.js).

/** The sizes a hand-added party may be: the event's own list, or just one person. */
export function allowedPartySizes(race) {
  const sizes = Array.isArray(race?.allowed_team_sizes) ? race.allowed_team_sizes.filter((n) => Number.isInteger(n) && n > 0) : []
  return sizes.length > 0 ? [...new Set(sizes)].sort((a, b) => a - b) : [1]
}

/**
 * The roster of a hand-added party: the lead (the person who gets the ticket),
 * then the guests the host named; a place nobody was named for is "Guest of
 * <lead>". Pure.
 */
export function manualEntryRoster({ name, email, partySize, guests }) {
  const members = [{ name, email, role: 'captain' }]
  const named = Array.isArray(guests) ? guests : []
  for (let i = 0; i < partySize - 1; i += 1) {
    const g = named[i] || {}
    const guestName = typeof g.name === 'string' && g.name.trim() ? g.name.trim() : `Guest of ${name}`
    const guestEmail = typeof g.email === 'string' && g.email.trim() ? g.email.trim().toLowerCase() : null
    members.push({ name: guestName, email: guestEmail, role: 'member' })
  }
  return members
}
