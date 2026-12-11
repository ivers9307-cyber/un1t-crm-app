// HATCHPIPE.2 — maybeReclassifyAfterSync: when a good un1t.online sync is
// followed by a board pass. Facts pinned:
//   1. no enabled un1t.online board → no_un1t_board, and the audit table is never read;
//   2. a pass finished inside the 55-minute gap → recent_run (54 min), outside it → runs (56 min);
//   3. the pass is source 'cron' for that location;
//   4. a failed pass does not hold the next tick off;
//   4b. a pass still RUNNING (no finished_at) that started under 10 minutes ago
//       → recent_run, so passes never stack behind one in flight; one started 10+
//       minutes ago is stuck and does not block;
//   5. anything throwing (reads or the reclassify) → { ran:false, reason:'error' }, logged, never thrown.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./pipeline-reclassify.js', () => ({ reclassifyAllContacts: vi.fn() }))
vi.mock('./log.js', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
// PACKCONVERT.1 — the studio's paid-trial products (its own module's tests cover the read).
vi.mock('./paid-trial-products.js', () => ({ paidTrialProductIdsFor: vi.fn() }))

import {
  maybeReclassifyAfterSync, reclassifyUn1tBoardNow, RECLASSIFY_MIN_GAP_MS, RECLASSIFY_IN_FLIGHT_MS, PACK_PURCHASE_LOOKBACK_MS,
} from './un1t-pipeline-cadence.js'
import { reclassifyAllContacts } from './pipeline-reclassify.js'
import { paidTrialProductIdsFor } from './paid-trial-products.js'
import { logError, logWarn } from './log.js'

const LOC = 'loc-hatch'
const NOW = Date.parse('2026-10-18T12:00:00Z')
const minAgo = (m) => new Date(NOW - m * 60_000).toISOString()

// Records each table read; a thenable chain resolves to the table's canned answer.
// PACKCONVERT.1 — `transactions` / `products` answer the un1t.online mirror
// tables (a `...Error` fails that read).
function fakeDb({
  pipelines = [], runs = [], pipelinesError = null, runsError = null,
  transactions = [], products = [], transactionsError = null, productsError = null,
} = {}) {
  const reads = []
  const db = {
    from(table) {
      const answers = {
        pipelines: { data: pipelinesError ? null : pipelines, error: pipelinesError },
        un1t_transactions: { data: transactionsError ? null : transactions, error: transactionsError },
        un1t_products: { data: productsError ? null : products, error: productsError },
      }
      const answer = answers[table] ?? { data: runsError ? null : runs, error: runsError }
      const chain = { table, calls: [] }
      reads.push(chain)
      const proxy = new Proxy({}, {
        get(_t, prop) {
          if (prop === 'then') return (res, rej) => Promise.resolve(answer).then(res, rej)
          return (...args) => { chain.calls.push([prop, args]); return proxy }
        },
      })
      return proxy
    },
  }
  return { db, reads }
}

const UN1T_BOARD = [{ id: 'p1', module: 'acquisition_un1t' }]

beforeEach(() => {
  vi.clearAllMocks()
  reclassifyAllContacts.mockResolvedValue({ ok: true, run_id: 'r1' })
  paidTrialProductIdsFor.mockResolvedValue(new Set(['prod-paid-trial']))
})

describe('maybeReclassifyAfterSync', () => {
  it('exposes a 55-minute gap', () => {
    expect(RECLASSIFY_MIN_GAP_MS).toBe(55 * 60 * 1000)
  })

  it('no un1t board → no_un1t_board, no audit read', async () => {
    const { db, reads } = fakeDb({ pipelines: [{ id: 'p0', module: 'acquisition' }, { id: 'p9', module: 'unregistered_module' }] })
    expect(await maybeReclassifyAfterSync(db, LOC, { now: NOW })).toEqual({ ran: false, reason: 'no_un1t_board' })
    expect(reads.map((r) => r.table)).toEqual(['pipelines'])
    expect(reclassifyAllContacts).not.toHaveBeenCalled()
  })

  it('looks only at the location\'s ENABLED boards', async () => {
    const { db, reads } = fakeDb({ pipelines: [] })
    await maybeReclassifyAfterSync(db, LOC, { now: NOW })
    expect(reads[0].calls).toEqual(expect.arrayContaining([['eq', ['location_id', LOC]], ['eq', ['enabled', true]]]))
  })

  it('a run finished 54 min ago → recent_run', async () => {
    const { db, reads } = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(55), finished_at: minAgo(54), status: 'success' }] })
    expect(await maybeReclassifyAfterSync(db, LOC, { now: NOW })).toEqual({ ran: false, reason: 'recent_run' })
    expect(reclassifyAllContacts).not.toHaveBeenCalled()
    // The newest run for THIS location, by started_at.
    expect(reads[1].table).toBe('pipeline_classification_runs')
    expect(reads[1].calls).toEqual(expect.arrayContaining([
      ['eq', ['location_id', LOC]], ['order', ['started_at', { ascending: false }]], ['limit', [1]],
    ]))
  })

  it('a run finished 56 min ago → runs with source cron', async () => {
    const { db } = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(57), finished_at: minAgo(56), status: 'success' }] })
    const out = await maybeReclassifyAfterSync(db, LOC, { now: NOW })
    expect(out).toEqual({ ran: true, result: { ok: true, run_id: 'r1' } })
    expect(reclassifyAllContacts).toHaveBeenCalledTimes(1)
    expect(reclassifyAllContacts).toHaveBeenCalledWith(db, { locationId: LOC, source: 'cron' })
  })

  it('no run yet → runs', async () => {
    const { db } = fakeDb({ pipelines: UN1T_BOARD, runs: [] })
    expect((await maybeReclassifyAfterSync(db, LOC, { now: NOW })).ran).toBe(true)
  })

  it('a FAILED run 10 min ago does not hold the next tick off', async () => {
    const { db } = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(11), finished_at: minAgo(10), status: 'failed' }] })
    expect((await maybeReclassifyAfterSync(db, LOC, { now: NOW })).ran).toBe(true)
  })

  it('exposes a 10-minute in-flight window', () => {
    expect(RECLASSIFY_IN_FLIGHT_MS).toBe(10 * 60 * 1000)
  })

  it('a pass still running, started 9 min ago → recent_run (never stack behind one in flight)', async () => {
    const { db } = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(9), finished_at: null, status: 'running' }] })
    expect(await maybeReclassifyAfterSync(db, LOC, { now: NOW })).toEqual({ ran: false, reason: 'recent_run' })
    expect(reclassifyAllContacts).not.toHaveBeenCalled()
  })

  it('a pass still running, started 11 min ago, is stuck → runs', async () => {
    const { db } = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(11), finished_at: null, status: 'running' }] })
    expect((await maybeReclassifyAfterSync(db, LOC, { now: NOW })).ran).toBe(true)
    expect(reclassifyAllContacts).toHaveBeenCalledTimes(1)
  })

  it('a running row with an unreadable started_at does not block', async () => {
    const { db } = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: null, finished_at: null, status: 'running' }] })
    expect((await maybeReclassifyAfterSync(db, LOC, { now: NOW })).ran).toBe(true)
  })

  it('a FAILED row with no finished_at, started 2 min ago, still never counts', async () => {
    const { db } = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(2), finished_at: null, status: 'failed' }] })
    expect((await maybeReclassifyAfterSync(db, LOC, { now: NOW })).ran).toBe(true)
  })

  it('reclassify returning { ok:false } is still ran:true with that result (the audit row carries the cause)', async () => {
    reclassifyAllContacts.mockResolvedValue({ ok: false, error: 'un1t inputs unavailable: read_failed' })
    const { db } = fakeDb({ pipelines: UN1T_BOARD })
    expect(await maybeReclassifyAfterSync(db, LOC, { now: NOW })).toEqual({
      ran: true, result: { ok: false, error: 'un1t inputs unavailable: read_failed' },
    })
  })

  it('reclassify throwing → { ran:false, reason:"error" }, logged by name only', async () => {
    reclassifyAllContacts.mockRejectedValue(new Error('secret-token-abc'))
    const { db } = fakeDb({ pipelines: UN1T_BOARD })
    expect(await maybeReclassifyAfterSync(db, LOC, { now: NOW })).toEqual({ ran: false, reason: 'error' })
    expect(logError).toHaveBeenCalledWith('un1t-pipeline-cadence', 'reclassify after sync failed', {
      locationId: LOC, reason: 'error', errName: 'Error',
    })
    expect(JSON.stringify(logError.mock.calls)).not.toContain('secret-token')
  })

  it('an unreadable pipelines or audit table → error, never throws, never runs', async () => {
    const a = fakeDb({ pipelinesError: { message: 'boom' } })
    expect(await maybeReclassifyAfterSync(a.db, LOC, { now: NOW })).toEqual({ ran: false, reason: 'error' })
    const b = fakeDb({ pipelines: UN1T_BOARD, runsError: { message: 'boom' } })
    expect(await maybeReclassifyAfterSync(b.db, LOC, { now: NOW })).toEqual({ ran: false, reason: 'error' })
    expect(reclassifyAllContacts).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledTimes(2)
  })
})

// PACKCONVERT.1 (Richard, 9 Dec 2026) — someone who buys a class pack moves to
// Converted. un1t.online has no webhook: the 15-minute sync is when the CRM
// learns of a purchase, and the board re-sorts at most hourly. So a class pack
// bought since the last pass re-sorts the board at THIS tick, instead of
// leaving the buyer in Trial Done (under that column's follow-ups) for up to
// an hour. Best-effort: when it cannot tell, the hourly gate stands as before.
describe('maybeReclassifyAfterSync — a class pack bought since the last pass (PACKCONVERT.1)', () => {
  // The last pass started 11 and finished 10 minutes ago: inside the hourly gap.
  const gated = [{ started_at: minAgo(11), finished_at: minAgo(10), status: 'success' }]
  const PRODUCTS = [
    { un1t_id: 'prod-pack20', type: 'one_time', price_cents: 20000, credits_per_period: 20 },
    { un1t_id: 'prod-single', type: 'one_time', price_cents: 2600, credits_per_period: 1 },
    { un1t_id: 'prod-free-trial', type: 'one_time', price_cents: 0, credits_per_period: 3 },
    { un1t_id: 'prod-paid-trial', type: 'one_time', price_cents: 3900, credits_per_period: 10 },
  ]
  const tx = (over = {}) => ({
    id: 't1', product_id: 'prod-pack20', product_type: 'pack', type: 'one_time', amount_cents: 20000, refunded: false,
    remote_created_at: minAgo(5), ...over,
  })
  const run = (transactions, over = {}) => {
    const fake = fakeDb({ pipelines: UN1T_BOARD, runs: gated, transactions, products: PRODUCTS, ...over })
    return maybeReclassifyAfterSync(fake.db, LOC, { now: NOW }).then((out) => ({ out, ...fake }))
  }
  const tables = (reads) => reads.map((r) => r.table)

  it('exposes a 20-minute look-back (one sync interval and its jitter)', () => {
    expect(PACK_PURCHASE_LOOKBACK_MS).toBe(20 * 60 * 1000)
  })

  it('a class pack bought since the last pass: the board is re-sorted now, as a cron pass', async () => {
    const { out, db } = await run([tx()])
    expect(out).toEqual({ ran: true, result: { ok: true, run_id: 'r1' } })
    expect(reclassifyAllContacts).toHaveBeenCalledTimes(1)
    expect(reclassifyAllContacts).toHaveBeenCalledWith(db, { locationId: LOC, source: 'cron' })
  })

  it('nothing bought: the hourly gap stands, and nothing past the transactions is read', async () => {
    const { out, reads } = await run([])
    expect(out).toEqual({ ran: false, reason: 'recent_run' })
    expect(tables(reads)).toEqual(['pipelines', 'pipeline_classification_runs', 'un1t_transactions'])
    expect(paidTrialProductIdsFor).not.toHaveBeenCalled()
    expect(reclassifyAllContacts).not.toHaveBeenCalled()
  })

  it('reads only this studio\'s transactions dated since 20 minutes before the last pass started', async () => {
    const { reads } = await run([])
    const read = reads.find((r) => r.table === 'un1t_transactions')
    expect(read.calls).toEqual(expect.arrayContaining([
      ['eq', ['location_id', LOC]],
      ['gte', ['remote_created_at', minAgo(31)]],
    ]))
  })

  it('a pack bought before the last pass started, but inside the look-back, still counts (the sync may have mirrored it after)', async () => {
    expect((await run([tx({ remote_created_at: minAgo(25) })])).out.ran).toBe(true)
  })

  it('a paid trial is never a pack: the gap stands', async () => {
    const { out } = await run([tx({ product_id: 'prod-paid-trial', amount_cents: 3900 })])
    expect(out).toEqual({ ran: false, reason: 'recent_run' })
    expect(paidTrialProductIdsFor).toHaveBeenCalledWith(expect.anything(), LOC)
  })

  it('a free trial, a single class credit, a refunded pack, a membership payment or a pack whose size cannot be read moves the pass for nobody', async () => {
    const notAPack = [
      tx({ product_id: 'prod-free-trial', amount_cents: 0 }),
      tx({ product_id: 'prod-single', amount_cents: 2600 }),
      tx({ refunded: true }),
      tx({ product_type: 'subscription', type: 'sub_initial', product_id: 'prod-membership', amount_cents: 15900 }),
      tx({ product_id: 'prod-deleted-upstream' }),
    ]
    for (const t of notAPack) {
      expect((await run([t])).out).toEqual({ ran: false, reason: 'recent_run' })
    }
    expect((await run(notAPack)).out).toEqual({ ran: false, reason: 'recent_run' })
    expect(reclassifyAllContacts).not.toHaveBeenCalled()
  })

  it('could not tell (a failed read, or the paid-trial products unreadable): the gap stands, logged by name only, never an error', async () => {
    expect((await run([tx()], { transactionsError: { message: 'secret-token-abc' } })).out).toEqual({ ran: false, reason: 'recent_run' })
    expect((await run([tx()], { productsError: { message: 'secret-token-abc' } })).out).toEqual({ ran: false, reason: 'recent_run' })
    paidTrialProductIdsFor.mockRejectedValueOnce(new Error('secret-token-abc'))
    expect((await run([tx()])).out).toEqual({ ran: false, reason: 'recent_run' })
    expect(reclassifyAllContacts).not.toHaveBeenCalled()
    expect(logError).not.toHaveBeenCalled()
    expect(logWarn).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(logWarn.mock.calls)).not.toContain('secret-token')
  })

  it('more transactions than one read holds: a pack among those read still counts; none among them cannot be told, so the gap stands', async () => {
    const renewals = Array.from({ length: 500 }, (_, i) => tx({ id: `r${i}`, product_type: 'subscription', type: 'sub_renewal', product_id: 'prod-membership' }))
    expect((await run(renewals)).out).toEqual({ ran: false, reason: 'recent_run' })
    expect(logWarn).toHaveBeenCalledTimes(1)
    expect((await run([...renewals.slice(1), tx()])).out.ran).toBe(true)
  })

  it('a pack whose product is not named has no size to read: the gap stands, and no product is read', async () => {
    const { out, reads } = await run([tx({ product_id: null })])
    expect(out).toEqual({ ran: false, reason: 'recent_run' })
    expect(tables(reads)).not.toContain('un1t_products')
  })

  it('a finished pass whose start cannot be read: the gap stands, no transactions read, never an error', async () => {
    const fake = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: null, finished_at: minAgo(10), status: 'success' }], transactions: [tx()], products: PRODUCTS })
    expect(await maybeReclassifyAfterSync(fake.db, LOC, { now: NOW })).toEqual({ ran: false, reason: 'recent_run' })
    expect(tables(fake.reads)).not.toContain('un1t_transactions')
    expect(logError).not.toHaveBeenCalled()
  })

  it('a pass in flight is never stacked behind, whatever was bought: no transactions read', async () => {
    const fake = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(2), finished_at: null, status: 'running' }], transactions: [tx()], products: PRODUCTS })
    expect(await maybeReclassifyAfterSync(fake.db, LOC, { now: NOW })).toEqual({ ran: false, reason: 'recent_run' })
    expect(tables(fake.reads)).not.toContain('un1t_transactions')
  })

  it('outside the gap the pass runs as before, with no transactions read', async () => {
    const fake = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(57), finished_at: minAgo(56), status: 'success' }], transactions: [tx()], products: PRODUCTS })
    expect((await maybeReclassifyAfterSync(fake.db, LOC, { now: NOW })).ran).toBe(true)
    expect(tables(fake.reads)).not.toContain('un1t_transactions')
  })
})

// HATCHCOLD.1 — the Cold button's on-the-spot pass.
describe('reclassifyUn1tBoardNow', () => {
  it('no un1t board → no_un1t_board, no pass', async () => {
    const { db } = fakeDb({ pipelines: [{ id: 'p0', module: 'acquisition' }] })
    expect(await reclassifyUn1tBoardNow(db, LOC)).toEqual({ ran: false, reason: 'no_un1t_board' })
    expect(reclassifyAllContacts).not.toHaveBeenCalled()
  })

  it('a un1t board → runs a manual pass for that studio, ignoring a recent run', async () => {
    const { db, reads } = fakeDb({ pipelines: UN1T_BOARD, runs: [{ started_at: minAgo(2), finished_at: minAgo(1), status: 'success' }] })
    expect(await reclassifyUn1tBoardNow(db, LOC, { userId: 'u1' })).toEqual({ ran: true, result: { ok: true, run_id: 'r1' } })
    expect(reclassifyAllContacts).toHaveBeenCalledWith(db, { locationId: LOC, source: 'manual', userId: 'u1' })
    expect(reads.map((r) => r.table)).toEqual(['pipelines'])
  })

  it('a throw → error, logged, never thrown', async () => {
    reclassifyAllContacts.mockRejectedValue(new Error('boom'))
    const { db } = fakeDb({ pipelines: UN1T_BOARD })
    expect(await reclassifyUn1tBoardNow(db, LOC)).toEqual({ ran: false, reason: 'error' })
    expect(logError).toHaveBeenCalled()
  })
})
