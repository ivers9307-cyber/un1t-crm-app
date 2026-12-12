// @ts-check
// One row per person. A person can hold more than one contact record, linked by
// contacts.person_group_id; the daily member record has one row for them, and
// their class attendance is counted across every linked contact.
import { selectAllByKeys } from '@/lib/select-all'

/** @typedef {object} MemberBase
 * @property {string} contact_id
 * @property {'active'|'paused'|'behind'} standing
 * @property {string|null} leaving_on        'YYYY-MM-DD'
 * @property {string|null} plan_name
 * @property {number|null} monthly_value_cents
 * @property {number|null} cycle_months
 * @property {string|null} period_end        'YYYY-MM-DD'
 * @property {string|null} member_since      the platform's own start day, else null
 * @property {number|null} platform_attended_30d
 * @property {string|null} platform_counter_at  ISO
 * @property {string|null} person_group_id
 * @property {string[]} unknown */

/** @typedef {{ primary_contact_id: string | null, contact_ids: string[] }} PersonGroup */

const STANDING_RANK = /** @type {Record<string, number>} */ ({ active: 0, behind: 1, paused: 2 })

/**
 * The contact ids of every group asked for, and each group's primary. Throws on a failed read,
 * so a partial answer is never returned.
 * @param {import('@/lib/supabase').Db} db
 * @param {Array<string | null | undefined>} groupIds
 * @returns {Promise<Map<string, PersonGroup>>}
 */
export async function loadPersonGroups(db, groupIds) {
  /** @type {Map<string, PersonGroup>} */
  const out = new Map()
  const ids = [...new Set((groupIds ?? []).filter(/** @returns {id is string} */ (id) => typeof id === 'string' && id !== ''))]
  if (ids.length === 0) return out

  const groupRows = await selectAllByKeys(ids, (keys, from, to) =>
    db.from('person_groups').select('id, primary_contact_id').in('id', keys).order('id').range(from, to),
  )
  const contactRows = await selectAllByKeys(ids, (keys, from, to) =>
    db.from('contacts').select('id, person_group_id').in('person_group_id', keys).order('id').range(from, to),
  )

  /** @param {string} id */
  const entry = (id) => {
    let g = out.get(id)
    if (!g) {
      g = { primary_contact_id: null, contact_ids: [] }
      out.set(id, g)
    }
    return g
  }
  for (const r of groupRows) entry(r.id).primary_contact_id = r.primary_contact_id ?? null
  for (const r of contactRows) if (r.person_group_id) entry(r.person_group_id).contact_ids.push(r.id)
  for (const g of out.values()) g.contact_ids.sort(compareIds)
  return out
}

/** @param {string} a @param {string} b */
const compareIds = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Negative when `a` is the better row to speak for a person: standing, then money (null is
 * lowest), then the lower contact_id.
 * @param {MemberBase} a
 * @param {MemberBase} b
 */
function compareBases(a, b) {
  const standing = (STANDING_RANK[a.standing] ?? 3) - (STANDING_RANK[b.standing] ?? 3)
  if (standing !== 0) return standing
  const am = a.monthly_value_cents ?? -Infinity
  const bm = b.monthly_value_cents ?? -Infinity
  if (am !== bm) return am > bm ? -1 : 1
  return compareIds(a.contact_id, b.contact_id)
}

/**
 * One row per person. Each result is the winning MemberBase plus `attendance_contact_ids`: the
 * winner first, then every other linked contact once, ascending. Pure; inputs are never changed.
 * @param {MemberBase[]} bases
 * @param {Map<string, PersonGroup>} groups
 * @returns {Array<MemberBase & { attendance_contact_ids: string[] }>}
 */
export function rollUpPeople(bases, groups) {
  /** @type {Map<string, MemberBase[]>} */
  const byGroup = new Map()
  for (const b of bases) {
    if (!b.person_group_id) continue
    const list = byGroup.get(b.person_group_id)
    if (list) list.push(b)
    else byGroup.set(b.person_group_id, [b])
  }

  /** @type {Array<MemberBase & { attendance_contact_ids: string[] }>} */
  const out = []
  /** @type {Set<string>} */
  const done = new Set()
  for (const b of bases) {
    const groupId = b.person_group_id
    if (!groupId) {
      out.push({ ...b, unknown: [...b.unknown], attendance_contact_ids: [b.contact_id] })
      continue
    }
    if (done.has(groupId)) continue
    done.add(groupId)

    const members = byGroup.get(groupId) ?? [b]
    const group = groups.get(groupId)
    const primary = group?.primary_contact_id ? members.find((m) => m.contact_id === group.primary_contact_id) : undefined
    const winner = primary ?? [...members].sort(compareBases)[0]

    const others = new Set([...members.map((m) => m.contact_id), ...(group?.contact_ids ?? [])])
    others.delete(winner.contact_id)
    out.push({ ...winner, unknown: [...winner.unknown], attendance_contact_ids: [winner.contact_id, ...[...others].sort(compareIds)] })
  }
  return out
}
