// EVENTSHARE.1 — the sitemap of ONE host: the public event pages whose
// canonical address is on the host being asked.
//
// This deployment serves many hosts (the CRM, the in-code brands, every
// tenant's own domain), and each event has one address: the customer host of
// its studio (resolveCustomerBaseUrl; here customerHostsForOrg, the same rule
// for a whole organisation at once). So the sitemap of a host lists exactly
// the pages that name that host as canonical, and nothing of another
// tenant's:
//   host → its organisation (resolveTenantOrgId) → that organisation's
//   studios whose customer host IS this host → their events.
// A host with no organisation (the CRM) has an empty sitemap.
//
// What is listed: an event that is published, active and still to come on its
// studio's own day (the rule every public listing uses; there is no other
// "hidden" switch on an event), each host page (/h/<slug>) and series page
// (/event/series/<slug>) that has such an event. Nothing else is read.
//
// Reads are paged (a select returns at most 1,000 rows) and a failed read
// throws: a sitemap that quietly lost its events would tell a search engine
// they are gone.

import { todayIsoIn } from '@shared/events'
import { zoneOfLocation } from './location-time'
import { normalizeHost } from './brands'
import { resolveTenantOrgId } from './tenant-domains-edge'
import { customerHostsForOrg } from './tenant-host'

const PAGE = 1000
const ID_CHUNK = 100
/** The sitemap protocol's own limit on one file. */
export const SITEMAP_MAX_URLS = 50_000

// Every row of a query, 1,000 at a time. `build(from, to)` returns the ranged,
// ordered query for that page.
async function readAll(build, what) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(`sitemap: ${what} read failed`)
    out.push(...(data || []))
    if (!data || data.length < PAGE) return out
  }
}

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
const latest = (a, b) => (!a ? b : !b ? a : (Date.parse(a) >= Date.parse(b) ? a : b))
const entry = (url, lastModified) => (lastModified ? { url, lastModified } : { url })

/**
 * @param {object} db service-role client
 * @param {string|null} host the request's Host header
 * @param {{ nowMs?: number, resolveOrgId?: Function }} [opts]
 * @returns {Promise<Array<{ url: string, lastModified?: string }>>}
 */
export async function sitemapEntriesForHost(db, host, { nowMs = Date.now(), resolveOrgId = resolveTenantOrgId } = {}) {
  const hostKey = normalizeHost(host)
  if (!hostKey) return []
  const orgId = await resolveOrgId(hostKey, { db, nowMs })
  if (!orgId) return []

  const locations = await readAll((from, to) => db
    .from('locations')
    .select('id, timezone')
    .eq('organization_id', orgId)
    .order('id')
    .range(from, to), 'locations')
  const hosts = await customerHostsForOrg(db, orgId, locations.map((l) => l.id))
  // The studios whose public pages live on THIS host, each with its own today.
  const todayOf = new Map(locations
    .filter((l) => hosts.get(l.id) === hostKey)
    .map((l) => [l.id, todayIsoIn(zoneOfLocation(l), nowMs)]))
  if (todayOf.size === 0) return []
  const earliestToday = [...todayOf.values()].sort()[0]

  const events = []
  for (const ids of chunks([...todayOf.keys()], ID_CHUNK)) {
    const rows = await readAll((from, to) => db
      .from('race_events')
      .select('id, slug, race_date, updated_at, location_id, host_id, series_id')
      .in('location_id', ids)
      .eq('active', true)
      .eq('status', 'published')
      .gte('race_date', earliestToday)
      .order('id')
      .range(from, to), 'events')
    // Upcoming on the event's OWN studio's day (race_date is a calendar day).
    events.push(...rows.filter((e) => e.slug && String(e.race_date).slice(0, 10) >= todayOf.get(e.location_id)))
  }

  const base = `https://${hostKey}`
  const out = events
    .sort((a, b) => String(a.race_date).localeCompare(String(b.race_date)) || String(a.slug).localeCompare(String(b.slug)))
    .map((e) => entry(`${base}/event/${encodeURIComponent(e.slug)}`, e.updated_at))

  // A host's page, when the host has an event listed above and its own
  // address (its anchor studio's) is on this host.
  const byHost = new Map()
  const bySeries = new Map()
  for (const e of events) {
    if (e.host_id) byHost.set(e.host_id, latest(byHost.get(e.host_id), e.updated_at))
    if (e.series_id) bySeries.set(e.series_id, latest(bySeries.get(e.series_id), e.updated_at))
  }
  for (const ids of chunks([...byHost.keys()], ID_CHUNK)) {
    const rows = await readAll((from, to) => db
      .from('event_hosts')
      .select('id, slug, anchor_location_id, updated_at')
      .eq('organization_id', orgId)
      .in('id', ids)
      .order('id')
      .range(from, to), 'hosts')
    for (const h of rows) {
      if (h.slug && todayOf.has(h.anchor_location_id)) out.push(entry(`${base}/h/${encodeURIComponent(h.slug)}`, latest(byHost.get(h.id), h.updated_at)))
    }
  }
  for (const ids of chunks([...bySeries.keys()], ID_CHUNK)) {
    const rows = await readAll((from, to) => db
      .from('event_series')
      .select('id, slug, location_id')
      .in('id', ids)
      .order('id')
      .range(from, to), 'series')
    for (const s of rows) {
      if (s.slug && todayOf.has(s.location_id)) out.push(entry(`${base}/event/series/${encodeURIComponent(s.slug)}`, bySeries.get(s.id)))
    }
  }
  return out.slice(0, SITEMAP_MAX_URLS)
}

const xmlText = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** The entries as a sitemaps.org urlset. A lastModified that is not a date is left out. */
export function sitemapXml(entries) {
  const rows = (entries || []).map((e) => {
    const ms = Date.parse(e.lastModified || '')
    const lastmod = Number.isFinite(ms) ? `<lastmod>${new Date(ms).toISOString()}</lastmod>` : ''
    return `<url><loc>${xmlText(e.url)}</loc>${lastmod}</url>`
  })
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...rows, '</urlset>', ''].join('\n')
}
