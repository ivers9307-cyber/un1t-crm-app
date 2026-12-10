// HATCHPIPE.2 — an hourly reclassify of a un1t.online studio's board, riding
// the un1t-online-sync cron (every 15 min) after a GOOD sync.
//
// The nightly pipeline-classify cron is too slow for a studio whose membership
// state arrives every 15 minutes, and the sync runs the freshest data in the
// estate, so the sync cron calls this once per ok location. It decides whether
// a pass is due; the pass itself is reclassifyAllContacts (source 'cron').
//
// PACKCONVERT.1 — one thing brings a pass forward inside the hour: a class
// pack bought since the last pass (classPackBoughtSinceLastPass below), so the
// buyer's card moves to Converted at the sync that learned of the purchase.
//
// Never throws: the caller is a cron loop whose outcome and heartbeat must not
// depend on this (a runner never kills other work).

import { getBoardModule } from '../../shared/pipelines/index.js'
import { reclassifyAllContacts } from './pipeline-reclassify.js'
import { paidTrialProductIdsFor } from './paid-trial-products.js'
import { isClassPackPurchase, isPaidPack } from './pack-purchase-rules.js'
import { logError, logWarn } from './log.js'

// Slightly under an hour so a 15-minute tick that lands a little early still
// runs: runs spaced 60 minutes apart by tick jitter never skip a slot.
export const RECLASSIFY_MIN_GAP_MS = 55 * 60 * 1000

// A pass still 'running' (finished_at null) that started inside this window is
// in flight: the next tick waits for it rather than stacking a second pass
// behind it. One older than this is stuck (a killed function never closes its
// audit row) and does not hold the board off.
export const RECLASSIFY_IN_FLIGHT_MS = 10 * 60 * 1000

const UN1T_INPUT = 'un1t_online'

// PACKCONVERT.1 — how long before the last pass STARTED a class pack may have
// been bought and still not have been in front of that pass. A pass reads the
// mirror its own invocation's sync filled, and that sync read un1t.online's
// transactions up to five minutes earlier (other studios' syncs and the two
// sweeps run in between), so a purchase made in that gap carries a time before
// the pass yet reached the mirror after it. Twenty minutes is one sync interval
// and its jitter. The price of the margin is a second early pass at the next
// tick for the same purchase; a pass is idempotent and takes about two seconds.
export const PACK_PURCHASE_LOOKBACK_MS = 20 * 60 * 1000

// One read, newest first. A studio does not take this many payments in the
// window (the hourly gap plus the look-back); if it ever does, the rows not
// read are "could not tell", never "no pack".
const PACK_CANDIDATE_CAP = 500
const PACK_TX_COLS = 'product_id, product_type, amount_cents, refunded, remote_created_at'
const PACK_PRODUCT_COLS = 'un1t_id, type, price_cents, credits_per_period'

/**
 * PACKCONVERT.1 (Richard, 9 Dec 2026: someone who buys a class pack moves to
 * Converted) — was a class pack bought at this studio that the last board pass
 * may not have seen?
 *
 * un1t.online has no webhook: the 15-minute sync is when the CRM learns of a
 * purchase, and the board re-sorts at most hourly, so without this a pack buyer
 * sat in Trial Done, under that column's follow-ups, for up to an hour after
 * paying. "A class pack" is the boards' own definition (isClassPackPurchase,
 * `unknownSizeCounts: false`): a paid trial is never a pack, a free trial or a
 * single class credit is not one, and a pack whose size cannot be read moves
 * nobody.
 *
 * Best-effort, and it only ever brings a pass FORWARD: when it cannot tell (a
 * failed read, the paid-trial products unreadable) it answers false, logged by
 * code or name only, and the hourly gate stands exactly as before. Never throws.
 *
 * @returns {Promise<boolean>} true only when a class pack certainly was bought
 */
async function classPackBoughtSinceLastPass(db, locationId, lastStartedAt) {
  const cannotTell = (why, extra = {}) => {
    logWarn('un1t-pipeline-cadence', 'could not tell whether a class pack was bought; the hourly gap stands', { locationId, why, ...extra })
    return false
  }
  try {
    const startedMs = Date.parse(lastStartedAt)
    if (!Number.isFinite(startedMs)) return false
    const { data: txs, error: txErr } = await db
      .from('un1t_transactions')
      .select(PACK_TX_COLS)
      .eq('location_id', locationId)
      .gte('remote_created_at', new Date(startedMs - PACK_PURCHASE_LOOKBACK_MS).toISOString())
      .order('remote_created_at', { ascending: false })
      .limit(PACK_CANDIDATE_CAP)
    if (txErr) return cannotTell('transactions_unreadable', { code: txErr.code ?? null })
    const rows = txs || []
    // The cheap cut first (a paid, unrefunded `pack` row), so a tick with no
    // such row, which is nearly every tick, reads nothing more.
    const candidates = rows.filter((t) => isPaidPack(t, null))
    if (candidates.length === 0) {
      return rows.length >= PACK_CANDIDATE_CAP ? cannotTell('candidate_cap') : false
    }
    const productIds = [...new Set(candidates.map((t) => t.product_id).filter((id) => id != null))]
    if (productIds.length === 0) return false
    const { data: products, error: productsErr } = await db
      .from('un1t_products')
      .select(PACK_PRODUCT_COLS)
      .eq('location_id', locationId)
      .in('un1t_id', productIds)
    if (productsErr) return cannotTell('products_unreadable', { code: productsErr.code ?? null })
    const productsById = new Map((products || []).map((p) => [p.un1t_id, p]))
    // Throws when the studio's paid-trial products cannot be read: caught below.
    const paidTrialIds = await paidTrialProductIdsFor(db, locationId)
    return candidates.some((t) => isClassPackPurchase(t, productsById, paidTrialIds, { unknownSizeCounts: false }))
  } catch (err) {
    // Name only, never the message (a token could ride in one).
    return cannotTell('threw', { errName: err?.name ?? null })
  }
}

/**
 * @param {object} db service-role client
 * @param {string} locationId
 * @param {{ now?: number }} [opts]
 * @returns {Promise<{ ran: false, reason: 'no_un1t_board'|'recent_run'|'error'|'timeout' } | { ran: true, result: object }>}
 *   ('timeout' is only ever produced by the sync cron's deadline race around this call.)
 */
export async function maybeReclassifyAfterSync(db, locationId, { now = Date.now() } = {}) {
  try {
    const { data: boards, error: boardsErr } = await db
      .from('pipelines')
      .select('module')
      .eq('location_id', locationId)
      .eq('enabled', true)
    if (boardsErr) throw boardsErr
    if (!(boards || []).some((b) => getBoardModule(b.module)?.inputSource === UN1T_INPUT)) {
      return { ran: false, reason: 'no_un1t_board' }
    }

    const { data: runs, error: runsErr } = await db
      .from('pipeline_classification_runs')
      .select('started_at, finished_at, status')
      .eq('location_id', locationId)
      .order('started_at', { ascending: false })
      .limit(1)
    if (runsErr) throw runsErr
    const last = runs?.[0]
    // A FAILED pass (un1t inputs unavailable) does not hold the next tick off:
    // reclassify itself says those are "retried next tick".
    if (last?.finished_at && last.status !== 'failed') {
      const finishedMs = Date.parse(last.finished_at)
      if (Number.isFinite(finishedMs) && now - finishedMs < RECLASSIFY_MIN_GAP_MS) {
        // PACKCONVERT.1 — inside the hour, only a class pack bought since that
        // pass brings the next one forward.
        if (!(await classPackBoughtSinceLastPass(db, locationId, last.started_at))) {
          return { ran: false, reason: 'recent_run' }
        }
      }
    }
    if (last && !last.finished_at && last.status === 'running') {
      const startedMs = Date.parse(last.started_at)
      if (Number.isFinite(startedMs) && now - startedMs < RECLASSIFY_IN_FLIGHT_MS) {
        return { ran: false, reason: 'recent_run' }
      }
    }

    const result = await reclassifyAllContacts(db, { locationId, source: 'cron' })
    return { ran: true, result }
  } catch (err) {
    // Name only, never the message (a token could ride in one).
    logError('un1t-pipeline-cadence', 'reclassify after sync failed', {
      locationId,
      reason: 'error',
      errName: err?.name ?? null,
    })
    return { ran: false, reason: 'error' }
  }
}

/**
 * HATCHCOLD.1 — re-sort a un1t.online studio's board NOW, for an operator
 * action that changed a classifier input (the Cold button). Stillorgan's
 * Cold re-places the one deal through ensureDealForContact, but that only
 * acts on a DERIVED primary board, and Hatch's primary is the manual
 * Waitlist; its derived Acquisition board reads un1t rows, which only the
 * whole-studio pass loads (~2 s). Without this a Cold lead sat on the board
 * until the next hourly pass.
 *
 * No recency gate: the person pressing the button is waiting on it, and a
 * pass is idempotent. Never throws; the dismissal is already saved.
 *
 * @param {object} db service-role client
 * @param {string} locationId
 * @param {{ userId?: string|null }} [opts]
 * @returns {Promise<{ ran: false, reason: 'no_un1t_board'|'error' } | { ran: true, result: object }>}
 */
export async function reclassifyUn1tBoardNow(db, locationId, { userId = null } = {}) {
  try {
    const { data: boards, error: boardsErr } = await db
      .from('pipelines')
      .select('module')
      .eq('location_id', locationId)
      .eq('enabled', true)
    if (boardsErr) throw boardsErr
    if (!(boards || []).some((b) => getBoardModule(b.module)?.inputSource === UN1T_INPUT)) {
      return { ran: false, reason: 'no_un1t_board' }
    }
    const result = await reclassifyAllContacts(db, { locationId, source: 'manual', userId })
    return { ran: true, result }
  } catch (err) {
    logError('un1t-pipeline-cadence', 'reclassify on operator action failed', {
      locationId,
      reason: 'error',
      errName: err?.name ?? null,
    })
    return { ran: false, reason: 'error' }
  }
}
