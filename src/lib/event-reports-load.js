// EVENTREPORTS.1 — who may see the event reports, which events they cover, and
// the reads behind them. The six rules themselves are in event-reports.js.
//
// Everything here runs on the service role, so RLS does nothing: every query
// is fenced in code.
//   STAFF   the studio in the request. `visible` events are the studio's own
//           events (location_id), plus, for an admin role AT that studio, the
//           events of the organisation's hosts (the rule the staff events page
//           and /api/hosts/[id]/revenue already use). `history` is every event
//           of the organisation (its studios and its hosts): only the repeat
//           and event-to-member counts read it, and only as counts.
//   HOST    the host's own events (host_id) for both. Nothing else is read.
// Payments are read for visible events only, and only for someone who may see
// money (`money`): a host for their own events, and staff with an admin role
// at the studio (the gate of /api/hosts/[id]/revenue). For anyone else
// race_payments is not read and the two money reports are not made at all.
//
// A read past the 1,000-row cap is paged with a unique order. A failed read,
// or one that ran out of pages, is { ok: false }: the reports that needed it
// are null and the screen says "unavailable", never a smaller number.
//
// Nothing a person could be named by leaves this file: rosters, emails and
// contact ids are reduced to counts by event-reports.js before the page sees
// them.

import { MANAGER_ROLES, ADMIN_ROLES } from '@/lib/schemas'
import { hasPermissionForLocation } from '@/lib/permissions'
import { hasRoleAtLocation } from '@/lib/role-at-location'
import { sumWaveCapacity } from '@/lib/event-signups'
import { eventZone, eventToday } from '@/lib/event-day'
import { currentMemberIds } from '@/lib/audience-fact-loaders'
import { logWarn } from '@/lib/log'
import {
  abandonedValue, revenueBySource, sellThrough, noShowRate, repeatAttendees,
  eventToMember, eventContactIds, normalizeRegistration, inPeriod, periodOf,
} from '@/lib/event-reports'

const PAGE = 1000
const MAX_PAGES = 20
const CHUNK = 100

/**
 * What a signed-in staff member may see of the reports, judged at their
 * ACTIVE studio (the studio the screen is for), never by membership alone.
 *   allowed  Manager+ holding `races` at the studio: the gate of the event
 *            stats route (/api/events/[id]/stats).
 *   hosted   an admin role at the studio also sees the organisation's hosts'
 *            events.
 *   money    the two money reports (abandoned value, revenue by source) are
 *            for an admin role at the studio only, as event money already is
 *            (/api/hosts/[id]/revenue). A head coach gets the page without
 *            them: the cards are left out, not refused.
 *   members  the event-to-member report reads contacts and memberships, so it
 *            also needs `contacts` at the studio. Without it the report is
 *            left out, not refused.
 * Pure.
 */
export function staffReportAccess(user) {
  const studioId = user?.activeLocation?.id || null
  if (!user || !studioId) return { allowed: false }
  if (!hasPermissionForLocation(user, studioId, 'races') || !hasRoleAtLocation(user, studioId, MANAGER_ROLES)) return { allowed: false }
  const admin = hasRoleAtLocation(user, studioId, ADMIN_ROLES)
  return {
    allowed: true,
    studioId,
    hosted: admin,
    money: admin,
    members: hasPermissionForLocation(user, studioId, 'contacts'),
  }
}

async function readAll(makeQuery) {
  const rows = []
  for (let page = 0; ; page += 1) {
    if (page >= MAX_PAGES) return { ok: false, capped: true }
    const { data, error } = await makeQuery().range(page * PAGE, page * PAGE + PAGE - 1)
    if (error) return { ok: false, error }
    const batch = Array.isArray(data) ? data : []
    rows.push(...batch)
    if (batch.length < PAGE) return { ok: true, rows }
  }
}

// One read per chunk of ids, each paged.
async function readByIds(ids, makeQuery) {
  const rows = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK)
    const res = await readAll(() => makeQuery(chunk))
    if (!res.ok) return res
    rows.push(...res.rows)
  }
  return { ok: true, rows }
}

const EVENT_COLUMNS = 'id, name, race_date, kind, status, series_id, host_id, location_id, payment_currency, capacity, capacity_mode, locations:location_id ( id, timezone ), waves:race_waves ( capacity )'

function normalizeEvent(row, nowMs) {
  return {
    id: row.id,
    name: row.name,
    race_date: row.race_date || null,
    kind: row.kind || 'race',
    status: row.status ?? null,
    series_id: row.series_id || null,
    host_id: row.host_id || null,
    location_id: row.location_id || null,
    currency: row.payment_currency || 'EUR',
    // The number an event caps on: its waves' total, else the event's own.
    capacity: sumWaveCapacity(row.waves) ?? (Number.isFinite(row.capacity) ? row.capacity : null),
    capacity_mode: row.capacity_mode === 'people' ? 'people' : 'teams',
    zone: eventZone(row),
    today: eventToday(row, nowMs),
  }
}

const eventsWhere = (db, column, ids) => readByIds(ids, (chunk) => db
  .from('race_events').select(EVENT_COLUMNS).in(column, chunk).order('id', { ascending: true }))

/**
 * The events a staff member's reports cover (see the header).
 * @returns {Promise<{ ok: true, visible: object[], history: object[], hosts: Array<{id:string,name:string}>, organizationId: string|null } | { ok: false }>}
 */
export async function loadStaffReportScope(db, { studioId, hosted = false, nowMs = Date.now() }) {
  const { data: home, error } = await db.from('locations').select('id, organization_id').eq('id', studioId).maybeSingle()
  if (error || !home) return { ok: false }
  const organizationId = home.organization_id || null
  let locationIds = [studioId]
  let hosts = []
  if (organizationId) {
    const locs = await readAll(() => db.from('locations').select('id').eq('organization_id', organizationId).order('id', { ascending: true }))
    if (!locs.ok) return { ok: false }
    locationIds = [...new Set([studioId, ...locs.rows.map((l) => l.id)])]
    const hostRows = await readAll(() => db.from('event_hosts').select('id, name').eq('organization_id', organizationId).order('id', { ascending: true }))
    if (!hostRows.ok) return { ok: false }
    hosts = hostRows.rows
  }
  const atStudios = await eventsWhere(db, 'location_id', locationIds)
  if (!atStudios.ok) return { ok: false }
  const ofHosts = hosts.length > 0 ? await eventsWhere(db, 'host_id', hosts.map((h) => h.id)) : { ok: true, rows: [] }
  if (!ofHosts.ok) return { ok: false }

  const hostIds = new Set(hosts.map((h) => h.id))
  const byId = new Map()
  for (const row of [...atStudios.rows, ...ofHosts.rows]) if (!byId.has(row.id)) byId.set(row.id, normalizeEvent(row, nowMs))
  const history = [...byId.values()]
  const visible = history.filter((e) => e.location_id === studioId || (hosted && e.host_id && hostIds.has(e.host_id)))
  const seen = new Set(visible.map((e) => e.host_id).filter(Boolean))
  return { ok: true, visible, history, hosts: hosts.filter((h) => seen.has(h.id)), organizationId }
}

/** A host's own events: the only thing a host's reports are made from. */
export async function loadHostReportScope(db, hostId, { nowMs = Date.now() } = {}) {
  if (!hostId) return { ok: false }
  const own = await eventsWhere(db, 'host_id', [hostId])
  if (!own.ok) return { ok: false }
  // The fence again in code: nothing but this host's rows goes further.
  const events = own.rows.filter((r) => r.host_id === hostId).map((r) => normalizeEvent(r, nowMs))
  return { ok: true, visible: events, history: events, hosts: [], organizationId: null }
}

const REGISTRATION_COLUMNS = 'id, race_event_id, contact_id, status, registered_at, looking_for_team, attribution, teams:team_id ( size, team_members ( id, contact_id, email ) ), race_checkins ( team_member_id )'
const PAYMENT_COLUMNS = 'id, race_event_id, race_registration_id, contact_id, contact_email, kind, status, amount_cents, application_fee_cents, net_to_host_cents, refunded_amount_cents, currency, created_at'

// `money: false` reads no payment at all.
async function loadRows(db, { historyIds, visibleIds, money }) {
  const [regs, pays] = await Promise.all([
    readByIds(historyIds, (chunk) => db
      .from('race_registrations').select(REGISTRATION_COLUMNS).in('race_event_id', chunk).order('id', { ascending: true })),
    money
      ? readByIds(visibleIds, (chunk) => db
          .from('race_payments').select(PAYMENT_COLUMNS).in('race_event_id', chunk).order('id', { ascending: true }))
      : { ok: true, rows: [] },
  ])
  if (!regs.ok) logWarn('event-reports', 'registrations read failed or ran out of pages', { err: regs.error, capped: !!regs.capped })
  if (!pays.ok) logWarn('event-reports', 'payments read failed or ran out of pages', { err: pays.error, capped: !!pays.capped })
  return {
    registrations: regs.ok ? regs.rows.map(normalizeRegistration) : null,
    payments: pays.ok ? pays.rows : null,
  }
}

// When each contact record was made (id → ISO), within the organisation (or,
// with none, the studio). null when any read failed.
async function loadContactCreatedAt(db, ids, { organizationId, studioId }) {
  const out = new Map()
  for (let i = 0; i < ids.length; i += CHUNK) {
    let q = db.from('contacts').select('id, created_at').in('id', ids.slice(i, i + CHUNK))
    q = organizationId ? q.eq('organization_id', organizationId) : q.eq('location_id', studioId)
    const { data, error } = await q.order('id', { ascending: true })
    if (error) { logWarn('event-reports', 'contacts read failed', { err: error }); return null }
    for (const c of data || []) out.set(c.id, c.created_at)
  }
  return out
}

/** `filter`: 'all', 'studio' (no host) or a host id. Anything else is 'all'. */
export function applyEventFilter(events, filter) {
  if (filter === 'studio') return events.filter((e) => !e.host_id)
  if (filter && filter !== 'all') return events.filter((e) => e.host_id === filter)
  return events
}

/**
 * Read the rows for a scope and make the reports.
 *
 * @param {import('@supabase/supabase-js').SupabaseClient} db  service role
 * @param {object} p
 * @param {{ visible: object[], history: object[], organizationId: string|null }} p.scope  from a load*ReportScope
 * @param {string} [p.filter]   'all' | 'studio' | a host id (staff)
 * @param {string} [p.period]   a REPORT_PERIODS key
 * @param {boolean} [p.money]  false for staff without an admin role at the
 *   studio: race_payments is not read and `abandoned` / `by_source` are not
 *   on the result at all.
 * @param {{ studioId: string }|null} [p.members]  set ONLY for staff who hold
 *   Contacts at the studio: adds the event-to-member report. A host never
 *   passes it.
 * @returns {Promise<{ period: object, event_count: number, abandoned?, by_source?, sell_through, no_show, repeat, members? }>}
 *   each report is null when a read it needed failed.
 */
export async function buildEventReports(db, { scope, filter = 'all', period, money = true, members = null }) {
  const chosen = applyEventFilter(scope.visible, filter)
  const { registrations, payments } = await loadRows(db, {
    historyIds: scope.history.map((e) => e.id),
    visibleIds: scope.visible.map((e) => e.id),
    money,
  })
  // In the period, and either on sale or already carrying an entry: a host's
  // untouched draft is not a row in a report.
  const withEntries = new Set((registrations || []).map((r) => r.event_id))
  const events = chosen.filter((e) => inPeriod(e, period) && (e.status == null || e.status === 'published' || withEntries.has(e.id)))
  const ids = new Set(events.map((e) => e.id))
  const visibleIds = new Set(scope.visible.map((e) => e.id))
  const regsVisible = registrations ? registrations.filter((r) => visibleIds.has(r.event_id)) : null
  const regsInPeriod = registrations ? registrations.filter((r) => ids.has(r.event_id)) : null

  const out = {
    period: periodOf(period),
    event_count: events.length,
    ...(money ? {
      abandoned: regsInPeriod && payments ? abandonedValue({ events, registrations: regsInPeriod, payments }) : null,
      by_source: regsInPeriod && payments ? revenueBySource({ events, registrations: regsInPeriod, payments }) : null,
    } : {}),
    sell_through: regsVisible ? sellThrough({ events, pool: scope.visible, registrations: regsVisible }) : null,
    no_show: regsInPeriod ? noShowRate({ events, registrations: regsInPeriod }) : null,
    repeat: registrations ? repeatAttendees({ events, history: registrations }) : null,
  }
  if (!members) return out

  // Staff with Contacts only. A failed read is "unknown", never "not a member".
  if (!registrations) { out.members = null; return out }
  const contactIds = eventContactIds({ events, history: registrations })
  const createdAt = await loadContactCreatedAt(db, contactIds, { organizationId: scope.organizationId, studioId: members.studioId })
  let memberIds = null
  try {
    memberIds = new Set(await currentMemberIds(db, members.studioId, 'anywhere'))
  } catch (e) {
    logWarn('event-reports', 'membership read failed', { err: e })
  }
  out.members = eventToMember({ events, history: registrations, createdAt, memberIds })
  return out
}
