// HOSTSTATS.1 — retention for event_page_views (mig 821): a row older than
// EVENT_PAGE_VIEWS_RETENTION_DAYS goes. An arm of the daily
// /api/cron/purge-webhook-payloads run, with ITS OWN heartbeat row
// ('purge-event-page-views', mig 822): the parent's row is stamped whatever
// this arm did, and the health check reads only is_stale, so an arm that
// failed every night would otherwise page nobody.
//
// Delete-as-you-go (the parent's idiom): read the oldest PURGE_PAGE ids past
// the cutoff, delete exactly those (the cutoff rides on the delete too), and
// repeat; a short page ends the run, MAX_PAGES bounds it (the backlog drains
// over following nights). A failed read or delete returns ok:false with
// what was deleted so far; nothing here throws.
//
// EVENTFUNNEL.1 — event_funnel_steps (mig 922) is purged in the same run, on
// the same cutoff and in the same paged way, after the views: a step is read
// only against a view of the same visit, so it has no use once that is gone.
// The result's `deleted` and `pages` stay the views' own; the steps are
// `steps_deleted`. One heartbeat still: the row is stamped only when both
// tables purged cleanly, with the same keys as before.

import { stampHeartbeat } from '@/lib/cron-heartbeat'
import { PURGE_EVENT_PAGE_VIEWS_HEARTBEAT } from '@/lib/cron-arm-health'
import { logWarn } from '@/lib/log'

export const EVENT_PAGE_VIEWS_RETENTION_DAYS = 180
export const PURGE_PAGE = 500
const MAX_PAGES = 20

export function eventPageViewsCutoff(nowMs = Date.now()) {
  return new Date(nowMs - EVENT_PAGE_VIEWS_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

async function purgeTable(db, table, cutoff) {
  let deleted = 0
  let pages = 0
  for (;;) {
    if (pages >= MAX_PAGES) return { ok: true, deleted, pages, capped: true }
    const { data, error } = await db
      .from(table)
      .select('id')
      .lt('created_at', cutoff)
      .order('created_at', { ascending: true })
      .range(0, PURGE_PAGE - 1)
    if (error) return { ok: false, error, deleted, pages }
    const ids = (Array.isArray(data) ? data : []).map((r) => r.id)
    if (ids.length === 0) break
    const { error: delErr } = await db.from(table).delete().in('id', ids).lt('created_at', cutoff)
    if (delErr) return { ok: false, error: delErr, deleted, pages }
    deleted += ids.length
    pages += 1
    if (ids.length < PURGE_PAGE) break
  }
  return { ok: true, deleted, pages }
}

export async function purgeEventPageViews(db, { nowMs = Date.now() } = {}) {
  const cutoff = eventPageViewsCutoff(nowMs)
  const views = await purgeTable(db, 'event_page_views', cutoff)
  if (!views.ok) return { ok: false, error: views.error, deleted: views.deleted, pages: views.pages, cutoff }
  const steps = await purgeTable(db, 'event_funnel_steps', cutoff)
  if (!steps.ok) return { ok: false, error: steps.error, deleted: views.deleted, pages: views.pages, steps_deleted: steps.deleted, cutoff }
  const capped = views.capped === true || steps.capped === true
  return { ok: true, deleted: views.deleted, pages: views.pages, steps_deleted: steps.deleted, cutoff, ...(capped ? { capped: true } : {}) }
}

/** The arm as the parent cron calls it: run, then stamp our own row only on a clean run. */
export async function runEventPageViewsPurgeArm(db, opts = {}) {
  const result = await purgeEventPageViews(db, opts)
  if (result.ok) {
    try {
      await stampHeartbeat(PURGE_EVENT_PAGE_VIEWS_HEARTBEAT, { deleted: result.deleted, pages: result.pages, cutoff: result.cutoff, capped: result.capped === true })
    } catch (err) {
      logWarn('cron.purge-event-page-views', 'heartbeat stamp failed', { err })
    }
  } else {
    logWarn('cron.purge-event-page-views', 'purge failed; not stamping', { err: result.error, deleted: result.deleted, pages: result.pages })
  }
  return result
}
