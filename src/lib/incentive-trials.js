// INCPLAN.1 — trial starts and 30-day conversion for the staff incentive plans. Reads only.
//
// WHAT A TRIAL IS here is what the sales brief says it is (studio-agents/sales-brief/snapshots.js),
// read as a dated list instead of "who is on one now". Four sources, each scoped to the one studio:
//   1. trial_purchases, a paid trial from a trial landing page: paidTrialClaim's own rule says which
//      rows count and when the claim started (granted_at, else paid_at);
//   2. glofox_plan_purchases rows of a product on the studio's Trial products list (started_at, else
//      the day the CRM first saw the row), at a Glofox studio;
//   3. un1t_transactions of a listed product that was not refunded (a renewal is no purchase), at a
//      un1t.online studio;
//   4. glofox_trial_claims, the platform's free trial (released claims bought nothing). The claim has
//      only a Glofox member id, so it is mapped to a contact through contacts.glofox_member_id; a
//      claim that maps to no contact is left out (it has no one to follow to a join).
// A person is counted once, at their earliest start in the window.
//
// CONVERTED = a `joined` change in member_changes at this studio for that contact from the trial's
// start day to 30 days after it. The daily record began on DAILY_RECORD_START: a trial whose 30 days
// began before that cannot be judged, so it is left out of both figures.
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { addDaysISO, dayStartMsIn, dayStrIn } from '@/lib/location-time'
import { loadTrialProducts } from '@/lib/trial-products'
import { cleanPlanCode } from '@/lib/trial-products-shape'
import { paidTrialClaim } from '../../shared/pipelines/paid-trial.js'

/** The first day the daily member record (member_changes) was kept at both studios. */
export const DAILY_RECORD_START = '2026-12-13'
export const CONVERSION_DAYS = 30
const DAY_MS = 86_400_000
const KEY_CHUNK = 200
const UN1T_RENEWAL_TX_TYPE = 'sub_renewal'

const ms = (iso) => {
  if (iso == null) return null
  const v = Date.parse(iso)
  return Number.isFinite(v) ? v : null
}

/**
 * Every trial started at the studio in [fromIso, toIso), free and paid, one per contact (earliest).
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {{ fromIso: string, toIso: string }} window  toIso is exclusive
 * @returns {Promise<Array<{ contactId: string, startedAt: string }>>}
 */
export async function trialsStarted(db, locationId, { fromIso, toIso }) {
  const fromMs = ms(fromIso)
  const toMs = ms(toIso)
  if (fromMs == null || toMs == null) throw new TypeError('incentive trials: fromIso and toIso must be instants')
  if (toMs <= fromMs) return []
  /** @type {Map<string, number>} contact id -> earliest start (ms) */
  const earliest = new Map()
  const note = (contactId, startMs) => {
    if (!contactId || startMs == null || startMs < fromMs || startMs >= toMs) return
    const had = earliest.get(contactId)
    if (had === undefined || startMs < had) earliest.set(contactId, startMs)
  }

  // 1. paid trials from a landing page. paid_at is never after the grant, so read from a month before.
  const paid = await selectAll((from, to) => db.from('trial_purchases')
    .select('id, contact_id, status, payment_status, paid_at, granted_at, duration_days')
    .eq('location_id', locationId)
    .gte('paid_at', new Date(fromMs - 30 * DAY_MS).toISOString())
    .lt('paid_at', toIso)
    .order('id', { ascending: true })
    .range(from, to))
  for (const row of paid) note(row.contact_id, paidTrialClaim([row])?.start ?? null)

  // 2 and 3. the studio's Trial products list.
  const entries = await loadTrialProducts(db, locationId)
  const glofoxEntries = entries.filter((e) => e.platform === 'glofox')
  if (glofoxEntries.length > 0) {
    const cols = 'id, contact_id, glofox_membership_id, plan_code, started_at, first_seen_at'
    // A row with no started_at was only ever seen by a sync: its first sighting is the floor.
    const dated = await selectAll((from, to) => db.from('glofox_plan_purchases').select(cols)
      .eq('location_id', locationId).gte('started_at', fromIso).lt('started_at', toIso)
      .order('id', { ascending: true }).range(from, to))
    const seen = await selectAll((from, to) => db.from('glofox_plan_purchases').select(cols)
      .eq('location_id', locationId).is('started_at', null).gte('first_seen_at', fromIso).lt('first_seen_at', toIso)
      .order('id', { ascending: true }).range(from, to))
    const rows = [...dated, ...seen]
    for (const r of rows) {
      const code = cleanPlanCode(r.plan_code)
      const listed = glofoxEntries.some((e) => e.product_id === r.glofox_membership_id && (e.plan_code == null || e.plan_code === code))
      if (listed) note(r.contact_id, ms(r.started_at) ?? ms(r.first_seen_at))
    }
  }
  const un1tIds = new Set(entries.filter((e) => e.platform === 'un1t_online').map((e) => e.product_id))
  if (un1tIds.size > 0) {
    const rows = await selectAll((from, to) => db.from('un1t_transactions')
      .select('id, contact_id, product_id, type, refunded, remote_created_at')
      .eq('location_id', locationId)
      .gte('remote_created_at', fromIso)
      .lt('remote_created_at', toIso)
      .order('id', { ascending: true })
      .range(from, to))
    for (const t of rows) {
      if (t.refunded === true || String(t.type ?? '').toLowerCase() === UN1T_RENEWAL_TX_TYPE) continue
      if (un1tIds.has(t.product_id)) note(t.contact_id, ms(t.remote_created_at))
    }
  }

  // 4. the platform's free trial: claims carry a Glofox member id only.
  const claims = await selectAll((from, to) => db.from('glofox_trial_claims')
    .select('id, glofox_member_id, claimed_at')
    .eq('location_id', locationId)
    .is('released_at', null)
    .gte('claimed_at', fromIso)
    .lt('claimed_at', toIso)
    .order('id', { ascending: true })
    .range(from, to))
  if (claims.length > 0) {
    const memberIds = [...new Set(claims.map((c) => c.glofox_member_id).filter(Boolean))]
    const contacts = await selectAllByKeys(memberIds, (keys, from, to) => db.from('contacts')
      .select('id, glofox_member_id')
      .in('glofox_member_id', keys)
      .order('id', { ascending: true })
      .range(from, to), { chunkSize: KEY_CHUNK })
    const byMember = new Map(contacts.map((c) => [c.glofox_member_id, c.id]))
    for (const c of claims) note(byMember.get(c.glofox_member_id), ms(c.claimed_at))
  }

  return [...earliest].map(([contactId, startMs]) => ({ contactId, startedAt: new Date(startMs).toISOString() }))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.contactId.localeCompare(b.contactId))
}

/**
 * Trials whose 30 days END inside the quarter, and how many became members in time.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @param {{ quarterFrom: string, quarterTo: string, zone: string, today?: string }} q
 *   quarterFrom / quarterTo are the quarter's first and last day, 'YYYY-MM-DD', inclusive. `today`
 *   (studio day) keeps a trial whose 30 days are not over yet out of the figure.
 * @returns {Promise<{ trials: number, converted: number, pct: number|null }>}
 */
export async function trialConversion(db, locationId, { quarterFrom, quarterTo, zone, today }) {
  if (!zone) throw new TypeError('incentive trials: trialConversion needs { zone }')
  // A trial started on day D has its 30 days end on D + 30; the window is complete once today is past it.
  let lastStart = addDaysISO(quarterTo, -CONVERSION_DAYS)
  if (today) {
    const complete = addDaysISO(today, -CONVERSION_DAYS - 1)
    if (complete < lastStart) lastStart = complete
  }
  const firstStart = addDaysISO(quarterFrom, -CONVERSION_DAYS) > DAILY_RECORD_START ? addDaysISO(quarterFrom, -CONVERSION_DAYS) : DAILY_RECORD_START
  if (lastStart < firstStart) return { trials: 0, converted: 0, pct: null }

  const fromIso = new Date(dayStartMsIn(firstStart, zone)).toISOString()
  const toIso = new Date(dayStartMsIn(addDaysISO(lastStart, 1), zone)).toISOString()
  const started = await trialsStarted(db, locationId, { fromIso, toIso })
  if (started.length === 0) return { trials: 0, converted: 0, pct: null }

  const joins = await selectAllByKeys(started.map((t) => t.contactId), (keys, from, to) => db.from('member_changes')
    .select('id, contact_id, occurred_on')
    .eq('location_id', locationId)
    .eq('kind', 'joined')
    .gte('occurred_on', firstStart)
    .in('contact_id', keys)
    .order('id', { ascending: true })
    .range(from, to), { chunkSize: KEY_CHUNK })
  /** @type {Map<string, string[]>} */
  const joinDays = new Map()
  for (const j of joins) {
    if (!joinDays.has(j.contact_id)) joinDays.set(j.contact_id, [])
    joinDays.get(j.contact_id).push(j.occurred_on)
  }

  let trials = 0
  let converted = 0
  for (const t of started) {
    const startDay = dayStrIn(Date.parse(t.startedAt), zone)
    if (startDay < DAILY_RECORD_START) continue
    trials += 1
    const endDay = addDaysISO(startDay, CONVERSION_DAYS)
    if ((joinDays.get(t.contactId) ?? []).some((d) => d >= startDay && d <= endDay)) converted += 1
  }
  return { trials, converted, pct: trials === 0 ? null : Math.round((converted / trials) * 10000) / 100 }
}
