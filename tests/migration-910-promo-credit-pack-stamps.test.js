// PROMOSTAMP.1 — migration 910: clear the Class Pack stamps a free offer's own
// credits made (Richard, 11 Dec 2026: "Clear false stamps").
//
// Static checks on the file, plus PGlite with the real shape of the five
// tables the migration reads. Every id and date here is made up.

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { sqlCode } from './helpers/sql-code.js'

const MIG = path.resolve(import.meta.dirname, '../supabase/migrations/910_promo_credit_pack_stamps_cleared.sql')
const mig = () => readFileSync(MIG, 'utf8')

const GLO = 'a1000000-0000-0000-0000-000000000001' // a studio on Glofox
const GL2 = 'a1000000-0000-0000-0000-000000000002' // its sister studio, on Glofox too
const UN1 = 'a1000000-0000-0000-0000-000000000003' // a studio on un1t.online

const SEC = 1000
const DAY = 24 * 60 * 60 * SEC
const CLAIMED = '2026-11-20T10:00:00.000Z'
const plus = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString()
const AT_CLAIM = plus(CLAIMED, 12 * SEC)

let db
let seq = 0
const runSql = (text) => db['exec'](text)
const q = async (text, params) => (await db.query(text, params)).rows

// The columns the migration reads, with the live constraints on them (migs
// 503, 787, 816, 847): expires_in_days is never null, a claim names its promo
// by studio and key, and a claim's contact may be gone.
const SCHEMA = `
  CREATE TABLE public.locations (id uuid PRIMARY KEY);
  INSERT INTO public.locations VALUES ('${GLO}'), ('${GL2}'), ('${UN1}');

  CREATE TABLE public.contacts (
    id uuid PRIMARY KEY, location_id uuid REFERENCES public.locations(id),
    pack_customer_at timestamptz, pipeline_dismissed_at timestamptz,
    trial_credits_remaining integer, updated_at timestamptz NOT NULL DEFAULT '2026-11-01T00:00:00Z'
  );
  CREATE TABLE public.corp_promos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    location_id uuid NOT NULL REFERENCES public.locations(id),
    key text NOT NULL,
    platform text NOT NULL CHECK (platform IN ('un1t_online', 'glofox')),
    credits integer NOT NULL CHECK (credits BETWEEN 1 AND 50),
    expires_in_days integer NOT NULL CHECK (expires_in_days BETWEEN 1 AND 365),
    kind text NOT NULL DEFAULT 'promo' CHECK (kind IN ('promo', 'open_week')),
    CONSTRAINT corp_promos_location_key_unique UNIQUE (location_id, key)
  );
  CREATE TABLE public.corp_promo_claims (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    location_id uuid NOT NULL REFERENCES public.locations(id),
    contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
    promo_key text NOT NULL,
    status text NOT NULL DEFAULT 'processing'
      CHECK (status IN ('processing', 'granted', 'ineligible', 'help_requested', 'handled', 'failed')),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE public.sale_offers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    location_id uuid NOT NULL REFERENCES public.locations(id),
    category text NOT NULL CHECK (category IN ('membership', 'class_pack'))
  );
  CREATE TABLE public.offer_purchases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    offer_id uuid NOT NULL REFERENCES public.sale_offers(id),
    location_id uuid NOT NULL REFERENCES public.locations(id),
    contact_id uuid REFERENCES public.contacts(id),
    state text NOT NULL DEFAULT 'created' CHECK (state IN ('created', 'paid', 'failed', 'cancelled')),
    paid_at timestamptz
  );

  INSERT INTO public.corp_promos (location_id, key, platform, credits, expires_in_days, kind) VALUES
    ('${GLO}', 'open-week',   'glofox',      5, 14, 'open_week'),
    ('${GLO}', 'second-week', 'glofox',      5, 14, 'open_week'),
    ('${GLO}', 'four-free',   'glofox',      4, 14, 'promo'),
    ('${GLO}', 'three-free',  'glofox',      3, 14, 'promo'),
    ('${GL2}', 'sister-week', 'glofox',      5, 14, 'open_week'),
    ('${UN1}', 'open-week',   'un1t_online', 5, 14, 'open_week');
  INSERT INTO public.sale_offers (id, location_id, category) VALUES
    ('50000000-0000-0000-0000-000000000001', '${GLO}', 'class_pack'),
    ('50000000-0000-0000-0000-000000000002', '${GLO}', 'membership');
`
const PACK_OFFER = '50000000-0000-0000-0000-000000000001'
const MEMBERSHIP_OFFER = '50000000-0000-0000-0000-000000000002'

async function fresh() {
  db = new PGlite()
  seq = 0
  await runSql(SCHEMA)
}
async function close() {
  await db?.close()
  db = null
}

/**
 * One contact, with the stamp given, any promo claims and any offers-page
 * purchases. A claim defaults to a granted claim of the 5-credit Glofox open
 * week, made at CLAIMED. Returns the contact's id.
 */
async function person({ stamp = AT_CLAIM, home = GLO, claims = [], purchases = [] } = {}) {
  const id = `c0000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`
  await q(`INSERT INTO public.contacts (id, location_id, pack_customer_at) VALUES ($1, $2, $3)`, [id, home, stamp])
  for (const c of claims) {
    await q(
      `INSERT INTO public.corp_promo_claims (location_id, contact_id, promo_key, status, created_at) VALUES ($1, $2, $3, $4, $5)`,
      [c.studio ?? GLO, id, c.promo ?? 'open-week', c.status ?? 'granted', c.created ?? CLAIMED],
    )
  }
  for (const p of purchases) {
    await q(
      `INSERT INTO public.offer_purchases (offer_id, location_id, contact_id, state, paid_at) VALUES ($1, $2, $3, $4, $5)`,
      [p.offer ?? PACK_OFFER, GLO, id, p.state ?? 'paid', p.paid ?? plus(CLAIMED, 2 * DAY)],
    )
  }
  return id
}
const stampOf = async (id) => (await q(`SELECT pack_customer_at FROM public.contacts WHERE id = $1`, [id]))[0].pack_customer_at
const stampCount = async () => (await q(`SELECT count(*)::int AS n FROM public.contacts WHERE pack_customer_at IS NOT NULL`))[0].n

/** `n` claimants of the open week, each stamped at the claim, each with `claimsEach` granted claims. */
async function claimants(n, { claimsEach = 1 } = {}) {
  await q(
    `INSERT INTO public.contacts (id, location_id, pack_customer_at)
     SELECT ('b0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, $1, $2 FROM generate_series(1, $3::int) g`,
    [GLO, AT_CLAIM, n],
  )
  for (const promo of ['open-week', 'second-week'].slice(0, claimsEach)) {
    await q(
      `INSERT INTO public.corp_promo_claims (location_id, contact_id, promo_key, status, created_at)
       SELECT $1, ('b0000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, $2, 'granted', $3 FROM generate_series(1, $4::int) g`,
      [GLO, promo, CLAIMED, n],
    )
  }
}

describe('mig 910 — static', () => {
  it('writes one thing: contacts.pack_customer_at, to NULL', () => {
    const code = sqlCode(mig())
    expect(code.match(/\bUPDATE\b/gi)).toHaveLength(1)
    expect(code).toMatch(/UPDATE\s+public\.contacts\s+SET\s+pack_customer_at\s*=\s*NULL/i)
    expect(code).not.toMatch(/\b(INSERT\s+INTO|DELETE\s+FROM|TRUNCATE|ALTER|CREATE|DROP|GRANT|REVOKE)\b/i)
  })
  it('runs in one transaction', () => {
    const code = sqlCode(mig())
    expect(code.match(/^\s*BEGIN;\s*$/gm)).toHaveLength(1)
    expect(code.match(/^\s*COMMIT;\s*$/gm)).toHaveLength(1)
  })
  it('names no studio and no person: there is no id in it', () => {
    expect(sqlCode(mig())).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
  })
  it('states -- grant: none (no new relation)', () => {
    expect(mig()).toMatch(/^-- grant: none \(no new relation\)$/m)
  })
  it('says it is applied only after the code that stops the stamp is deployed', () => {
    expect(mig()).toMatch(/^-- .*APPLY ONLY AFTER/m)
  })
})

describe('mig 910 — whose stamp is cleared (PGlite)', () => {
  const who = {}
  const stamped = {}
  const add = async (key, opts) => {
    stamped[key] = opts.stamp ?? AT_CLAIM
    who[key] = await person(opts)
  }

  beforeAll(async () => {
    await fresh()
    // A free offer's own credits made these.
    await add('atClaim', { claims: [{}] })
    await add('sameInstant', { stamp: CLAIMED, claims: [{}] })
    await add('lastSecond', { stamp: plus(CLAIMED, 14 * DAY - SEC), claims: [{}] })
    await add('handled', { stamp: plus(CLAIMED, 3 * 60 * 60 * SEC), claims: [{ status: 'handled' }] })
    await add('fourCredits', { claims: [{ promo: 'four-free' }] })
    await add('twoClaims', { claims: [{}, { promo: 'second-week', created: plus(CLAIMED, -DAY) }] })
    await add('otherHome', { home: UN1, claims: [{}] })
    await add('membershipBuyer', { claims: [{}], purchases: [{ offer: MEMBERSHIP_OFFER }] })
    await add('unpaidPack', { claims: [{}], purchases: [{ state: 'created', paid: null }] })
    // Something else made these, or nothing says the offer did.
    await add('packer', { stamp: '2026-06-01T09:00:00.000Z' })
    await add('stampedBefore', { stamp: plus(CLAIMED, -SEC), claims: [{}] })
    await add('onExpiry', { stamp: plus(CLAIMED, 14 * DAY), claims: [{}] })
    await add('longAfter', { stamp: plus(CLAIMED, 40 * DAY), claims: [{}] })
    await add('packBuyer', { claims: [{}], purchases: [{}] })
    await add('packBuyerEarlier', { claims: [{}], purchases: [{ paid: plus(CLAIMED, -30 * DAY) }] })
    await add('threeCredits', { claims: [{ promo: 'three-free' }] })
    await add('un1tPromo', { home: UN1, claims: [{ studio: UN1 }] })
    await add('sisterKey', { claims: [{ promo: 'sister-week' }] })
    for (const status of ['processing', 'ineligible', 'help_requested', 'failed']) {
      await add(`claim_${status}`, { claims: [{ status }] })
    }
    await runSql(mig())
  })
  afterAll(close)

  it.each([
    ['made seconds after a granted claim', 'atClaim'],
    ['made in the same instant as the claim', 'sameInstant'],
    ["made in the last second of the promo's own days", 'lastSecond'],
    ['made after a claim staff handled by hand', 'handled'],
    ["made by a promo of exactly 4 credits, the sync's own threshold", 'fourCredits'],
    ['of a person with two claims', 'twoClaims'],
    ['of a claimant whose home is another studio', 'otherHome'],
    ['of a claimant who went on to pay for a membership offer, which is not a class pack', 'membershipBuyer'],
    ['of a claimant whose class pack order was never paid', 'unpaidPack'],
  ])('clears a stamp %s', async (_what, key) => {
    expect(await stampOf(who[key])).toBeNull()
  })

  it.each([
    ['of a class pack customer who claimed nothing', 'packer'],
    ['made a second before the claim', 'stampedBefore'],
    ["made the moment the promo's own days ran out", 'onExpiry'],
    ['made long after the promo', 'longAfter'],
    ['of a claimant who paid for a class pack on the offers page', 'packBuyer'],
    ['of a claimant who had paid for a class pack on the offers page before claiming', 'packBuyerEarlier'],
    ['beside a promo that grants fewer than 4 credits', 'threeCredits'],
    ['beside a un1t.online promo', 'un1tPromo'],
    ['beside a claim whose key is a promo of the sister studio only', 'sisterKey'],
    ['beside a claim still processing', 'claim_processing'],
    ['beside a claim found ineligible', 'claim_ineligible'],
    ['beside a claim that asked for help', 'claim_help_requested'],
    ['beside a claim that failed', 'claim_failed'],
  ])('keeps a stamp %s', async (_what, key) => {
    expect(await stampOf(who[key])).toEqual(new Date(stamped[key]))
  })
})

describe('mig 910 — what else it does (PGlite)', () => {
  afterEach(close)

  const snapshot = async () => ({
    contacts: await q(`SELECT id, location_id, pipeline_dismissed_at, trial_credits_remaining, updated_at FROM public.contacts ORDER BY id`),
    claims: await q(`SELECT * FROM public.corp_promo_claims ORDER BY id`),
    promos: await q(`SELECT * FROM public.corp_promos ORDER BY id`),
    offers: await q(`SELECT * FROM public.sale_offers ORDER BY id`),
    purchases: await q(`SELECT * FROM public.offer_purchases ORDER BY id`),
  })

  it('changes nothing but the stamp: every other column and every other table is as it was', async () => {
    await fresh()
    const cleared = await person({ claims: [{}] })
    await q(`UPDATE public.contacts SET pipeline_dismissed_at = $2, trial_credits_remaining = 1 WHERE id = $1`, [cleared, plus(CLAIMED, 5 * DAY)])
    await person({ stamp: '2026-06-01T09:00:00.000Z' })
    await person({ claims: [{}], purchases: [{}] })
    const before = await snapshot()
    await runSql(mig())
    expect(await stampOf(cleared)).toBeNull()
    expect(await snapshot()).toEqual(before)
    expect(await stampCount()).toBe(2)
  })

  it('a second run clears nothing more and does not fail', async () => {
    await fresh()
    const cleared = await person({ claims: [{}] })
    const kept = await person({ stamp: '2026-06-01T09:00:00.000Z' })
    await runSql(mig())
    await runSql(mig())
    expect(await stampOf(cleared)).toBeNull()
    expect(await stampOf(kept)).toEqual(new Date('2026-06-01T09:00:00.000Z'))
  })

  it('runs clean where there is nothing to clear', async () => {
    await fresh()
    const kept = await person({ stamp: '2026-06-01T09:00:00.000Z' })
    await runSql(mig())
    expect(await stampOf(kept)).not.toBeNull()
  })

  it('clears as many as 60', async () => {
    await fresh()
    await claimants(60)
    await runSql(mig())
    expect(await stampCount()).toBe(0)
  })

  it('refuses to clear more than 60, and clears nothing then', async () => {
    await fresh()
    await claimants(61)
    await expect(runSql(mig())).rejects.toThrow(/PROMOSTAMP\.1/)
    await db.query('ROLLBACK').catch(() => {})
    expect(await stampCount()).toBe(61)
  })

  it('counts a person once, however many claims they made', async () => {
    await fresh()
    await claimants(31, { claimsEach: 2 })
    await runSql(mig())
    expect(await stampCount()).toBe(0)
  })

  it('fails, and clears nothing, when a selected stamp did not clear', async () => {
    await fresh()
    const held = await person({ claims: [{}] })
    const other = await person({ claims: [{}] })
    await runSql(`
      CREATE FUNCTION public.hold_one() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN
        IF OLD.id = '${held}' THEN RETURN NULL; END IF;
        RETURN NEW;
      END $f$;
      CREATE TRIGGER hold_one BEFORE UPDATE ON public.contacts FOR EACH ROW EXECUTE FUNCTION public.hold_one();
    `)
    await expect(runSql(mig())).rejects.toThrow(/PROMOSTAMP\.1/)
    await db.query('ROLLBACK').catch(() => {})
    expect(await stampOf(held)).not.toBeNull()
    expect(await stampOf(other)).not.toBeNull()
  })

  it('fails, and clears nothing, when a stamp outside the selection went too', async () => {
    await fresh()
    const claimant = await person({ claims: [{}] })
    const packer = await person({ stamp: '2026-06-01T09:00:00.000Z' })
    await runSql(`
      CREATE FUNCTION public.take_another() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN
        IF NEW.id = '${claimant}' THEN
          UPDATE public.contacts SET pack_customer_at = NULL WHERE id = '${packer}';
        END IF;
        RETURN NEW;
      END $f$;
      CREATE TRIGGER take_another AFTER UPDATE ON public.contacts FOR EACH ROW EXECUTE FUNCTION public.take_another();
    `)
    await expect(runSql(mig())).rejects.toThrow(/PROMOSTAMP\.1/)
    await db.query('ROLLBACK').catch(() => {})
    expect(await stampOf(claimant)).not.toBeNull()
    expect(await stampOf(packer)).not.toBeNull()
  })
})
