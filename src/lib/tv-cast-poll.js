// SCREENMODE.9 — how often the public cast page (/tv/cast/<token>) polls its
// content endpoint for a push.
//
// A browser casting to a TV polls every CAST_POLL_MS. The Hatch Street Android
// TV boxes load the page with ?kiosk=1 and poll only every CAST_KIOSK_POLL_MS:
// a content push rings their doorbell so they reload at once, and the slow poll
// is just the safety net. Six web views at 6 s would be millions of requests a
// month.

export const CAST_POLL_MS = 6000
export const CAST_KIOSK_POLL_MS = 60_000

/** True only for the exact string '1' (the `?kiosk=1` query value). */
export function isKioskParam(value) {
  return value === '1'
}

/** The poll interval for a cast page, in milliseconds. */
export function castPollMs(kiosk) {
  return kiosk ? CAST_KIOSK_POLL_MS : CAST_POLL_MS
}

// TVDATE.1 — a 404 from the feed means only "no such TV" or "inactive" (a read
// error is 500). A screen left on for a deleted or switched-off TV backs off to
// one poll every 5 minutes instead of hammering the feed, and returns to its
// normal cadence by itself on the next 200 (a re-activated TV recovers).
export const CAST_GONE_POLL_MS = 300_000

// TVDATE.1 — the hard deadline for one poll (the fetch AND the body read). A
// TV runs for weeks on studio Wi-Fi; a request that never settles is abandoned
// here and treated like a network error, so the poll chain can never stall.
export const CAST_POLL_TIMEOUT_MS = 20_000

/**
 * How long to wait before the next poll, given the last poll's HTTP status.
 * Only a 404 backs off; 200, 429, 500 and a network error (null) keep the
 * normal interval.
 * @param {{ kiosk: boolean, lastStatus?: number | null }} opts
 * @returns {number}
 */
export function nextCastPollMs({ kiosk, lastStatus }) {
  return lastStatus === 404 ? CAST_GONE_POLL_MS : castPollMs(kiosk)
}

/**
 * What the cast page compares between polls to decide the screen changed.
 * `pushed_at` alone is not enough: dated rows created in one statement share an
 * `updated_at`, so at midnight it would not move. The image address and the
 * date do. Null content (idle) is the null key.
 * @param {{ pushed_at?: string|null, resolved_url?: string|null, show_on?: string|null } | null | undefined} content
 * @returns {string | null}
 */
export function castContentKey(content) {
  if (!content) return null
  return JSON.stringify([content.pushed_at ?? null, content.resolved_url ?? null, content.show_on ?? null])
}
