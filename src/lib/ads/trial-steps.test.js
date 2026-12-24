// TRIALPANEL.1 — the read behind the Ads page's "Trial page steps" panel:
// the period as calendar days in the ads day zone, the function's answer
// shaped into stages, and one studio on its own organisation's trial page.
// Fictional ids and ad names only: the repo is public.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))

const { logError } = await import('@/lib/log')
const { resetLocationZoneCache } = await import('@/lib/location-time')
const { trialStepsWindow, shapeTrialSteps, loadTrialSteps } = await import('./trial-steps.js')
const { TRIAL_STEP_RANGES, DEFAULT_TRIAL_STEP_RANGE, isTrialStepRange } = await import('./trial-step-ranges.js')

const ORG = 'f0000000-0000-4000-8000-0000000000f0'
const OTHER_ORG = 'f0000000-0000-4000-8000-0000000000f1'
const LOC = 'a0000000-0000-4000-8000-00000000000a'
const PAGE = 'c0000000-0000-4000-8000-0000000000c1'
const OTHER_ORG_PAGE = 'c0000000-0000-4000-8000-0000000000c2'
const STUDIO_PAGE = 'c0000000-0000-4000-8000-0000000000c3'
const at = (y, m, d, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min)

// What the database function answers (mig 928), as PostgREST hands it over.
const RAW = {
  first_step_at: '2026-12-24T18:39:57.033865+00:00',
  counted_since: '2026-12-24T18:39:57.033865+00:00',
  totals: { picker_view: 12, studio_chosen: 5, view: 40, class_step: 20, class_chosen: 15, class_skipped: 6, checkout_view: 10, sales: 4 },
  tags: [
    { tag: 'fictional-ad-one', view: 25, class_step: 14, checkout_view: 8, sales: 3 },
    { tag: null, view: 15, class_step: 6, checkout_view: 2, sales: 1 },
  ],
  more_tags: 2,
}
const WINDOW = { startIso: '2026-12-19T00:00:00.000Z', endIso: '2026-12-27T00:00:00.000Z' }

describe('the ranges on offer', () => {
  it('offers the Ads page\'s own 30 days by default, and knows its keys', () => {
    expect(TRIAL_STEP_RANGES.map((r) => r.key)).toEqual(['today', 'yesterday', '7d', '14d', '30d', '90d'])
    expect(DEFAULT_TRIAL_STEP_RANGE).toBe('30d')
    expect(isTrialStepRange('7d')).toBe(true)
    expect(isTrialStepRange('12m')).toBe(false)
    expect(isTrialStepRange(undefined)).toBe(false)
    expect(isTrialStepRange('constructor')).toBe(false)
  })
})

describe('trialStepsWindow', () => {
  it('is today and the days before it, as whole days of the zone', () => {
    expect(trialStepsWindow('7d', 'Europe/Dublin', at(2026, 12, 24, 19))).toEqual({
      range: '7d', zone: 'Europe/Dublin', since: '2026-12-17', until: '2026-12-24',
      startIso: '2026-12-17T00:00:00.000Z', endIso: '2026-12-25T00:00:00.000Z',
    })
  })

  it('today is the zone\'s own day, not the UTC day', () => {
    // 23:30 UTC on 10 July is already 00:30 on the 11th in Dublin.
    expect(trialStepsWindow('today', 'Europe/Dublin', at(2026, 7, 10, 23, 30))).toMatchObject({
      since: '2026-07-11', until: '2026-07-11', startIso: '2026-07-10T23:00:00.000Z', endIso: '2026-07-11T23:00:00.000Z',
    })
  })

  it('yesterday is one whole day', () => {
    expect(trialStepsWindow('yesterday', 'Europe/Dublin', at(2026, 12, 24, 19))).toMatchObject({
      since: '2026-12-23', until: '2026-12-23', startIso: '2026-12-23T00:00:00.000Z', endIso: '2026-12-24T00:00:00.000Z',
    })
  })

  it('follows the zone it is given', () => {
    // 03:00 UTC on 24 Dec is 22:00 on the 23rd in New York (UTC-5).
    expect(trialStepsWindow('30d', 'America/New_York', at(2026, 12, 24, 3))).toMatchObject({
      since: '2026-11-23', until: '2026-12-23', startIso: '2026-11-23T05:00:00.000Z', endIso: '2026-12-24T05:00:00.000Z',
    })
  })

  it('a range it does not know is the default one', () => {
    expect(trialStepsWindow('all-time', 'Europe/Dublin', at(2026, 12, 24, 19))).toMatchObject({ range: '30d', since: '2026-11-24', until: '2026-12-24' })
  })
})

describe('shapeTrialSteps', () => {
  it('orders the four stages with each one\'s share of the first and its drop from the one before', () => {
    const { stages } = shapeTrialSteps(RAW, WINDOW)
    expect(stages.map((s) => [s.key, s.visits, s.pctOfTop, s.dropFromPrev])).toEqual([
      ['view', 40, 100, 0],
      ['class', 20, 50, 50],
      ['checkout', 10, 25, 50],
      ['sales', 4, 10, 60],
    ])
    expect(stages[1]).toMatchObject({ chose: 15, skipped: 6 })
    for (const s of stages) expect(s.label).toEqual(expect.any(String))
  })

  it('keeps the studio choice apart from the stages', () => {
    expect(shapeTrialSteps(RAW, WINDOW)).toMatchObject({ pickerVisits: 12, choseStudio: 5 })
  })

  it('hands over the ad rows, the untagged row included, and how many were left out', () => {
    const shaped = shapeTrialSteps(RAW, WINDOW)
    expect(shaped.ads).toEqual([
      { tag: 'fictional-ad-one', view: 25, classStep: 14, checkout: 8, sales: 3 },
      { tag: null, view: 15, classStep: 6, checkout: 2, sales: 1 },
    ])
    expect(shaped.moreAds).toBe(2)
  })

  it('says where counting started only when that is later than the period\'s first instant', () => {
    expect(shapeTrialSteps(RAW, WINDOW)).toMatchObject({ recorded: true, countedFrom: '2026-12-24T18:39:57.033Z' })
    const whole = { ...RAW, counted_since: '2026-12-19T00:00:00+00:00' }
    expect(shapeTrialSteps(whole, WINDOW)).toMatchObject({ recorded: true, countedFrom: null })
  })

  it('nothing recorded yet is zeros and says so', () => {
    const empty = { first_step_at: null, counted_since: null, totals: { picker_view: 0, studio_chosen: 0, view: 0, class_step: 0, class_chosen: 0, class_skipped: 0, checkout_view: 0, sales: 0 }, tags: [], more_tags: 0 }
    const shaped = shapeTrialSteps(empty, WINDOW)
    expect(shaped).toMatchObject({ recorded: false, countedFrom: null, pickerVisits: 0, choseStudio: 0, ads: [], moreAds: 0 })
    expect(shaped.stages.map((s) => [s.visits, s.pctOfTop, s.dropFromPrev])).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]])
  })

  it('more sales than visits that reached payment is no drop, never a negative one', () => {
    // A sale can settle for a visit that began before the period, or in a tab that was never counted.
    const moreSales = { ...RAW, totals: { ...RAW.totals, checkout_view: 2, sales: 3 } }
    const { stages } = shapeTrialSteps(moreSales, WINDOW)
    expect([stages[3].visits, stages[3].pctOfTop, stages[3].dropFromPrev]).toEqual([3, 8, 0])
  })

  it('a sale with no visit in the period is a number, never a divide by zero', () => {
    const lateSale = { ...RAW, totals: { ...RAW.totals, view: 0, class_step: 0, class_chosen: 0, class_skipped: 0, checkout_view: 0, sales: 1 } }
    expect(shapeTrialSteps(lateSale, WINDOW).stages.map((s) => [s.visits, s.pctOfTop, s.dropFromPrev])).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0], [1, 0, 0]])
  })
})

describe('loadTrialSteps', () => {
  let db
  let rpcArgs
  const tables = () => ({
    locations: [{ id: LOC, organization_id: ORG, timezone: 'Europe/Dublin' }],
    ad_accounts: [],
    landing_pages: [
      { id: OTHER_ORG_PAGE, organization_id: OTHER_ORG, slug: 'trial' },
      { id: STUDIO_PAGE, organization_id: ORG, slug: 'fictional-studio' },
      { id: PAGE, organization_id: ORG, slug: 'trial' },
    ],
  })
  const NOW = at(2026, 12, 26, 12)

  beforeEach(() => {
    vi.clearAllMocks()
    resetLocationZoneCache()
    rpcArgs = []
    db = createFakeDb({ tables: tables(), rpc: { trial_page_step_counts: (args) => { rpcArgs.push(args); return RAW } } })
  })

  it('counts one studio on its own organisation\'s trial page, over the period\'s instants', async () => {
    const out = await loadTrialSteps(db, LOC, { range: '7d', nowMs: NOW })
    expect(rpcArgs).toEqual([{ p_location: LOC, p_page: PAGE, p_since: '2026-12-19T00:00:00.000Z', p_until: '2026-12-27T00:00:00.000Z' }])
    expect(out).toMatchObject({
      available: true, failed: false, range: '7d', pagePath: '/trial',
      window: { since: '2026-12-19', until: '2026-12-26', zone: 'Europe/Dublin' },
      recorded: true, countedFrom: '2026-12-24T18:39:57.033Z', pickerVisits: 12, choseStudio: 5, moreAds: 2,
    })
    expect(out.stages.map((s) => [s.key, s.visits])).toEqual([['view', 40], ['class', 20], ['checkout', 10], ['sales', 4]])
    expect(out.ads).toHaveLength(2)
  })

  it('the default period is the Ads page\'s 30 days', async () => {
    const out = await loadTrialSteps(db, LOC, { nowMs: NOW })
    expect(out).toMatchObject({ range: '30d', window: { since: '2026-11-26', until: '2026-12-26' } })
    expect(rpcArgs[0]).toMatchObject({ p_since: '2026-11-26T00:00:00.000Z', p_until: '2026-12-27T00:00:00.000Z' })
  })

  it('days are the ad account\'s days when the account has a zone of its own', async () => {
    db = createFakeDb({
      tables: { ...tables(), ad_accounts: [{ location_id: LOC, provider: 'meta', is_active: true, account_timezone: 'America/New_York' }] },
      rpc: { trial_page_step_counts: (args) => { rpcArgs.push(args); return RAW } },
    })
    const out = await loadTrialSteps(db, LOC, { range: 'today', nowMs: at(2026, 12, 24, 3) })
    expect(out.window).toEqual({ since: '2026-12-23', until: '2026-12-23', zone: 'America/New_York' })
    expect(rpcArgs[0]).toMatchObject({ p_since: '2026-12-23T05:00:00.000Z', p_until: '2026-12-24T05:00:00.000Z' })
  })

  it('an organisation with no trial page has no panel, and nothing is counted', async () => {
    db = createFakeDb({
      tables: { ...tables(), landing_pages: [{ id: OTHER_ORG_PAGE, organization_id: OTHER_ORG, slug: 'trial' }] },
      rpc: { trial_page_step_counts: (args) => { rpcArgs.push(args); return RAW } },
    })
    expect(await loadTrialSteps(db, LOC, { nowMs: NOW })).toEqual({ available: false })
    expect(rpcArgs).toEqual([])
  })

  it('a studio that does not exist has no panel', async () => {
    expect(await loadTrialSteps(db, 'e0000000-0000-4000-8000-0000000000e9', { nowMs: NOW })).toEqual({ available: false })
    expect(rpcArgs).toEqual([])
  })

  it('a count that could not be read is "failed", never zeros', async () => {
    db = createFakeDb({ tables: tables(), errors: { rpc: { trial_page_step_counts: { message: 'boom' } } } })
    const out = await loadTrialSteps(db, LOC, { range: '7d', nowMs: NOW })
    expect(out).toEqual({ available: true, failed: true, range: '7d', pagePath: '/trial', window: { since: '2026-12-19', until: '2026-12-26', zone: 'Europe/Dublin' } })
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('an answer that is not the function\'s shape is "failed" too', async () => {
    db = createFakeDb({ tables: tables(), rpc: { trial_page_step_counts: () => null } })
    expect(await loadTrialSteps(db, LOC, { nowMs: NOW })).toMatchObject({ available: true, failed: true })
  })

  it('a page that could not be read is "failed", not "no panel"', async () => {
    db = createFakeDb({ tables: tables(), rpc: { trial_page_step_counts: () => RAW }, errors: { landing_pages: { select: { message: 'boom' } } } })
    expect(await loadTrialSteps(db, LOC, { nowMs: NOW })).toMatchObject({ available: true, failed: true, range: '30d' })
  })

  it('a function that throws never breaks the page', async () => {
    db = createFakeDb({ tables: tables(), rpc: { trial_page_step_counts: () => { throw new Error('network') } } })
    expect(await loadTrialSteps(db, LOC, { nowMs: NOW })).toMatchObject({ available: true, failed: true })
  })

  it('answers counts only: no name, address, number or id of a person', async () => {
    const out = await loadTrialSteps(db, LOC, { range: '7d', nowMs: NOW })
    expect(JSON.stringify(out)).not.toMatch(/email|phone|contact_id|first_name|last_name|session_id/i)
    // Nothing but the function and the three lookups is read.
    expect([...new Set(db.calls.map((c) => c.rpc || c.table))].sort()).toEqual(['ad_accounts', 'landing_pages', 'locations', 'trial_page_step_counts'])
  })
})
