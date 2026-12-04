// TRIALPRODUCTS.2 — a studio's Trial products list and the catalogue it is
// ticked from (plan docs/superpowers/plans/2026-12-02-trial-products.md).
//
//   locations.settings.trial_products = [
//     { platform: 'glofox' | 'un1t_online', product_id, plan_code?, days? }, …
//   ]
//
// An owner ticks which Glofox memberships (or single plans of one) and which
// un1t.online products are trials at the studio. The list is the studio's own:
// an entry whose platform is not the studio's is refused on write, and every
// read here is scoped to the one studio (service role: RLS does nothing).
//
// Server code. The pure shape (parse, key) lives in trial-products-shape.js so
// the settings card can import it; it is re-exported here for server callers.
import { z } from 'zod'
import { stripPlanPrefix } from '@/lib/glofox-catalog'
import { formatMoneyMinor } from '@/lib/money-format'
import { readMembershipSource, UN1T_MEMBERSHIP_SOURCES } from '@/lib/pipeline-offer-claims'
import {
  TRIAL_PLATFORMS, MAX_TRIAL_PRODUCTS, TRIAL_DAYS_MIN, TRIAL_DAYS_MAX,
  cleanPlanCode, parseTrialProducts, trialProductKey,
} from '@/lib/trial-products-shape'

export { parseTrialProducts, trialProductKey, TRIAL_PLATFORMS, MAX_TRIAL_PRODUCTS }

// One studio's catalogue is tens of rows; one page is plenty.
const PAGE = 1000
// locations.membership_source for a Glofox studio (mig 717's CHECK).
const GLOFOX_MEMBERSHIP_SOURCE = 'glofox'
const UN1T_ARCHIVED = 'archived'

const text = (v) => (typeof v === 'string' ? v.trim() : '')
const byName = (a, b) => a.name.localeCompare(b.name)

// ── The strict write schema ────────────────────────────────────────────────
const EntrySchema = z.object({
  platform: z.enum(TRIAL_PLATFORMS),
  product_id: z.string().trim().min(1).max(120),
  plan_code: z.string().trim().max(120).nullish(),
  days: z.number().int().min(TRIAL_DAYS_MIN).max(TRIAL_DAYS_MAX).nullish(),
}).strict().superRefine((entry, ctx) => {
  if (entry.platform !== 'glofox' && cleanPlanCode(entry.plan_code)) {
    ctx.addIssue({ code: 'custom', path: ['plan_code'], message: 'Only a Glofox membership has plans.' })
  }
})

/**
 * The PUT body's `products`: at most 50 entries, each strictly shaped. The
 * output is normalised (plan_code null when absent or blank, days null when
 * absent) and a repeated (platform, product, plan) is kept once, the first.
 */
export const TrialProductsSchema = z.array(EntrySchema).max(MAX_TRIAL_PRODUCTS).transform((list) => {
  const out = []
  const seen = new Set()
  for (const raw of list) {
    const entry = {
      platform: raw.platform,
      product_id: raw.product_id,
      plan_code: cleanPlanCode(raw.plan_code),
      days: raw.days ?? null,
    }
    const key = trialProductKey(entry)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(entry)
  }
  return out
})

// ── The studio's platform ──────────────────────────────────────────────────
/** 'glofox' | 'un1t_online' | null from a locations.membership_source value. */
export function trialPlatformOfSource(source) {
  if (UN1T_MEMBERSHIP_SOURCES.includes(source)) return 'un1t_online'
  if (source === GLOFOX_MEMBERSHIP_SOURCE) return 'glofox'
  return null
}

// ── Glofox options ─────────────────────────────────────────────────────────
/**
 * A Glofox plan's own length in days, from its credit lines' expiry
 * ({ interval: 'day' | 'week' | 'month', interval_count }, the shape
 * glofox-credit-window.js reads). Days and weeks convert exactly; a month has
 * no fixed number of days, so it is null, as is a plan with no active credit
 * line or with one that cannot be read. Several lines: the shortest. Pure.
 * @returns {number | null}
 */
export function glofoxPlanDays(plan) {
  if (!plan || typeof plan !== 'object') return null
  const lines = (Array.isArray(plan.credits) ? plan.credits : []).filter((c) => c && c.active === true)
  if (lines.length === 0) return null
  let shortest = null
  for (const line of lines) {
    const expiry = line.expiry
    if (!expiry || typeof expiry !== 'object') return null
    const n = Number(expiry.interval_count)
    if (!Number.isInteger(n) || n < 1) return null
    let days
    if (expiry.interval === 'day') days = n
    else if (expiry.interval === 'week') days = 7 * n
    else return null
    if (shortest === null || days < shortest) shortest = days
  }
  return shortest
}

// A catalogue plan's price is in major units (glofox-catalog.js). The plan
// names no currency in any body the CRM has stored, so one it does carry is
// used and the display default (money-format.js) stands in otherwise.
function glofoxPlanPrice(plan) {
  if (plan?.price == null || plan.price === '') return ''
  const price = Number(plan.price)
  if (!Number.isFinite(price) || price < 0) return ''
  if (price === 0) return 'Free'
  const currency = text(plan.currency).toUpperCase()
  return currency ? formatMoneyMinor(Math.round(price * 100), currency) : formatMoneyMinor(Math.round(price * 100))
}

async function glofoxOptions(db, locationId) {
  const { data, error } = await db
    .from('glofox_memberships')
    .select('glofox_membership_id, name, name_clean, plans, active, private')
    .eq('location_id', locationId)
    .order('name', { ascending: true })
    .range(0, PAGE - 1)
  if (error) throw new Error(`trial products: the Glofox memberships could not be read: ${error.message}`)
  const groups = []
  for (const m of data || []) {
    // The live public set plus the private ones the sync learned by id (mig 796).
    if (m?.active !== true && m?.private !== true) continue
    const productId = text(m.glofox_membership_id)
    if (!productId) continue
    const name = text(m.name_clean) || stripPlanPrefix(m.name) || text(m.name) || productId
    const plans = []
    const seen = new Set()
    for (const p of Array.isArray(m.plans) ? m.plans : []) {
      const code = cleanPlanCode(p?.code)
      if (!code || seen.has(code)) continue
      seen.add(code)
      plans.push({
        product_id: productId,
        plan_code: code,
        name: `${name}: ${text(p.name) || code}`,
        detail: glofoxPlanPrice(p),
        platform_days: glofoxPlanDays(p),
      })
    }
    groups.push({
      head: { product_id: productId, plan_code: null, name, detail: 'All plans', platform_days: null },
      plans: plans.sort(byName),
    })
  }
  // By membership name, each membership followed by its own plans.
  groups.sort((a, b) => byName(a.head, b.head))
  return groups.flatMap((g) => [g.head, ...g.plans])
}

// ── un1t.online options ────────────────────────────────────────────────────
async function un1tOptions(db, locationId) {
  const { data, error } = await db
    .from('un1t_products')
    .select('un1t_id, title, type, status, price_cents, currency, expire_credits_in_days:raw->>expire_credits_in_days')
    .eq('location_id', locationId)
    .order('title', { ascending: true })
    .range(0, PAGE - 1)
  if (error) throw new Error(`trial products: the un1t.online products could not be read: ${error.message}`)
  const options = []
  const seen = new Set()
  for (const p of data || []) {
    const productId = text(p?.un1t_id)
    if (!productId || seen.has(productId) || p.status === UN1T_ARCHIVED) continue
    seen.add(productId)
    const price = p.price_cents === 0
      ? 'Free'
      : formatMoneyMinor(p.price_cents, text(p.currency).toUpperCase() || undefined)
    const days = p.expire_credits_in_days == null || p.expire_credits_in_days === '' ? NaN : Number(p.expire_credits_in_days)
    options.push({
      product_id: productId,
      plan_code: null,
      name: text(p.title) || productId,
      detail: [text(p.type).replace(/_/g, ' '), price].filter(Boolean).join(' · '),
      platform_days: Number.isInteger(days) && days > 0 ? days : null,
    })
  }
  return options.sort(byName)
}

/**
 * What the studio can tick: its platform and that platform's catalogue.
 * Glofox: one option for each membership as a whole (`plan_code` null) and one
 * for each plan of it. un1t.online: one option per product that is not
 * archived. A studio on neither has `platform` null and no options.
 * Throws when the platform or the catalogue cannot be read.
 *
 * @param {object} db  service-role client (the caller has judged access)
 * @param {{ id: string } | string} location
 * @returns {Promise<{ platform: 'glofox' | 'un1t_online' | null,
 *   options: Array<{ product_id: string, plan_code: string | null, name: string, detail: string, platform_days: number | null }> }>}
 */
export async function trialProductOptions(db, location) {
  const locationId = typeof location === 'string' ? location : location?.id
  if (!locationId) throw new TypeError('trial products: a studio is required')
  const res = await readMembershipSource(db, locationId)
  if (!res.ok) throw new Error("trial products: the studio's membership source could not be read")
  const platform = trialPlatformOfSource(res.source)
  if (platform === 'glofox') return { platform, options: await glofoxOptions(db, locationId) }
  if (platform === 'un1t_online') return { platform, options: await un1tOptions(db, locationId) }
  return { platform: null, options: [] }
}

/**
 * The studio's saved Trial products, read tolerantly (parseTrialProducts).
 * Throws on a read error; a studio that does not exist has none.
 * @returns {Promise<Array<{ platform: string, product_id: string, plan_code: string | null, days: number | null }>>}
 */
export async function loadTrialProducts(db, locationId) {
  if (!locationId) throw new TypeError('trial products: a studio is required')
  const { data, error } = await db
    .from('locations')
    .select('settings')
    .eq('id', locationId)
    .maybeSingle()                         // primary key; 0 rows = no studio
  if (error) throw new Error(`trial products: the studio settings could not be read: ${error.message}`)
  return parseTrialProducts(data?.settings)
}
