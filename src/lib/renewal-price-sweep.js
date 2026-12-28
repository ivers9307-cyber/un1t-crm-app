// src/lib/renewal-price-sweep.js
//
// RENEWPRICE.1 — one studio's pass of the "Change price after first payment"
// automation. Run by /api/cron/renewal-prices once a day, and only while
// the studio's switch is on.
//
// Who: a member of a chosen un1t.online membership who joined after it was
// switched on. One un1t_renewal_prices row each, and a finished row is never
// opened again, so a price a person edits later is left alone.
//
// Every membership is read live just before it is changed (the mirror's
// price_cents is the PRODUCT's price, not the member's), and
// renewal-price-rules.js decides from that read.

import { RENEWAL_PRICE_KEY, readRenewalConfig, priceForJoiner, decideRenewalPrice } from './renewal-price-rules'
import { createUn1tWriter, Un1tWriteRefused, UN1T_WRITE_CODES as C } from './un1t-online-write'
import { readRenewal, setRenewalPrice } from './un1t-online-write-ops'
import { readUn1tWriteSettings } from './un1t-online-settings'
import { getLocationZone } from './location-time'
import { inStaffPushHours } from './staff-push-hours'
import { sendOpsAlert } from './ops-alerts'
import { logError, logWarn } from './log'

const LOG_MODULE = 'renewal-prices'
// Up to four requests each, from a budget shared with members' bookings.
export const MAX_MEMBERS_PER_RUN = 6
// How far back a joiner is looked for: an outage longer than this needs a person.
const LOOKBACK_MS = 45 * 24 * 3_600_000
// Runs in a row with no clear answer before managers are told.
const UNCLEAR_BEFORE_ALERT = 2
const JOINERS_MAX = 500
const ROW_COLUMNS = 'un1t_subscription_id, un1t_user_id, product_id, joined_at, from_cents, to_cents, status, last_code, attempts, renews_at'

/**
 * @param {object} db service-role client
 * @param {string} locationId
 * @returns {Promise<{ ok: boolean, off?: boolean, reason?: string, found: number, done: number, waiting: number,
 *   refused: number, skipped: number, deferred: number }>} counts only.
 */
export async function sweepRenewalPrices(db, locationId, deps = {}) {
  const { writerFactory = createUn1tWriter, now = () => new Date(), deadlineMs = Infinity, alert = sendOpsAlert } = deps
  const out = { ok: true, found: 0, done: 0, waiting: 0, refused: 0, skipped: 0, deferred: 0 }
  const failed = (reason) => ({ ...out, ok: false, reason })

  const { data: setting, error: settingError } = await db.from('location_automations')
    .select('enabled, config').eq('location_id', locationId).eq('automation_key', RENEWAL_PRICE_KEY).maybeSingle()
  if (settingError) return failed('read_failed')
  const { buyersTold, rules } = readRenewalConfig(setting?.config)
  // un1t.online is told the member agreed, so never without the studio's word.
  if (setting?.enabled !== true || !buyersTold || rules.length === 0) return { ...out, off: true }

  const found = await recordJoiners(db, locationId, rules, now().getTime())
  if (found === null) return failed('read_failed')
  out.found = found

  const result = await changePrices()
  // Told even when the pass stopped early: the rows say what needs a person.
  await tellManagers(db, locationId, now().getTime(), alert)
  return result

  async function changePrices() {
    const { data: open, error } = await db.from('un1t_renewal_prices').select(ROW_COLUMNS)
      .eq('location_id', locationId).eq('status', 'pending')
      .order('checked_at', { ascending: true, nullsFirst: true }).order('un1t_subscription_id').limit(200)
    if (error) return failed('read_failed')
    const save = async (row, patch) => {
      const { data, error: saveError } = await db.from('un1t_renewal_prices')
        .update({ checked_at: now().toISOString(), ...patch })
        .eq('location_id', locationId).eq('un1t_subscription_id', row.un1t_subscription_id).eq('status', 'pending')
        .select('un1t_subscription_id')
      if (saveError || !data?.length) logError(LOG_MODULE, 'row not saved', { locationId, code: saveError?.code ?? 'no_row' })
      return !saveError && data.length > 0
    }

    // Every open member is asked about again at each run, longest unseen first,
    // but only while the settings still give them this price: one whose price was
    // removed, or restarted by switching off and on, is closed and never sent.
    const due = []
    for (const row of open) {
      const rule = rules.find((r) => r.product_id === row.product_id)
      if (rule && priceForJoiner(rule, row.joined_at) === row.to_cents) {
        due.push(row)
        continue
      }
      out.skipped++
      await save(row, { status: 'skipped', last_code: 'withdrawn', needs_alert: false, finished_at: now().toISOString() })
    }
    if (due.length === 0) return out

    const writer = await writerFactory(db, locationId)
    // A spent budget or a slow permission check is not a fault: try next run.
    const stopFor = (code, retryable) => (retryable ? out : failed(code))
    try {
      await writer.ensureOp('renewal_price')
    } catch (err) {
      if (!(err instanceof Un1tWriteRefused)) throw err
      return stopFor(err.code, err.result?.retryable)
    }

    const unclear = (row, code) => ({
      attempts: row.attempts + 1, last_code: code, ...(row.attempts + 1 === UNCLEAR_BEFORE_ALERT ? { needs_alert: true } : {}),
    })

    for (const [i, row] of due.entries()) {
      if (i >= MAX_MEMBERS_PER_RUN || Date.now() >= deadlineMs) {
        out.deferred = due.length - i
        break
      }
      let live = null
      try {
        live = await readRenewal(writer, row.un1t_subscription_id)
      } catch (err) {
        if (err instanceof Un1tWriteRefused) return stopFor(err.code, err.result?.retryable)
        logWarn(LOG_MODULE, 'membership could not be read', { locationId, code: err?.code ?? null, status: err?.status ?? null })
      }
      if (!live) {
        out.waiting++
        await save(row, unclear(row, 'unreadable'))
        continue
      }

      const { action, code = null } = decideRenewalPrice({ live, row })
      if (action === 'done') {
        out.done++
        await save(row, { status: 'done', last_code: null, needs_alert: false, from_cents: row.from_cents ?? live.priceCents, renews_at: live.nextChargeAt, finished_at: now().toISOString() })
        continue
      }
      if (action === 'skipped' || action === 'missed') {
        const missed = action === 'missed'
        out[missed ? 'refused' : 'skipped']++
        await save(row, { status: missed ? 'refused' : 'skipped', last_code: code, needs_alert: missed, finished_at: now().toISOString() })
        continue
      }
      const first = { from_cents: row.from_cents ?? live.priceCents, renews_at: row.renews_at ?? live.nextChargeAt }
      if (action === 'wait') {
        out.waiting++
        await save(row, { ...first, last_code: code })
        continue
      }

      // Noted before the send, so a price found later can be told from ours.
      if (!(await save(row, first))) {
        out.waiting++
        continue
      }
      const r = await setRenewalPrice(db, {
        locationId, subscriptionId: row.un1t_subscription_id, un1tUserId: row.un1t_user_id,
        priceCents: row.to_cents, clientAgreed: true, origin: RENEWAL_PRICE_KEY,
      }, { writerFactory: async () => writer })
      if (r.verdict === 'done') {
        out.done++
        await save(row, { status: 'done', last_code: null, needs_alert: false, attempts: row.attempts + 1, finished_at: now().toISOString() })
        continue
      }
      if (r.verdict === 'refused' && (r.retryable || r.code === C.AUTH)) return stopFor(r.code, r.retryable)
      out.refused++
      const refusal = r.code ?? 'refused'
      // Told once per reason, not at every retry.
      await save(row, r.verdict === 'refused'
        ? { attempts: row.attempts + 1, last_code: refusal, ...(row.last_code === refusal ? {} : { needs_alert: true }) }
        : unclear(row, 'unknown'))
    }
    return out
  }
}

/** A row for each joiner of a chosen membership who has none. The count, or null on a failed read. */
async function recordJoiners(db, locationId, rules, nowMs) {
  const since = Math.max(nowMs - LOOKBACK_MS, Math.min(...rules.map((r) => Date.parse(r.prices[0].since))))
  const from = new Date(since).toISOString()
  const [subs, known] = await Promise.all([
    db.from('un1t_subscriptions').select('un1t_id, un1t_user_id, product_id, remote_created_at')
      .eq('location_id', locationId).in('product_id', rules.map((r) => r.product_id))
      .gte('remote_created_at', from).order('remote_created_at', { ascending: false }).limit(JOINERS_MAX),
    db.from('un1t_renewal_prices').select('un1t_subscription_id')
      .eq('location_id', locationId).gte('joined_at', from).order('joined_at', { ascending: false }).limit(JOINERS_MAX),
  ])
  if (subs.error || known.error) return null
  if (subs.data.length === JOINERS_MAX) logWarn(LOG_MODULE, 'more joiners than one run reads', { locationId })
  const have = new Set(known.data.map((r) => r.un1t_subscription_id))
  const fresh = subs.data.flatMap((s) => {
    const rule = rules.find((r) => r.product_id === s.product_id)
    const price = have.has(s.un1t_id) ? null : priceForJoiner(rule, s.remote_created_at)
    return price === null ? [] : [{
      location_id: locationId, un1t_subscription_id: s.un1t_id, un1t_user_id: s.un1t_user_id,
      product_id: s.product_id, joined_at: s.remote_created_at, to_cents: price,
      status: 'pending', attempts: 0, needs_alert: false,
    }]
  })
  if (fresh.length === 0) return 0
  const { data, error } = await db.from('un1t_renewal_prices')
    .upsert(fresh, { onConflict: 'location_id,un1t_subscription_id', ignoreDuplicates: true }).select('un1t_subscription_id')
  return error ? null : data.length
}

/** One alert for everything new that needs a person, in staff hours. */
async function tellManagers(db, locationId, nowMs, alert) {
  const { data, error } = await db.from('un1t_renewal_prices').select('un1t_subscription_id')
    .eq('location_id', locationId).eq('needs_alert', true).limit(200)
  if (error) return logWarn(LOG_MODULE, 'alerts could not be read', { locationId, code: error.code ?? null })
  if (data.length === 0 || !inStaffPushHours(nowMs, await getLocationZone(db, locationId))) return
  const { organizationId } = await readUn1tWriteSettings(db, locationId)
  // A count only: names are on the card, behind its permissions.
  const text = data.length === 1
    ? "One member's renewal price has not been changed. Automations shows why."
    : `${data.length} members' renewal prices have not been changed. Automations shows why.`
  const sent = await alert({
    organizationId, locationId,
    subject: 'Renewal price not changed', htmlBody: `<p>${text}</p>`, pushBody: text,
  }, { db })
  if (sent?.channel === 'none') return
  const { error: clearError } = await db.from('un1t_renewal_prices').update({ needs_alert: false })
    .eq('location_id', locationId).in('un1t_subscription_id', data.map((r) => r.un1t_subscription_id))
  if (clearError) logWarn(LOG_MODULE, 'alert not marked as sent', { locationId, code: clearError.code ?? null })
}
