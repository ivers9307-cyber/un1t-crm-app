// src/lib/class-coach-links.js
//
// CLASSCOACH.3 — which un1t.online coach a member of staff is.
//
// The list of coaches, and the name match the class coach sync uses for a
// rostered coach nobody has matched yet. Exact full names only: a near miss, a
// single name, or a name two people hold is left for a person to decide.

const COACH_PAGES = 3

const nameKey = (name) => String(name ?? '')
  .normalize('NFD').replace(/\p{M}/gu, '')
  .toLowerCase().trim().split(/\s+/).filter(Boolean).join(' ')

/** The studio's un1t.online coaches, by name. Rejects when they cannot be read. */
export async function listUn1tCoaches(writer) {
  const rows = await writer.readAll('/users/coaches', { maxPages: COACH_PAGES })
  return rows
    .filter((c) => c?.id)
    .map((c) => ({
      id: String(c.id),
      name: (c.name || [c.first_name, c.last_name].filter(Boolean).join(' ')).trim() || 'Unnamed coach',
      active: c.status === 'active',
      blocked: c.status === 'blocked',
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * PURE. The matches that are beyond doubt.
 * @param {Array<{ profile_id: string, name: string }>} people  one entry per person, none matched yet
 * @param {Array<{ id: string, name: string, blocked: boolean }>} coaches
 * @param {Set<string>} taken  coach ids already matched to someone
 * @returns {Array<{ profile_id: string, un1t_user_id: string }>}
 */
export function matchCoachesByName(people, coaches, taken) {
  const holding = (list) => {
    const by = new Map()
    for (const x of list) by.set(nameKey(x.name), [...(by.get(nameKey(x.name)) ?? []), x])
    return by
  }
  const staffBy = holding(people)
  const coachBy = holding(coaches)
  const out = []
  for (const [name, staff] of staffBy) {
    const same = coachBy.get(name) ?? []
    if (!name.includes(' ') || staff.length !== 1 || same.length !== 1) continue
    if (same[0].blocked || taken.has(same[0].id)) continue
    out.push({ profile_id: staff[0].profile_id, un1t_user_id: same[0].id })
  }
  return out
}
