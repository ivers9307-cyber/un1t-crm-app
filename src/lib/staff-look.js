// LOOK.1: which look the staff CRM is drawn in.
//
// The organisation has a look (organizations.staff_look) and one person can be
// given their own (profiles.staff_look), so the green look can be tried by a
// few people before everyone has it. Anything unknown, missing or unreadable
// is the classic look: a failed read must never restyle or break a page.

export const LOOKS = Object.freeze(['classic', 'green'])
export const DEFAULT_LOOK = 'classic'

const known = (value) => (LOOKS.includes(value) ? value : null)

/**
 * @param {{ personal?: unknown, organization?: unknown }} [opts]
 * @returns {'classic'|'green'}
 */
export function resolveLook({ personal, organization } = {}) {
  return known(personal) || known(organization) || DEFAULT_LOOK
}

/**
 * One person's own setting, or null. Read apart from getCurrentUser on
 * purpose: a mistake in that select signs everyone out, this one costs a colour.
 */
export async function readPersonalLook(db, profileId) {
  if (!profileId) return null
  try {
    const { data, error } = await db.from('profiles').select('staff_look').eq('id', profileId).maybeSingle()
    return error ? null : known(data?.staff_look)
  } catch {
    return null
  }
}
