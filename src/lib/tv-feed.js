// @ts-check
// TV.1 / TVDATE.1 — the public TV feed, resolved in-process.
//
// The body of GET /api/public/tv/[token]/content, moved here so the cast pages
// (/tv/cast/<token> and /tv/<code>) can build their first render without an
// HTTP self-fetch: a self-fetch reaches the feed from the SERVER's address, so
// every visitor's page load shared one rate-limit bucket. The route and the
// pages now both call resolveTvFeed with the visitor's own IP.
//
// `param` is the TV's token, or its six-character short code (normaliseTvCode
// decides). The answer never carries the token.
//
// Rate limiting:
//   - per param + IP, 240 a minute, both paths (the tv-live polled-route
//     convention: a TV polls ~10-20 a minute, so a legit TV never hits it).
//     The token path keys on the raw token exactly as before; the code path
//     keys on the NORMALISED code so case and space variants share a bucket.
//   - code path only: an atomic per-IP backstop on EVERY request (tv-code:<ip>,
//     600 a minute: about 10 polls a minute for each of a studio's screens
//     behind one address, with room to spare), charged before the lookup. It
//     bounds a sweep of guesses without a separate budget for misses.
//   There is deliberately NO low per-IP cap and no miss budget. A studio's
//   screens share one public address with its guest Wi-Fi, so a low shared
//   cap lets a few dead screens (a deleted TV keeps polling a 404) or anyone
//   on the Wi-Fi typing wrong codes lock the studio's own TVs out. Since
//   Ruling 7 a short code never yields the token and opens only what is
//   already on a public wall, so the studio's own screens staying up wins.
//   (A screen that gets a 404 also backs its poll off: nextCastPollMs.)
//   Both fail open inside rate-limit.js: a limiter outage must never black out
//   a studio TV.
//
// Answers 200 with the feed; 404 { error: 'invalid_token' } for no such TV or
// an inactive one; 500 { error: 'lookup_failed' } when the display read
// failed. As { status, body } or, when a limiter refuses, { status: 429,
// rateLimit } for the caller to turn into rateLimitResponse(rateLimit).
//
// content.source_type 'template' (TV-TEMPLATE.1) carries an extra
// `template` field: { zones, values } — the base image arrives as
// the usual resolved_url; the client overlays the zone text.
//
// content.source_type 'generated' (HYROX-TC.3) carries an extra
// `board` field re-fetched from hyrox_sessions.board by source_ref
// (the session id) — no snapshot lives on tv_content itself.

import { getLocationBranding } from '@/lib/location-branding'
import { boardZoneForLocation } from '@/lib/tv-board-zone'
import { todayStrIn } from '@/lib/location-time'
import { readTodaysScheduled, normaliseTvCode } from '@/lib/tv-schedule'
import { tvContentPublicUrl } from '@/lib/tv-content-url'
import { logError } from '@/lib/log'
import { checkRateLimit } from '@/lib/rate-limit'

export const TV_PARAM_RL = Object.freeze({ max: 240, windowMs: 60_000 })
export const TV_CODE_BACKSTOP_RL = Object.freeze({ max: 600, windowMs: 60_000 })

// PostgREST's answer to .single() when no row matched: a 404, not a read error.
const NO_ROWS = 'PGRST116'

const DISPLAY_COLUMNS = 'id, label, location_id, active, rotation'

/**
 * What the public feed says about how content reached the screen. The stored
 * `tv_content.triggered_by` of a hand push is `manual:<profile id>` (older rows
 * hold other client-chosen values), and the feed is public: it publishes the
 * kind of trigger, never who it was. Only an automatic job's own name passes.
 *
 * @param {string | null | undefined} stored
 * @returns {string}
 */
export function publicTrigger(stored) {
  return typeof stored === 'string' && stored.startsWith('cron:') ? stored : 'manual'
}

/**
 * @param {import('@/lib/supabase').Db} db service-role client
 * @param {string} param the TV's token or short code
 * @param {{ ip: string, nowMs?: number }} opts
 * @returns {Promise<{ status: number, body?: any, rateLimit?: import('@/lib/rate-limit').RateLimitResult }>}
 */
export async function resolveTvFeed(db, param, { ip, nowMs = Date.now() }) {
  if (!param) return { status: 400, body: { error: 'missing_token' } }

  const code = normaliseTvCode(param)

  // Code path: the atomic per-IP backstop on every request, before the lookup.
  if (code) {
    const backstop = await checkRateLimit(db, `tv-code:${ip}`, TV_CODE_BACKSTOP_RL)
    if (!backstop.allowed) return { status: 429, rateLimit: backstop }
  }

  const limit = await checkRateLimit(db, `tv-content:${code || param}:${ip}`, TV_PARAM_RL)
  if (!limit.allowed) return { status: 429, rateLimit: limit }

  // 1. Resolve the token (or short code) → display
  const { data: display, error: dErr } = code
    ? await db.from('tv_displays').select(DISPLAY_COLUMNS).eq('short_code', code).single()
    : await db.from('tv_displays').select(DISPLAY_COLUMNS).eq('token', param).single()
  // A read ERROR is 500, not 404, on both paths: the cast page mounts idle on
  // anything but 404 and keeps polling, so a TV that reloads (unattended, at
  // midnight) during a database blip recovers on its own instead of sitting
  // on "Invalid display URL.". No code, token or IP logged.
  if (dErr && dErr.code !== NO_ROWS) {
    logError('tv', 'display lookup failed', { path: code ? 'code' : 'token', pgCode: dErr.code, message: dErr.message })
    return { status: 500, body: { error: 'lookup_failed' } }
  }
  // 404 is exactly two cases: no such TV, or an inactive one.
  if (!display || !display.active) {
    return { status: 404, body: { error: 'invalid_token' } }
  }

  // TZ.12 — the studio's zone, for the idle screen's clock and day line (and,
  // TVDATE.1, for "today" in the dated-image lookup). A failed read falls back
  // to Europe/Dublin with a warning; never a blank TV. Resolved once, up front.
  const timezone = await boardZoneForLocation(db, display.location_id)

  const bucketUrl = tvContentPublicUrl

  // TVDATE.1 — today's dated image, un-overridden, beats whatever was pushed.
  // A failed or thrown read must never blank a screen: log it and fall through
  // to the existing path unchanged. Read alongside the tv_content row.
  const readScheduled = async () => {
    try {
      return await readTodaysScheduled(db, display.id, todayStrIn(timezone, nowMs))
    } catch (err) {
      return { row: null, error: err }
    }
  }

  // 2. Pull the current content row (or null = idle).
  const [{ row: scheduled, error: schedErr }, { data: content }] = await Promise.all([
    readScheduled(),
    db
      .from('tv_content')
      .select('source_type, source_ref, label, pushed_at, triggered_by, template_values')
      .eq('tv_display_id', display.id)
      .maybeSingle(),
  ])
  if (schedErr) {
    logError('tv', 'scheduled content read failed; serving the pushed content', { displayId: display.id, err: schedErr })
  }

  // Public bucket URL for storage-backed content. We resolve
  // server-side so the page doesn't need to know the Supabase
  // project URL or build paths.
  let resolvedUrl = null
  let template = null
  let board = null
  // A winning dated image is all the TV shows: skip resolving a template or
  // HYROX board it will not use.
  if (!scheduled) {
    if (content?.source_type === 'storage') {
      resolvedUrl = bucketUrl(content.source_ref)
    } else if (content?.source_type === 'url') {
      resolvedUrl = content.source_ref
    } else if (content?.source_type === 'template') {
      // TV-TEMPLATE.1 — source_ref is the tv_templates.id. Resolve
      // the base image + fixed zones; template_values holds the text.
      const { data: tpl } = await db
        .from('tv_templates')
        .select('base_image_path, zones')
        .eq('id', content.source_ref)
        .maybeSingle()
      if (tpl) {
        resolvedUrl = bucketUrl(tpl.base_image_path)
        template = {
          zones: Array.isArray(tpl.zones) ? tpl.zones : [],
          values: content.template_values || {},
        }
      }
      // tpl missing (template deleted) → resolvedUrl stays null and
      // the client falls back to the idle screen.
    } else if (content?.source_type === 'generated') {
      // HYROX-TC.3 — source_ref is the hyrox_sessions.id. Board JSON
      // stays authoritative on the session row (not snapshotted onto
      // tv_content), so a coach edit to an approved/published session
      // reflects here on the next poll instead of going stale.
      const { data: sess } = await db
        .from('hyrox_sessions')
        .select('board')
        .eq('id', content.source_ref)
        .maybeSingle()
      board = sess?.board || null
    }
  }

  // A template push whose template has since been deleted, or a
  // generated push whose session board is missing, has nothing to
  // render — treat it as idle rather than a broken render.
  const renderable = content && (
    content.source_type === 'template' ? Boolean(template)
    : content.source_type === 'generated' ? Boolean(board)
    : true
  )

  // TV-IDLE-LOGO — resolve the location's brand logo so the idle
  // screen shows it in place of the hard-coded "UN1T" wordmark.
  // Operator-editable via company_settings; logoUrl null → the
  // client keeps the wordmark fallback. Never throws.
  const branding = await getLocationBranding(db, display.location_id)

  return { status: 200, body: {
    timezone,
    display: {
      id: display.id,
      label: display.label,
      location_id: display.location_id,
      logo_url: branding.logoUrl,
      company_name: branding.companyName,
      // TV-ROTATION.1 — degrees the client counter-rotates the
      // stage by so content fills a non-landscape-mounted panel.
      rotation: display.rotation || 0,
    },
    content: scheduled
      ? {
          source_type: 'storage',
          resolved_url: bucketUrl(scheduled.source_ref),
          label: scheduled.label,
          pushed_at: scheduled.updated_at,
          triggered_by: 'scheduled',
          scheduled: true,
          show_on: scheduled.show_on,
        }
      : renderable
      ? {
          source_type: content.source_type,
          resolved_url: resolvedUrl,
          label: content.label,
          pushed_at: content.pushed_at,
          triggered_by: publicTrigger(content.triggered_by),
          // Present only for source_type 'template'.
          template,
          // Present only for source_type 'generated' (HYROX-TC.3).
          board,
        }
      : null,
  } }
}
