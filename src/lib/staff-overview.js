// TEAMSTEPS.1 — the Setup tab's table of the whole team: who has checked their
// details, agreed to the policies, added a photo and got the app, whether or not
// anybody asked them to. It only reads. Same people as the Setup list
// (loadTheirPeople), and the caller. A read that failed is "Could not check",
// never "no"; which phones people have is for organisation admins only.
import { selectAllByKeys } from '@/lib/select-all'
import { isOrgAdmin } from '@/lib/org-admin'
import { loadAgreements, loadCurrentPolicies } from '@/lib/policy-agreements'
import { loadTheirPeople, readPhones } from '@/lib/staff-setup'
import { logError } from '@/lib/log'

// A phone is recorded only once notifications are allowed (push-register.js), so
// no phone is "Not seen", never "does not have it".
const UNKNOWN = ['unknown', 'Could not check']
const PHOTO = {
  waiting: ['you', 'Waiting on your check'],
  again: ['some', 'Needs a clearer one'],
  ok: ['done', 'Accepted'],
}

/**
 * Pure: one person's four answers, each [state, words].
 * State: 'done' | 'some' | 'you' | 'no' | 'unknown' | 'none' (nothing to do) | 'hidden' (not this caller's to see).
 * @param {{ setup: object|null|undefined, policies: { total: number, left: number }|null, hasPhoto: boolean|null, hasPhone: boolean|null|undefined }} a
 *   null = could not be read, except `setup`: null = never asked for anything, undefined = could not be read.
 */
export function overviewSteps({ setup, policies, hasPhoto, hasPhone }) {
  const agreed = policies && policies.total - policies.left
  return {
    details: setup === undefined ? UNKNOWN : setup?.details_at ? ['done', 'Checked'] : ['no', 'Not checked'],
    policies: !policies ? UNKNOWN
      : !policies.total ? ['none', 'No policies yet']
        : !policies.left ? ['done', 'All agreed']
          : [agreed ? 'some' : 'no', `${agreed} of ${policies.total} agreed`],
    photo: setup === undefined || hasPhoto === null ? UNKNOWN
      : PHOTO[setup?.photo_state] || (hasPhoto ? ['done', 'Added'] : ['no', 'No photo']),
    app: hasPhone === undefined ? ['hidden', 'Admins only']
      : hasPhone || setup?.app_at ? ['done', 'Has it']
        : hasPhone === null || setup === undefined ? UNKNOWN : ['no', 'Not seen'],
  }
}

const orNull = (what, read) => Promise.resolve(read).catch((err) => {
  logError('staff-overview', `${what} could not be read`, { err: err?.message })
  return null
})

/**
 * One row per person this caller may act on, and the caller, by name.
 * Throws when the people themselves could not be read.
 * @returns {Promise<{ profile_id: string, full_name: string, location_name: string, steps: object }[]>}
 */
export async function loadStaffOverview({ db, user }) {
  const { studios, links } = await loadTheirPeople(db, user, { self: true })
  const ids = [...new Set(links.map((l) => l.profile_id))]
  if (ids.length === 0) return []
  const orgIds = [...new Set([...studios.values()].map((s) => s.organization_id).filter(Boolean))]
  const main = new Map(ids.map((id) => {
    const theirs = links.filter((l) => l.profile_id === id)
    return [id, theirs.find((l) => l.is_default) || theirs[0]]
  }))
  const orgOf = (id) => studios.get(main.get(id).location_id).organization_id
  const phoneIds = ids.filter((id) => isOrgAdmin(user, orgOf(id)))
  const byId = (rows, key) => new Map(rows.map((r) => [r[key], r]))
  const [setups, people, policies, agreements, phones] = await Promise.all([
    orNull('setup rows', selectAllByKeys(ids, (keys, from, to) => db.from('staff_setups')
      .select('profile_id, details_at, photo_state, app_at').in('profile_id', keys).order('profile_id').range(from, to)).then((r) => byId(r, 'profile_id'))),
    orNull('photos', selectAllByKeys(ids, (keys, from, to) => db.from('profiles')
      .select('id, avatar_url').in('id', keys).order('id').range(from, to)).then((r) => byId(r, 'id'))),
    orNull('policies', loadCurrentPolicies(db, orgIds)),
    orNull('agreements', loadAgreements(db, ids)),
    phoneIds.length ? readPhones(db, phoneIds) : null,
  ])
  return ids.map((id) => {
    const link = main.get(id)
    const list = policies && (policies[orgOf(id)] || [])
    return {
      profile_id: id, full_name: link.profiles.full_name, location_name: studios.get(link.location_id).name,
      steps: overviewSteps({
        setup: setups ? setups.get(id) || null : undefined,
        policies: list && agreements ? { total: list.length, left: list.filter((p) => !agreements.get(id).has(p.version_id)).length } : null,
        hasPhoto: people ? !!people.get(id)?.avatar_url : null,
        hasPhone: !phoneIds.includes(id) ? undefined : phones ? phones.has(id) : null,
      }),
    }
  }).sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)))
}
