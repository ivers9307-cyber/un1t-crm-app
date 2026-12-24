// @ts-check
// ads/trial-steps.js — TRIALPANEL.1. The read behind the Ads page's "Trial
// page steps" panel: for ONE studio, how many visits to the €39 trial page
// reached each step of the card and how many bought, over a chosen period.
//
// TRIALSTEPS.1 made the card save its steps as funnel_events rows (funnel
// 'trial'). The counting is done by public.trial_page_step_counts (mig 928),
// which holds the rules a count must follow: visits and never rows, one page
// at a time, sales from trial_purchases and never the `paid` step, the preview
// check's rows left out, and nothing that says who a visitor is. This file
// names the studio, the page and the period, and shapes the answer.
//
// SCOPING. The function counts whatever studio it is handed and this file runs
// on the service role, so the CALLER decides who may read which studio: the
// Ads page hands over the signed-in person's active studio behind
// `dashboard_ads`, and the route checks the studio and the permission before
// it calls. The page counted is always the `trial` page of the studio's own
// organisation.
//
// A count that could not be read is `failed`, never a row of zeros.

import { DAY_MS, todayStrIn } from '@/lib/location-time'
import { adsDayZoneForDisplay } from '@/lib/ads/account-day'
import { createdAtWindow } from '@/lib/ads/attribution'
import { logError } from '@/lib/log'
import { TRIAL_PAGE_SLUG } from '@/lib/trial-page-slug'
import { TRIAL_STEP_RANGES, DEFAULT_TRIAL_STEP_RANGE } from '@/lib/ads/trial-step-ranges'

/**
 * @typedef {{ key: string, label: string, visits: number, pctOfTop: number, dropFromPrev: number, chose?: number, skipped?: number }} TrialStage
 * @typedef {{ tag: string|null, view: number, classStep: number, checkout: number, sales: number }} TrialAdRow
 * @typedef {{ range: string, zone: string, since: string, until: string, startIso: string, endIso: string }} TrialStepsWindow
 */

// The four stages, in the order a visitor meets them. `total` is the key of
// the function's `totals` that holds the stage's count. The class stage is one
// visit whether a class was chosen or skipped (the function counts the two
// together, so a visit that did both is one). `sales` is paid purchases, not a
// step the browser reported.
const TRIAL_STAGES = Object.freeze([
  Object.freeze({ key: 'view', label: 'Saw the trial card', total: 'view' }),
  Object.freeze({ key: 'class', label: 'Chose or skipped a class', total: 'class_step' }),
  Object.freeze({ key: 'checkout', label: 'Reached payment', total: 'checkout_view' }),
  Object.freeze({ key: 'sales', label: 'Bought', total: 'sales' }),
])

/** A count as a whole number, zero for anything else. @param {unknown} v @returns {number} */
function count(v) {
  const x = Number(v)
  return Number.isFinite(x) && x > 0 ? Math.round(x) : 0
}

/**
 * A period key as calendar days of `zone` and the instants that bound them.
 * Built as the Ads page builds its own window (loadAdsDashboard): the day it
 * was N × 24 hours ago up to today, both days whole. A key this file does not
 * know is the default period.
 * @param {string|null|undefined} rangeKey
 * @param {string} zone
 * @param {number} [nowMs]
 * @returns {TrialStepsWindow} `since`/`until` are inclusive days; [startIso, endIso) is half-open
 */
export function trialStepsWindow(rangeKey, zone, nowMs = Date.now()) {
  const fallback = /** @type {(typeof TRIAL_STEP_RANGES)[number]} */ (TRIAL_STEP_RANGES.find((r) => r.key === DEFAULT_TRIAL_STEP_RANGE))
  const range = TRIAL_STEP_RANGES.find((r) => r.key === rangeKey) || fallback
  const since = todayStrIn(zone, nowMs - range.fromDaysAgo * DAY_MS)
  const until = todayStrIn(zone, nowMs - range.toDaysAgo * DAY_MS)
  const { startIso, endIso } = createdAtWindow(since, until, zone)
  return { range: range.key, zone, since, until, startIso, endIso }
}

/**
 * The function's answer as the panel draws it. Pure.
 * `pctOfTop` is a stage's share of the visits that saw the card and
 * `dropFromPrev` the share lost since the stage before, as the /start panel
 * computes them (shapeFunnel). `countedFrom` is set only when counting starts
 * later than the period does: the studio's first recorded step falls inside it.
 * @param {any} raw what trial_page_step_counts answered
 * @param {{ startIso: string }} win the period asked for
 * @returns {{ recorded: boolean, countedFrom: string|null, pickerVisits: number, choseStudio: number, stages: TrialStage[], ads: TrialAdRow[], moreAds: number }}
 */
export function shapeTrialSteps(raw, win) {
  const totals = raw?.totals || {}
  const top = count(totals.view)
  /** @type {number|null} */
  let prev = null
  const stages = TRIAL_STAGES.map((s) => {
    const visits = count(totals[s.total])
    const pctOfTop = top > 0 ? Math.round((visits / top) * 100) : 0
    // Sales are counted from payments, so they can pass the step before them: that is no drop.
    const dropFromPrev = prev != null && prev > 0 ? Math.max(0, Math.round((1 - visits / prev) * 100)) : 0
    prev = visits
    /** @type {TrialStage} */
    const stage = { key: s.key, label: s.label, visits, pctOfTop, dropFromPrev }
    if (s.key === 'class') { stage.chose = count(totals.class_chosen); stage.skipped = count(totals.class_skipped) }
    return stage
  })

  const countedMs = raw?.counted_since ? Date.parse(raw.counted_since) : NaN
  const startMs = Date.parse(win?.startIso)
  const countedFrom = Number.isFinite(countedMs) && Number.isFinite(startMs) && countedMs > startMs ? new Date(countedMs).toISOString() : null

  /** @type {any[]} */
  const tags = Array.isArray(raw?.tags) ? raw.tags : []
  return {
    recorded: raw?.first_step_at != null,
    countedFrom,
    pickerVisits: count(totals.picker_view),
    choseStudio: count(totals.studio_chosen),
    stages,
    ads: tags.map((t) => ({
      tag: typeof t?.tag === 'string' && t.tag ? t.tag : null,
      view: count(t?.view),
      classStep: count(t?.class_step),
      checkout: count(t?.checkout_view),
      sales: count(t?.sales),
    })),
    moreAds: count(raw?.more_tags),
  }
}

/**
 * The id of the `trial` page of the studio's own organisation, or null when
 * the studio or the page does not exist. A failed read throws.
 * @param {import('@/lib/supabase').Db} db
 * @param {string} locationId
 * @returns {Promise<string|null>}
 */
async function trialPageIdFor(db, locationId) {
  const { data: location, error: locationError } = await db
    .from('locations').select('organization_id').eq('id', locationId).maybeSingle()
  if (locationError) throw new Error(`locations: ${locationError.message}`)
  if (!location?.organization_id) return null
  const { data: page, error: pageError } = await db
    .from('landing_pages').select('id')
    .eq('organization_id', location.organization_id).eq('slug', TRIAL_PAGE_SLUG).maybeSingle()
  if (pageError) throw new Error(`landing_pages: ${pageError.message}`)
  return page?.id || null
}

/**
 * The trial page's steps for one studio over a period. Never throws.
 *   { available: false }                 the studio's organisation has no trial page: no panel
 *   { available: true, failed: true, … } a read failed: the panel says so, and shows no number
 *   { available: true, failed: false, range, pagePath, window, recorded,
 *     countedFrom, pickerVisits, choseStudio, stages, ads, moreAds }
 * `window` is { since, until, zone }: inclusive calendar days of the ads day
 * zone (adsDayZoneForDisplay), the days the rest of the Ads page is on.
 * THE CALLER has already decided this person may read this studio's ads.
 * @param {import('@/lib/supabase').Db} db service-role client
 * @param {string} locationId the studio, authorised by the caller
 * @param {{ range?: string|null, nowMs?: number }} [opts]
 */
export async function loadTrialSteps(db, locationId, { range = null, nowMs = Date.now() } = {}) {
  const zone = await adsDayZoneForDisplay(db, locationId)
  const win = trialStepsWindow(range, zone, nowMs)
  const base = {
    available: true,
    range: win.range,
    pagePath: `/${TRIAL_PAGE_SLUG}`,
    window: { since: win.since, until: win.until, zone: win.zone },
  }
  try {
    const pageId = await trialPageIdFor(db, locationId)
    if (!pageId) return { available: false }
    const { data, error } = await db.rpc('trial_page_step_counts', {
      p_location: locationId, p_page: pageId, p_since: win.startIso, p_until: win.endIso,
    })
    if (error) throw new Error(`trial_page_step_counts: ${error.message}`)
    const raw = /** @type {any} */ (data)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.totals || typeof raw.totals !== 'object') {
      throw new Error('trial_page_step_counts answered an unexpected shape')
    }
    return { ...base, failed: false, ...shapeTrialSteps(raw, win) }
  } catch (err) {
    logError('ads-trial-steps', 'the trial page steps could not be read', { locationId, range: win.range, err })
    return { ...base, failed: true }
  }
}
