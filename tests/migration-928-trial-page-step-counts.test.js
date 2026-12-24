// TRIALPANEL.1 — mig 928: public.trial_page_step_counts, the one read behind
// the Ads page's "Trial page steps" panel. Replayed on PGlite with stand-in
// tables that hold only the columns the function reads. Every expectation is a
// hand-counted literal. Fictional ids and tags only: the repo is public.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/928_trial_page_step_counts.sql'), 'utf8')
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TABLE public.funnel_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL, session_id text NOT NULL,
    funnel text NOT NULL DEFAULT 'start', step text NOT NULL, utm_campaign text, utm_content text,
    created_at timestamptz NOT NULL DEFAULT now(), page_id uuid);
  CREATE TABLE public.trial_purchases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid NOT NULL, page_id uuid,
    paid_at timestamptz, attribution jsonb, created_at timestamptz NOT NULL DEFAULT now());
`
const LOC_A = 'a0000000-0000-4000-8000-00000000000a'
const LOC_B = 'b0000000-0000-4000-8000-00000000000b'
const PAGE = 'c0000000-0000-4000-8000-0000000000c1' // the trial page
const STUDIO_PAGE = 'c0000000-0000-4000-8000-0000000000c2' // a studio page that carries the same card
const FN = 'public.trial_page_step_counts(uuid, uuid, timestamptz, timestamptz, integer)'
const DAY = '2026-12-25'
const at = (hhmm, day = DAY) => `${day}T${hhmm}:00Z`
const WIDE = { since: at('00:00', '2026-12-01'), until: at('00:00', '2026-12-31') }

let db

/** One funnel_events row; the defaults are a `view` on the trial page at studio A, 10:00. */
const step = (session, name = 'view', o = {}) => db.query(
  `INSERT INTO public.funnel_events (location_id, page_id, session_id, funnel, step, utm_campaign, utm_content, created_at)
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
  [o.loc ?? LOC_A, o.page === undefined ? PAGE : o.page, session, o.funnel ?? 'trial', name, o.campaign ?? null, o.tag ?? null, o.at ?? at('10:00')],
)
/** One trial_purchases row; the defaults are a sale on the trial page at studio A, paid 10:30. */
const purchase = (o = {}) => db.query(
  `INSERT INTO public.trial_purchases (location_id, page_id, paid_at, attribution) VALUES ($1, $2, $3, $4)`,
  [o.loc ?? LOC_A, o.page === undefined ? PAGE : o.page, o.paidAt === undefined ? at('10:30') : o.paidAt, o.attribution === undefined ? null : JSON.stringify(o.attribution)],
)
const counts = async ({ loc = LOC_A, page = PAGE, since = WIDE.since, until = WIDE.until, limit } = {}) => {
  const { rows } = limit === undefined
    ? await db.query('SELECT public.trial_page_step_counts($1, $2, $3, $4) AS r', [loc, page, since, until])
    : await db.query('SELECT public.trial_page_step_counts($1, $2, $3, $4, $5) AS r', [loc, page, since, until, limit])
  return rows[0].r
}
const iso = (v) => (v == null ? null : new Date(v).toISOString())

// PGlite boots once for the file; a cold boot on a loaded runner can pass 5 s.
describe('migration 928 (TRIALPANEL.1) — trial_page_step_counts', { timeout: 30_000 }, () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(SCHEMA)
    await db.exec(MIG)
  })
  beforeEach(async () => { await db.exec('TRUNCATE public.funnel_events, public.trial_purchases') })
  afterAll(async () => { await db.close() })

  it('counts visits, never rows, for one studio on one page of one funnel', async () => {
    await step('s1'); await step('s1') // one visit that saved `view` twice
    await step('s2')
    await step('s3', 'view', { page: STUDIO_PAGE }) // the same card on the studio page
    await step('s4', 'view', { loc: LOC_B })
    await step('s5', 'view', { funnel: 'start' })
    await step('s6', 'view', { page: null }) // a row from before pages were recorded
    expect((await counts()).totals.view).toBe(2)
    expect((await counts({ loc: LOC_B })).totals.view).toBe(1)
    expect((await counts({ page: STUDIO_PAGE })).totals.view).toBe(1)
  })

  it('the class step is one visit whether the class was chosen, skipped or both', async () => {
    await step('s1'); await step('s1', 'class_chosen')
    await step('s2'); await step('s2', 'class_skipped')
    await step('s3'); await step('s3', 'class_chosen'); await step('s3', 'class_skipped')
    await step('s4')
    expect((await counts()).totals).toMatchObject({ view: 4, class_step: 3, class_chosen: 2, class_skipped: 2 })
  })

  it('counts the studio choice, the choice made and the payment step by visit', async () => {
    for (const s of ['picker_view', 'studio_chosen', 'view', 'class_chosen', 'checkout_view']) await step('s1', s)
    await step('s2', 'picker_view'); await step('s2', 'picker_view')
    await step('s3'); await step('s3', 'checkout_view'); await step('s3', 'checkout_view')
    expect((await counts()).totals).toMatchObject({ picker_view: 2, studio_chosen: 1, view: 2, class_step: 1, checkout_view: 2 })
  })

  it('leaves out the rows of the preview check of 22 Dec 2026', async () => {
    await step('t1', 'view', { campaign: 'trialsteps-preview-check', at: at('09:00') })
    await step('s1', 'view', { campaign: 'fictional-campaign' })
    await step('s2')
    const r = await counts()
    expect(r.totals.view).toBe(2)
    // The check's rows do not decide where counting starts either.
    expect(iso(r.first_step_at)).toBe('2026-12-25T10:00:00.000Z')
  })

  it('the period starts on its first instant and stops before its last', async () => {
    await step('s0', 'view', { at: at('10:00') })
    await step('s1', 'view', { at: at('11:00') })
    await step('s2', 'view', { at: at('12:00') })
    const r = await counts({ since: at('11:00'), until: at('12:00') })
    expect(r.totals.view).toBe(1)
    expect(iso(r.counted_since)).toBe('2026-12-25T11:00:00.000Z')
    expect(iso(r.first_step_at)).toBe('2026-12-25T10:00:00.000Z')
  })

  it('sales are paid trial_purchases rows of this page and studio, never the paid step', async () => {
    await step('s1'); await step('s1', 'paid'); await step('s2', 'paid') // the browser said paid: not a sale
    await purchase()
    await purchase({ page: STUDIO_PAGE })
    await purchase({ loc: LOC_B })
    await purchase({ paidAt: null }) // a checkout nobody paid
    await purchase({ page: null }) // a sale from before pages were recorded
    expect((await counts()).totals.sales).toBe(1)
  })

  it('a sale counts by the time it was paid, inside the same period as the visits', async () => {
    await step('s0', 'view', { at: at('09:00') })
    await purchase({ paidAt: at('09:59') })
    await purchase({ paidAt: at('10:00') })
    await purchase({ paidAt: at('10:59') })
    await purchase({ paidAt: at('11:00') })
    expect((await counts({ since: at('10:00'), until: at('11:00') })).totals.sales).toBe(2)
  })

  it('a sale from before the first recorded visit is not counted, and the answer says where counting starts', async () => {
    await purchase({ paidAt: at('12:00', '2026-12-20') }) // steps were not being recorded yet
    await step('s1', 'view', { at: at('18:40', '2026-12-24') })
    await purchase({ paidAt: at('11:00') })
    const whole = await counts()
    expect(whole.totals.sales).toBe(1)
    expect(iso(whole.first_step_at)).toBe('2026-12-24T18:40:00.000Z')
    expect(iso(whole.counted_since)).toBe('2026-12-24T18:40:00.000Z')
    // A period that starts later than the first visit starts where it was asked to.
    const later = await counts({ since: at('00:00') })
    expect(iso(later.counted_since)).toBe('2026-12-25T00:00:00.000Z')
    expect(later.totals).toMatchObject({ view: 0, sales: 1 })
  })

  it('with no visit recorded for the studio, every count is zero and no sale is counted', async () => {
    await purchase()
    await step('s1', 'view', { loc: LOC_B }) // another studio's visit starts nothing here
    expect(await counts()).toEqual({
      first_step_at: null,
      counted_since: null,
      totals: { picker_view: 0, studio_chosen: 0, view: 0, class_step: 0, class_chosen: 0, class_skipped: 0, checkout_view: 0, sales: 0 },
      tags: [],
      more_tags: 0,
    })
  })

  it('splits visits and sales by ad tag, with untagged and blank tags as one row', async () => {
    await step('s1', 'view', { tag: 'ad-one' }); await step('s1', 'class_chosen', { tag: 'ad-one' }); await step('s1', 'checkout_view', { tag: 'ad-one' })
    await step('s2', 'view', { tag: 'ad-one' })
    await step('s3', 'view', { tag: 'ad-two' }); await step('s3', 'class_skipped', { tag: 'ad-two' })
    await step('s4')
    await step('s5', 'view', { tag: '   ' })
    await step('s6', 'picker_view', { tag: 'choice-only' }) // never saw this studio's card: no row of its own
    await purchase({ attribution: { utm_content: 'ad-one', utm_source: 'meta' } })
    await purchase() // no attribution at all
    await purchase({ attribution: { utm_source: 'direct' } })
    await purchase({ attribution: { utm_content: 'sale-only' } }) // paid in the period, visited before it
    const r = await counts()
    expect(r.totals).toMatchObject({ view: 5, class_step: 2, checkout_view: 1, sales: 4, picker_view: 1 })
    expect(r.tags).toEqual([
      { tag: null, view: 2, class_step: 0, checkout_view: 0, sales: 2 },
      { tag: 'ad-one', view: 2, class_step: 1, checkout_view: 1, sales: 1 },
      { tag: 'ad-two', view: 1, class_step: 1, checkout_view: 0, sales: 0 },
      { tag: 'sale-only', view: 0, class_step: 0, checkout_view: 0, sales: 1 },
    ])
    expect(r.more_tags).toBe(0)
  })

  it('a visit whose rows carry two tags is one visit in the total', async () => {
    await step('s1', 'view', { tag: 'ad-one' })
    await step('s1', 'view', { tag: 'ad-two' })
    const r = await counts()
    expect(r.totals.view).toBe(1)
    expect(r.tags.map((t) => [t.tag, t.view])).toEqual([['ad-one', 1], ['ad-two', 1]])
  })

  it('keeps the busiest tags and says how many it left out', async () => {
    for (const s of ['a1', 'a2', 'a3']) await step(s, 'view', { tag: 'busy' })
    for (const s of ['b1', 'b2']) await step(s, 'view', { tag: 'middle' })
    await step('c1', 'view', { tag: 'quiet' })
    const r = await counts({ limit: 2 })
    expect(r.tags.map((t) => t.tag)).toEqual(['busy', 'middle'])
    expect(r.more_tags).toBe(1)
    expect(r.totals.view).toBe(6) // the total still holds every visit
  })

  it('a flood of invented tags is cut to 25 rows by default', async () => {
    for (let i = 1; i <= 27; i++) await step(`s${i}`, 'view', { tag: `tag-${String(i).padStart(2, '0')}` })
    const r = await counts()
    expect(r.tags).toHaveLength(25)
    expect(r.more_tags).toBe(2)
    expect(r.tags[0].tag).toBe('tag-01') // equal counts fall back to the tag's own order
  })

  it('cannot be called by a client session, and can by the service role', async () => {
    const { rows } = await db.query(`SELECT has_function_privilege('anon', $1, 'EXECUTE') AS anon, has_function_privilege('authenticated', $1, 'EXECUTE') AS authenticated, has_function_privilege('service_role', $1, 'EXECUTE') AS service`, [FN])
    expect(rows[0]).toEqual({ anon: false, authenticated: false, service: true })
  })

  it('runs with the caller\'s rights on an empty search path', async () => {
    const { rows } = await db.query(`SELECT prosecdef, proconfig, provolatile FROM pg_proc WHERE oid = $1::regprocedure`, [FN])
    expect(rows[0]).toEqual({ prosecdef: false, proconfig: ['search_path=""'], provolatile: 's' })
  })

  it('re-applies cleanly and stays closed', async () => {
    await expect(db.exec(MIG)).resolves.not.toThrow()
    const { rows } = await db.query(`SELECT has_function_privilege('anon', $1, 'EXECUTE') AS anon, has_function_privilege('authenticated', $1, 'EXECUTE') AS authenticated`, [FN])
    expect(rows[0]).toEqual({ anon: false, authenticated: false })
  })
})
