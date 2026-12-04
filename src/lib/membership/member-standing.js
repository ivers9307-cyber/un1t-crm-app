// BIZBRIEF.1 — a Glofox studio's member standing and weekly member flows, for
// the membership read seam (reads/glofox.js: memberStanding, memberWeekFlows).
//
// Standing is three counts that do not overlap, over the studio's RECURRING
// members (status member / credit_member, type time: the snapshot's
// monthly_recurring cohort), split by Glofox's own state:
//   active  state 'active'  (the snapshot's active_recurring)
//   paused  state 'paused'
//   behind  state 'locked'  (Glofox locks a membership whose payment failed)
// "Behind" is the state, never glofox_invoices: that table is stale for what
// is owed (docs/rules/integrations.md).
//
// Flows are counted from membership_transitions (mig 456: one row per change
// of a contact's status, type or state, since 29 July 2026), in a half-open
// window [fromIso, toIso). joined / cancelled are the dashboards' own kinds
// (recurring_start / recurring_cancel: shared/studio-kpis.js fetchGrowth).
//
// Every query is scoped to the one location. A failed read throws: the caller
// turns that into "unknown", never zero.

const MEMBER_STATUSES = ['member', 'credit_member']

async function countState(db, locationId, state) {
  const { count, error } = await db
    .from('contacts')
    .select('id', { count: 'exact', head: true })
    .eq('location_id', locationId)
    .in('glofox_membership_status', MEMBER_STATUSES)
    .eq('glofox_membership_type', 'time')
    .eq('glofox_membership_state', state)
  if (error) throw new Error(`member standing (${state}): ${error.message}`)
  return count || 0
}

/** @returns {Promise<{ active: number, paused: number, behind: number }>} */
export async function glofoxMemberStanding(db, locationId) {
  if (!locationId) throw new Error('member standing: no location')
  const [active, paused, behind] = await Promise.all([
    countState(db, locationId, 'active'),
    countState(db, locationId, 'paused'),
    countState(db, locationId, 'locked'),
  ])
  return { active, paused, behind }
}

/**
 * What moved in [fromIso, toIso) at a Glofox studio.
 * @returns {Promise<{ joined: number, cancelled: number, pausesStarted: number, pausesEnded: number,
 *   newlyBehind: number, cleared: number }>}
 */
export async function glofoxMemberWeekFlows(db, locationId, { fromIso, toIso } = {}) {
  if (!locationId) throw new Error('member flows: no location')
  if (!fromIso || !toIso) throw new Error('member flows: a window is required')
  const count = async (what, apply) => {
    const { count: n, error } = await apply(db
      .from('membership_transitions')
      .select('id', { count: 'exact', head: true })
      .eq('location_id', locationId)
      .gte('occurred_at', fromIso)
      .lt('occurred_at', toIso))
    if (error) throw new Error(`member flows (${what}): ${error.message}`)
    return n || 0
  }
  // "Into X" is a row whose new state is X and whose old state was not: a
  // NULL old state counts (neq alone drops NULLs).
  const into = (state) => (q) => q.eq('new_state', state).or(`prev_state.is.null,prev_state.neq.${state}`)
  const backFrom = (state) => (q) => q.eq('prev_state', state).eq('new_state', 'active')
  const [joined, cancelled, pausesStarted, pausesEnded, newlyBehind, cleared] = await Promise.all([
    count('joined', (q) => q.eq('kind', 'recurring_start')),
    count('cancelled', (q) => q.eq('kind', 'recurring_cancel')),
    count('pauses started', into('paused')),
    count('pauses ended', backFrom('paused')),
    count('newly behind', into('locked')),
    count('cleared', backFrom('locked')),
  ])
  return { joined, cancelled, pausesStarted, pausesEnded, newlyBehind, cleared }
}
