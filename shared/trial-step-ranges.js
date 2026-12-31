// TRIALPANEL.1 — the periods the "Trial page steps" panel offers, on the web Ads
// page and (PHONEMKT.1) on the phone's Ads report.
//
// Import-free on purpose: the panel is a client component and the read behind
// it is server code, and both name a period by these keys.
//
// A period is whole calendar days of the ads day zone, built the way the rest
// of the Ads page builds its "Last 30 days": from the day it was N × 24 hours
// ago up to today, so "Last 30 days" is today and the 30 days before it
// (trialStepsWindow in src/lib/ads/trial-steps.js turns a key into the days).

/** @type {ReadonlyArray<Readonly<{ key: string, label: string, fromDaysAgo: number, toDaysAgo: number }>>} */
export const TRIAL_STEP_RANGES = Object.freeze([
  Object.freeze({ key: 'today', label: 'Today', fromDaysAgo: 0, toDaysAgo: 0 }),
  Object.freeze({ key: 'yesterday', label: 'Yesterday', fromDaysAgo: 1, toDaysAgo: 1 }),
  Object.freeze({ key: '7d', label: 'Last 7 days', fromDaysAgo: 7, toDaysAgo: 0 }),
  Object.freeze({ key: '14d', label: 'Last 14 days', fromDaysAgo: 14, toDaysAgo: 0 }),
  Object.freeze({ key: '30d', label: 'Last 30 days', fromDaysAgo: 30, toDaysAgo: 0 }),
  Object.freeze({ key: '90d', label: 'Last 90 days', fromDaysAgo: 90, toDaysAgo: 0 }),
])

/** The period the Ads page itself is on ("Last 30 days"): what the server renders first. */
export const DEFAULT_TRIAL_STEP_RANGE = '30d'

/** @param {unknown} key @returns {boolean} */
export const isTrialStepRange = (key) => typeof key === 'string' && TRIAL_STEP_RANGES.some((r) => r.key === key)
