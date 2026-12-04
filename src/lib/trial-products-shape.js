// TRIALPRODUCTS.2 — the shape of a studio's Trial products list
// (locations.settings.trial_products), with no server import: the settings
// card (a client component) and the server module (trial-products.js) both
// read it from here.
//
//   TrialProduct = { platform: 'glofox' | 'un1t_online', product_id: string,
//                    plan_code: string | null, days: number | null }
//
// product_id is glofox_memberships.glofox_membership_id or un1t_products.un1t_id.
// plan_code (Glofox only) narrows the entry to one plan of the membership;
// null means every plan of it. days overrides the platform's own expiry.

export const TRIAL_PLATFORMS = Object.freeze(['glofox', 'un1t_online'])
export const MAX_TRIAL_PRODUCTS = 50
export const TRIAL_DAYS_MIN = 1
export const TRIAL_DAYS_MAX = 365

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** A plan code as stored: a trimmed string, or null when absent or blank. */
export function cleanPlanCode(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return null
  return value.trim() || null
}

/** Whole days from 1 to 365, or null. */
export function cleanTrialDays(value) {
  return Number.isInteger(value) && value >= TRIAL_DAYS_MIN && value <= TRIAL_DAYS_MAX ? value : null
}

/**
 * The identity of a list entry (and of a catalogue option on the same
 * platform): platform, product and plan. Two entries with one key are one.
 * @param {{ platform?: string, product_id?: string, plan_code?: string | null }} entry
 */
export function trialProductKey(entry) {
  return `${entry?.platform ?? ''}:${String(entry?.product_id ?? '').trim()}:${cleanPlanCode(entry?.plan_code) ?? ''}`
}

/**
 * The stored list, read tolerantly: an entry that cannot be read is skipped,
 * never thrown; a days value that is not 1..365 reads as "no override"; a
 * repeated entry is kept once; at most 50 are returned.
 * @param {object | null | undefined} settings  locations.settings
 * @returns {Array<{ platform: string, product_id: string, plan_code: string | null, days: number | null }>}
 */
export function parseTrialProducts(settings) {
  const list = isObj(settings) && Array.isArray(settings.trial_products) ? settings.trial_products : []
  const out = []
  const seen = new Set()
  for (const raw of list) {
    if (!isObj(raw)) continue
    if (!TRIAL_PLATFORMS.includes(raw.platform)) continue
    const productId = typeof raw.product_id === 'string' ? raw.product_id.trim() : ''
    if (!productId) continue
    const entry = {
      platform: raw.platform,
      product_id: productId,
      // A plan code belongs to a Glofox membership only.
      plan_code: raw.platform === 'glofox' ? cleanPlanCode(raw.plan_code) : null,
      days: cleanTrialDays(raw.days),
    }
    const key = trialProductKey(entry)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(entry)
    if (out.length >= MAX_TRIAL_PRODUCTS) break
  }
  return out
}
