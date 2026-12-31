// PHONEMKT.1 — the calls behind the Ads report and Email results screens, via
// api(), so the sign-in, "View as user" and studio headers cannot drift. All
// read-only. Each answers api()'s { success, data?, error? }.
//
// The ads routes judge `dashboard_ads`, and the email ones Email Marketing, at
// the studio asked for or the email's own.
import { api } from './api'

const q = encodeURIComponent

/** The last 30 days: { days, kpis, trend, perAd, sync }. */
export const fetchAdsReport = (locationId) =>
  api(`/api/dashboard/ads/report?location_id=${q(locationId)}`, { locationId })

/** The trial page's steps over a period (a key of TRIAL_STEP_RANGES). */
export const fetchTrialSteps = (locationId, range) =>
  api(`/api/dashboard/ads/trial-steps?location_id=${q(locationId)}&range=${q(range)}`, { locationId })

/** Sent emails, newest first, with each one's results: { emails, more }. */
export const fetchEmailResults = (locationId, limit) =>
  api(`/api/communications/campaigns/results?location_id=${q(locationId)}&limit=${q(limit)}`, { locationId })

export const fetchEmailResult = (id) => api(`/api/communications/campaigns/${q(id)}/results`)

/** Clicks per link: [{ url, clicks, unique_clickers }]. */
export const fetchEmailLinks = (id) => api(`/api/campaigns/${q(id)}/links`)

/** What people who clicked did next, against people who never opened it. */
export const fetchEmailOutcomes = (id, days) => api(`/api/campaigns/${q(id)}/outcomes?window_days=${q(days)}`)
