// PIPE3.3 — one router decides which Stillorgan board a contact sits on.
// Spec: docs/superpowers/specs/2026-10-31-stillorgan-three-pipelines-design.md
import { describe, it, expect } from 'vitest'
import {
  routeContact, BOARD_KEYS, CLAIM_BOARD_MODULES, OFFER_MODULES,
  OFFER_DEFAULT_PRIORITY, PAID_TRIAL_PRIORITY, PROGRAMMES_PRIORITY,
} from './router.js'
import { parseOfferConfig } from './offer-config.js'
import { paidTrialClaim, DAY_MS } from './paid-trial.js'
import { classify as un1tClassify } from './acquisition-un1t.js'

const T0 = Date.parse('2026-10-30T19:44:05Z')
const iso = (ms) => new Date(ms).toISOString()
const ALL = new Set(['acquisition', 'paid_trial', 'programmes'])
const paid = paidTrialClaim([{ status: 'granted', payment_status: 'paid', paid_at: iso(T0), granted_at: iso(T0), duration_days: 14 }], T0)
const programme = { claimedAt: T0, source: 'lead_source' }
// The one synced €39 buyer on 2026-10-31: status trial, 10 credits, stamped as a
// pack customer four minutes after the grant (the trial's own credits).
const trialer = { glofox_membership_status: 'trial', joined_at: iso(T0), trial_credits_remaining: 10, pack_customer_at: iso(T0 + 4 * 60_000) }

describe('routeContact', () => {
  it('no claims: the acquisition board, classifyContact\'s slug', () => {
    expect(routeContact({ glofox_membership_status: 'lead', joined_at: iso(T0) }, { paid: null, programme: null }, T0 + DAY_MS, ALL)).toEqual({ boardKey: 'acquisition', slug: 'new_lead' })
  })
  it('a live paid claim wins over the acquisition pack reading (the 10-credit buyer)', () => {
    expect(routeContact(trialer, { paid, programme: null }, T0 + DAY_MS, ALL)).toEqual({ boardKey: 'paid_trial', slug: 'paid_trial_new_lead' })
  })
  it('paid outranks programme when both are live', () => {
    expect(routeContact(trialer, { paid, programme }, T0 + DAY_MS, ALL).boardKey).toBe('paid_trial')
  })
  it('a live programme claim alone goes to Programmes', () => {
    expect(routeContact({ glofox_membership_status: 'trial', joined_at: iso(T0) }, { paid: null, programme }, T0 + DAY_MS, ALL)).toEqual({ boardKey: 'programmes', slug: 'programme_lead' })
  })
  it('Cold beats every claim', () => {
    const cold = { ...trialer, pack_customer_at: null, trial_credits_remaining: 0, pipeline_dismissed_at: iso(T0 + 2 * DAY_MS) }
    expect(routeContact(cold, { paid, programme }, T0 + 3 * DAY_MS, ALL)).toEqual({ boardKey: 'acquisition', slug: 'cold_lead' })
  })
  it('a public re-entry after the dismissal revokes Cold and the claim applies again', () => {
    const back = { ...trialer, pack_customer_at: null, trial_credits_remaining: 0, pipeline_dismissed_at: iso(T0 + 2 * DAY_MS), last_lead_source_at: iso(T0 + 3 * DAY_MS) }
    expect(routeContact(back, { paid, programme: null }, T0 + 4 * DAY_MS, ALL).boardKey).toBe('paid_trial')
  })
  it('Gympass beats every claim', () => {
    expect(routeContact({ glofox_membership_status: 'trial', gympass_member_id: 'g1' }, { paid, programme }, T0 + DAY_MS, ALL)).toEqual({ boardKey: 'acquisition', slug: 'gympass' })
  })
  it('an expired claim falls back to acquisition (dormant after the quiet spell)', () => {
    expect(routeContact({ glofox_membership_status: 'trial', joined_at: iso(T0) }, { paid, programme: null }, T0 + 80 * DAY_MS, ALL)).toEqual({ boardKey: 'acquisition', slug: 'dormant' })
  })
  it('a member whose paid claim has aged out lands on the acquisition Member pile', () => {
    const m = { glofox_membership_status: 'member', converted_at: iso(T0 + 5 * DAY_MS), joined_at: iso(T0) }
    expect(routeContact(m, { paid, programme: null }, T0 + 70 * DAY_MS, ALL)).toEqual({ boardKey: 'acquisition', slug: 'member' })
    expect(routeContact(m, { paid, programme: null }, T0 + 20 * DAY_MS, ALL)).toEqual({ boardKey: 'paid_trial', slug: 'paid_trial_converted' })
  })
  it('a claim for a board the location does not run is ignored', () => {
    expect(routeContact(trialer, { paid, programme }, T0 + DAY_MS, new Set(['acquisition'])).boardKey).toBe('acquisition')
    expect(routeContact(trialer, { paid, programme }, T0 + DAY_MS, new Set(['acquisition', 'programmes'])).boardKey).toBe('programmes')
  })
  it('missing claims object or boards set behaves as "no claims"', () => {
    expect(routeContact(trialer, null, T0 + DAY_MS, ALL).boardKey).toBe('acquisition')
    expect(routeContact(trialer, { paid, programme }, T0 + DAY_MS, null).boardKey).toBe('acquisition')
  })
  it('exports the three keys and the two claim modules', () => {
    expect(Object.values(BOARD_KEYS).sort()).toEqual(['acquisition', 'paid_trial', 'programmes'])
    expect([...CLAIM_BOARD_MODULES].sort()).toEqual(['paid_trial', 'programmes'])
  })
})


// HATCH39 — the un1t path hands the router its own acquisition classify
// (acquisition_un1t.classify: TRIALDONE.2), for the Cold/Gympass check and the fallback.
describe('routeContact — classifyAcquisition option', () => {
  const stub = () => 'trial_done'
  it('the fallback uses the given acquisition classify', () => {
    expect(routeContact({ glofox_membership_status: 'lead' }, { paid: null, programme: null }, T0, ALL, { classifyAcquisition: stub }))
      .toEqual({ boardKey: 'acquisition', slug: 'trial_done' })
  })
  it('a Cold or Gympass answer from the given classify still beats a live claim', () => {
    const cold = () => 'cold_lead'
    expect(routeContact(trialer, { paid, programme }, T0 + DAY_MS, ALL, { classifyAcquisition: cold })).toEqual({ boardKey: 'acquisition', slug: 'cold_lead' })
    const gym = () => 'gympass'
    expect(routeContact(trialer, { paid, programme }, T0 + DAY_MS, ALL, { classifyAcquisition: gym })).toEqual({ boardKey: 'acquisition', slug: 'gympass' })
  })
  it('a live claim still wins over an ordinary answer from the given classify', () => {
    expect(routeContact(trialer, { paid, programme: null }, T0 + DAY_MS, ALL, { classifyAcquisition: stub }).boardKey).toBe('paid_trial')
  })
})


// PIPEBUILD.3b — the router also takes board descriptors and places offer boards first.
const cold = { ...trialer, pack_customer_at: null, trial_credits_remaining: 0, pipeline_dismissed_at: iso(T0 + 2 * DAY_MS) }
const back = { ...cold, last_lead_source_at: iso(T0 + 3 * DAY_MS) }
const lead = { glofox_membership_status: 'lead', joined_at: iso(T0) }
const trialC = { glofox_membership_status: 'trial', joined_at: iso(T0) }
const member = { glofox_membership_status: 'member', converted_at: iso(T0 + 5 * DAY_MS), joined_at: iso(T0) }
// PIPEBUILD.3g — every legacy case above, table-driven: [contact, claims, now,
// boards, opts]. The HATCH39 rows carry `{ classifyAcquisition }`, the shape
// Hatch's nightly routeFromSnapshot passes (with descriptors) today.
const hatchStub = () => 'trial_done'
const hatchCold = () => 'cold_lead'
const hatchGym = () => 'gympass'
const goldenCases = [
  [lead, { paid: null, programme: null }, T0 + DAY_MS, ALL],
  [trialer, { paid, programme: null }, T0 + DAY_MS, ALL],
  [trialer, { paid, programme }, T0 + DAY_MS, ALL],
  [trialC, { paid: null, programme }, T0 + DAY_MS, ALL],
  [cold, { paid, programme }, T0 + 3 * DAY_MS, ALL],
  [back, { paid, programme: null }, T0 + 4 * DAY_MS, ALL],
  [{ glofox_membership_status: 'trial', gympass_member_id: 'g1' }, { paid, programme }, T0 + DAY_MS, ALL],
  [trialC, { paid, programme: null }, T0 + 80 * DAY_MS, ALL],
  [member, { paid, programme: null }, T0 + 70 * DAY_MS, ALL],
  [member, { paid, programme: null }, T0 + 20 * DAY_MS, ALL],
  [trialer, { paid, programme }, T0 + DAY_MS, new Set(['acquisition'])],
  [trialer, { paid, programme }, T0 + DAY_MS, new Set(['acquisition', 'programmes'])],
  [trialer, null, T0 + DAY_MS, ALL],
  [trialer, { paid, programme }, T0 + DAY_MS, null],
  // HATCH39 — the classifyAcquisition option cases.
  [{ glofox_membership_status: 'lead' }, { paid: null, programme: null }, T0, ALL, { classifyAcquisition: hatchStub }],
  [trialer, { paid, programme }, T0 + DAY_MS, ALL, { classifyAcquisition: hatchCold }],
  [trialer, { paid, programme }, T0 + DAY_MS, ALL, { classifyAcquisition: hatchGym }],
  [trialer, { paid, programme: null }, T0 + DAY_MS, ALL, { classifyAcquisition: hatchStub }],
  [trialer, { paid, programme: null }, T0 + DAY_MS, new Set(['acquisition', 'paid_trial']), { classifyAcquisition: hatchStub }],
  [lead, { paid: null, programme: null }, T0 + DAY_MS, new Set(['acquisition', 'paid_trial']), { classifyAcquisition: hatchStub }],
  // COLDMOVE.1 — Cold pressed on a trialist who still reads as a pack customer.
  [{ ...trialer, pipeline_dismissed_at: iso(T0 + 2 * DAY_MS) }, { paid, programme }, T0 + 3 * DAY_MS, ALL],
]
// The two key/module pairings in prod: Stillorgan (key = module on every
// board) and Hatch (acquisition/acquisition_un1t, paid_trial/paid_trial_un1t).
// No pipelines row has board_type set today, so the descriptors carry null.
const PAIRINGS = {
  stillorgan: (key) => key,
  hatch: (key) => ({ acquisition: 'acquisition_un1t', paid_trial: 'paid_trial_un1t' }[key] ?? key),
}
const descriptorsFor = (set, moduleOf) => [...set].map((key) => ({
  key, module: moduleOf(key), board_type: null, priority: null, config: null,
}))

const OFFER_START = T0
const offerClaim = { start: OFFER_START, end: OFFER_START + 14 * DAY_MS, source: 'tag' }
const offerCfg = (key) => parseOfferConfig({
  entry: { type: 'tag', values: ['x'] },
  stages: [{ role: 'new', slug: `${key}_new`, name: 'New' }, { role: 'done', slug: `${key}_done`, name: 'Done' }],
}, { boardKey: key }).config
const offerBoard = (key, priority) => ({ key, module: 'offer', board_type: 'offer', priority, config: offerCfg(key) })
const acqD = { key: 'acquisition', module: 'acquisition', board_type: 'acquisition', priority: 0, config: null }
const paidD = { key: 'paid_trial', module: 'paid_trial', board_type: 'claim', priority: 0, config: null }

describe('routeContact — board descriptors and offer boards', () => {
  it.each(goldenCases.map((row, i) => [i, row]))('goldenSetVsDescriptors case %i', (_i, [c, claims, now, set, opts]) => {
    const want = routeContact(c, claims, now, set, opts)
    for (const [name, moduleOf] of Object.entries(PAIRINGS)) {
      expect(routeContact(c, claims, now, set && descriptorsFor(set, moduleOf), opts), name).toEqual(want)
    }
  })
  it('the golden table pins the legacy answers', () => {
    const answers = goldenCases.map(([c, claims, now, set, opts]) => routeContact(c, claims, now, set, opts))
    expect(answers).toEqual([
      { boardKey: 'acquisition', slug: 'new_lead' },
      { boardKey: 'paid_trial', slug: 'paid_trial_new_lead' },
      { boardKey: 'paid_trial', slug: 'paid_trial_new_lead' },
      { boardKey: 'programmes', slug: 'programme_lead' },
      { boardKey: 'acquisition', slug: 'cold_lead' },
      expect.objectContaining({ boardKey: 'paid_trial' }),
      { boardKey: 'acquisition', slug: 'gympass' },
      { boardKey: 'acquisition', slug: 'dormant' },
      { boardKey: 'acquisition', slug: 'member' },
      { boardKey: 'paid_trial', slug: 'paid_trial_converted' },
      expect.objectContaining({ boardKey: 'acquisition' }),
      expect.objectContaining({ boardKey: 'programmes' }),
      expect.objectContaining({ boardKey: 'acquisition' }),
      expect.objectContaining({ boardKey: 'acquisition' }),
      { boardKey: 'acquisition', slug: 'trial_done' },
      { boardKey: 'acquisition', slug: 'cold_lead' },
      { boardKey: 'acquisition', slug: 'gympass' },
      expect.objectContaining({ boardKey: 'paid_trial' }),
      expect.objectContaining({ boardKey: 'paid_trial' }),
      { boardKey: 'acquisition', slug: 'trial_done' },
      { boardKey: 'acquisition', slug: 'cold_lead' },
    ])
  })
  it('exports OFFER_MODULES', () => {
    expect([...OFFER_MODULES]).toEqual(['offer', 'offer_un1t'])
  })
  it('offerBeatsPaid', () => {
    const offers = new Map([['o_b_one', offerClaim]])
    expect(routeContact(trialer, { paid, programme: null, offers }, T0 + DAY_MS, [acqD, paidD, offerBoard('o_b_one', 5)]))
      .toEqual({ boardKey: 'o_b_one', slug: 'o_b_one_new' })
  })
  it('offer_un1t routes exactly like offer', () => {
    const offers = new Map([['o_x', offerClaim]])
    const d = { ...offerBoard('o_x', 50), module: 'offer_un1t' }
    expect(routeContact(trialer, { paid, programme: null, offers }, T0 + DAY_MS, [acqD, paidD, d]))
      .toEqual({ boardKey: 'o_x', slug: 'o_x_new' })
  })
  it('offerPriorityThenKey', () => {
    const offers = new Map([['o_b_a', offerClaim], ['o_b_b', offerClaim], ['o_b_c', offerClaim]])
    const boards = [acqD, offerBoard('o_b_b', 2), offerBoard('o_b_c', 1), offerBoard('o_b_a', 2)]
    expect(routeContact(trialC, { offers }, T0 + DAY_MS, boards).boardKey).toBe('o_b_c')
    const tie = [acqD, offerBoard('o_b_b', 2), offerBoard('o_b_a', 2)]
    expect(routeContact(trialC, { offers }, T0 + DAY_MS, tie).boardKey).toBe('o_b_a')
  })
  it('deadOfferFallsThrough', () => {
    const dead = new Map([['o_b_one', offerClaim]])
    const late = T0 + 200 * DAY_MS
    expect(routeContact(trialC, { paid: null, programme, offers: dead }, T0 + DAY_MS, [acqD, offerBoard('o_b_two', 1), offerBoard('o_b_one', 2), { key: 'programmes', module: 'programmes', board_type: 'claim', priority: 0, config: null }]).boardKey).toBe('o_b_one')
    expect(routeContact(trialC, { offers: dead }, late, [acqD, offerBoard('o_b_one', 1)]).boardKey).toBe('acquisition')
    // no claim for a board, or an unparsed config, skips it without throwing
    expect(routeContact(trialC, { paid: null, programme, offers: new Map() }, T0 + DAY_MS, [acqD, offerBoard('o_b_one', 1), { key: 'programmes', module: 'programmes', board_type: 'claim', priority: 0, config: null }]).boardKey).toBe('programmes')
    const bad = { ...offerBoard('o_b_one', 1), config: null }
    expect(routeContact(trialC, { offers: dead }, T0 + DAY_MS, [acqD, bad]).boardKey).toBe('acquisition')
  })
  it('coldBeatsOffer', () => {
    const offers = new Map([['o_b_one', offerClaim]])
    expect(routeContact(cold, { offers }, T0 + 3 * DAY_MS, [acqD, offerBoard('o_b_one', 1)])).toEqual({ boardKey: 'acquisition', slug: 'cold_lead' })
  })
})


// PROMOSTAMP.1 — a free offer's claimant once the claim has run out (Richard,
// 11 Dec 2026: "Clear false stamps"). The member sync no longer stamps the
// offer's credits as a Class Pack, so with the claim lapsed and the credits
// spent the acquisition classifier places them by its own rules: Cold stays
// Cold, and a quiet claimant is Dormant. The stamp is what sent both to the
// Class Pack pile.
describe('routeContact — an offer claimant after the claim runs out (PROMOSTAMP.1)', () => {
  const boards = [acqD, offerBoard('o_b_one', 150)]
  // offerClaim: day 0 to day 14, then the default 60 quiet days. Lapsed on day 74.
  const offers = new Map([['o_b_one', { ...offerClaim, source: 'corp_promo' }]])
  const LIVE = T0 + 30 * DAY_MS
  const LAPSED = T0 + 80 * DAY_MS
  const claimant = { glofox_membership_status: 'trial', joined_at: iso(T0), trial_credits_remaining: 0, pack_customer_at: null }
  const pressed = { ...claimant, pipeline_dismissed_at: iso(T0 + 20 * DAY_MS) }

  it('marked Cold and never stamped: the Cold pile while the claim lives, and after it', () => {
    expect(routeContact(pressed, { offers }, LIVE, boards)).toEqual({ boardKey: 'acquisition', slug: 'cold_lead' })
    expect(routeContact(pressed, { offers }, LAPSED, boards)).toEqual({ boardKey: 'acquisition', slug: 'cold_lead' })
  })

  it('not marked Cold and never stamped: the offer board while the claim lives, then Dormant', () => {
    expect(routeContact(claimant, { offers }, LIVE, boards).boardKey).toBe('o_b_one')
    expect(routeContact(claimant, { offers }, LAPSED, boards)).toEqual({ boardKey: 'acquisition', slug: 'dormant' })
  })

  it('a stamp left by the offer\'s own credits sent both to Class Pack once the claim ran out', () => {
    const stamp = { pack_customer_at: iso(T0 + 60 * 60_000) }
    expect(routeContact({ ...pressed, ...stamp }, { offers }, LAPSED, boards)).toEqual({ boardKey: 'acquisition', slug: 'pack_member' })
    expect(routeContact({ ...claimant, ...stamp }, { offers }, LAPSED, boards)).toEqual({ boardKey: 'acquisition', slug: 'pack_member' })
  })
})

// PIPEBUILD.3g — offer boards interleave with the €39 (200) and Programmes
// (300) boards by priority; null or invalid priority is 100.
describe('routeContact — offer priority against the €39 and Programmes boards', () => {
  const progD = { key: 'programmes', module: 'programmes', board_type: null, priority: null, config: null }
  const live = new Map([['o_b_one', offerClaim]])
  it('exports the fixed places', () => {
    expect([OFFER_DEFAULT_PRIORITY, PAID_TRIAL_PRIORITY, PROGRAMMES_PRIORITY]).toEqual([100, 200, 300])
  })
  it('offerAt250LosesToPaid', () => {
    expect(routeContact(trialer, { paid, programme: null, offers: live }, T0 + DAY_MS, [acqD, paidD, offerBoard('o_b_one', 250)]).boardKey)
      .toBe('paid_trial')
  })
  it('offerAt150BeatsPaid', () => {
    expect(routeContact(trialer, { paid, programme: null, offers: live }, T0 + DAY_MS, [acqD, paidD, offerBoard('o_b_one', 150)]))
      .toEqual({ boardKey: 'o_b_one', slug: 'o_b_one_new' })
  })
  it('offerAt250BeatsProgrammes', () => {
    expect(routeContact(trialC, { paid: null, programme, offers: live }, T0 + DAY_MS, [acqD, progD, offerBoard('o_b_one', 250)]).boardKey)
      .toBe('o_b_one')
    // …and at 350 it loses to Programmes
    expect(routeContact(trialC, { paid: null, programme, offers: live }, T0 + DAY_MS, [acqD, progD, offerBoard('o_b_one', 350)]).boardKey)
      .toBe('programmes')
  })
  it('an offer board at exactly 200 goes before the €39 board', () => {
    expect(routeContact(trialer, { paid, programme: null, offers: live }, T0 + DAY_MS, [acqD, paidD, offerBoard('o_b_one', 200)]).boardKey)
      .toBe('o_b_one')
  })
  it('nullPriorityIs100', () => {
    const offers = new Map([['o_b_null', offerClaim], ['o_b_hundred_one', offerClaim], ['o_b_ninety_nine', offerClaim]])
    // null sorts as 100: after 99, before 101
    const boards = [acqD, paidD, offerBoard('o_b_null', null), offerBoard('o_b_hundred_one', 101)]
    expect(routeContact(trialC, { offers }, T0 + DAY_MS, boards).boardKey).toBe('o_b_null')
    expect(routeContact(trialC, { offers }, T0 + DAY_MS, [...boards, offerBoard('o_b_ninety_nine', 99)]).boardKey).toBe('o_b_ninety_nine')
    // an invalid priority is 100 too, and so still beats the €39 board
    for (const bad of [undefined, 'soon', Number.NaN, '']) {
      expect(routeContact(trialer, { paid, programme: null, offers: new Map([['o_b_x', offerClaim]]) }, T0 + DAY_MS, [acqD, paidD, offerBoard('o_b_x', bad)]).boardKey).toBe('o_b_x')
    }
    // null and 100 tie: then by key
    const tie = new Map([['o_b_a', offerClaim], ['o_b_b', offerClaim]])
    expect(routeContact(trialC, { offers: tie }, T0 + DAY_MS, [acqD, offerBoard('o_b_b', null), offerBoard('o_b_a', 100)]).boardKey).toBe('o_b_a')
  })
})


// COLDMOVE.1 — the Cold button on a claim board's card (Richard, 10 Dec 2026:
// "when they are marked as cold they dont move"). The acquisition classifier
// reads a trial's own credits and the stamp they leave as a Class Pack, and a
// pack outranks Cold there, so the router never heard "cold" for a trialist:
// the press saved and the card stayed. Every fixture below carries that pack
// reading, which the older "Cold beats every claim" case zeroes out.
describe('routeContact — Cold on a claim board', () => {
  const PRESSED = T0 + 2 * DAY_MS
  const pressedCold = (c) => ({ ...c, pipeline_dismissed_at: iso(PRESSED) })
  const COLD = { boardKey: 'acquisition', slug: 'cold_lead' }
  const offerWithConverted = (key, priority) => ({
    key, module: 'offer', board_type: 'offer', priority,
    config: parseOfferConfig({
      entry: { type: 'tag', values: ['x'] },
      stages: [
        { role: 'new', slug: `${key}_new`, name: 'New' },
        { role: 'done', slug: `${key}_done`, name: 'Done' },
        { role: 'converted', slug: `${key}_converted`, name: 'Converted' },
      ],
    }, { boardKey: key }).config,
  })

  it('takes a €39 trialist to the Cold pile, whatever credits and stamp the trial left', () => {
    expect(routeContact(pressedCold(trialer), { paid, programme: null }, T0 + 3 * DAY_MS, ALL)).toEqual(COLD)
  })

  it('takes an offer board claimant with the same pack reading to the Cold pile', () => {
    const offers = new Map([['o_b_one', offerClaim]])
    expect(routeContact(pressedCold(trialer), { offers }, T0 + 3 * DAY_MS, [acqD, offerBoard('o_b_one', 1)])).toEqual(COLD)
  })

  it('takes a programme lead who holds an older class pack to the Cold pile', () => {
    const packHolder = { glofox_membership_status: 'trial', joined_at: iso(T0), pack_customer_at: iso(T0 - 30 * DAY_MS) }
    expect(routeContact(pressedCold(packHolder), { paid: null, programme }, T0 + 3 * DAY_MS, ALL)).toEqual(COLD)
  })

  it('does the same on a un1t.online board, read off the studio snapshot', () => {
    // Hatch Street's shape (shapePipelineSnapshot): a single class credit bought
    // weeks before the offer stamps pack_customer_at, one class attended before
    // the press, and the board's own acquisition classify.
    const snapshot = {
      glofox_membership_status: 'trial',
      glofox_membership_state: null,
      glofox_membership_expiry: null,
      last_attended_at: iso(T0 + DAY_MS),
      total_attended_7d: null,
      total_attended_30d: null,
      last_payment_at: null,
      joined_at: iso(T0),
      created_at: null,
      trial_credits_remaining: 2,
      recent_bookings: [{ attended: true, status: 'ATTENDED', time_start: Math.floor((T0 + DAY_MS) / 1000) }],
      converted_at: null,
      pack_customer_at: iso(T0 - 40 * DAY_MS),
      packs_bought_at: [],
      ever_member: false,
      pipeline_dismissed_at: iso(PRESSED),
      last_lead_source_at: null,
      gympass_member_id: null,
      trial_expires_at: null,
      paid_trial_at: null,
      paid_trial_expires_at: null,
    }
    const boards = [
      { key: 'acquisition', module: 'acquisition_un1t', board_type: 'acquisition', priority: 0, config: null },
      { ...offerBoard('o_b_one', 1), module: 'offer_un1t' },
    ]
    const offers = new Map([['o_b_one', offerClaim]])
    expect(routeContact(snapshot, { paid: null, programme: null, offers }, T0 + 3 * DAY_MS, boards, { classifyAcquisition: un1tClassify })).toEqual(COLD)
  })

  // A paying customer outranks Cold, as on the acquisition board: someone who
  // converted on the claim keeps its Converted column whatever an old press says.
  it.each([
    ['joined as a member', { glofox_membership_status: 'member', converted_at: iso(T0 + 5 * DAY_MS), joined_at: iso(T0) }, T0 + 20 * DAY_MS],
    ['was stamped a pack customer after the trial ended', { ...trialer, pack_customer_at: iso(T0 + 15 * DAY_MS) }, T0 + 20 * DAY_MS],
    ['bought a class pack during the trial', { ...trialer, packs_bought_at: [iso(T0 + 5 * DAY_MS)] }, T0 + 6 * DAY_MS],
  ])('leaves a €39 buyer who %s in Converted', (_what, contact, now) => {
    expect(routeContact(pressedCold(contact), { paid, programme: null }, now, ALL)).toEqual({ boardKey: 'paid_trial', slug: 'paid_trial_converted' })
  })

  it('leaves a converted offer claimant in the offer board\'s Converted column', () => {
    const offers = new Map([['o_b_one', offerClaim]])
    expect(routeContact(pressedCold(member), { offers }, T0 + 20 * DAY_MS, [acqD, offerWithConverted('o_b_one', 1)]))
      .toEqual({ boardKey: 'o_b_one', slug: 'o_b_one_converted' })
  })

  it('leaves a programme lead who bought a pack after enquiring in Converted', () => {
    const bought = { glofox_membership_status: 'trial', joined_at: iso(T0), pack_customer_at: iso(T0 + 3 * DAY_MS) }
    expect(routeContact(pressedCold(bought), { paid: null, programme }, T0 + 4 * DAY_MS, ALL)).toEqual({ boardKey: 'programmes', slug: 'programme_converted' })
  })

  // The press is revoked exactly as on the acquisition board.
  it('puts a trialist who trains after the press back on the €39 board', () => {
    const trained = { ...pressedCold(trialer), last_attended_at: iso(PRESSED + DAY_MS) }
    expect(routeContact(trained, { paid, programme: null }, PRESSED + 2 * DAY_MS, ALL)).toEqual({ boardKey: 'paid_trial', slug: 'paid_trial_first_class' })
  })

  it('puts a trialist who comes back through a public form after the press back on the €39 board', () => {
    const back = { ...pressedCold(trialer), last_lead_source_at: iso(PRESSED + DAY_MS) }
    expect(routeContact(back, { paid, programme: null }, PRESSED + 2 * DAY_MS, ALL)).toEqual({ boardKey: 'paid_trial', slug: 'paid_trial_new_lead' })
  })

  it('a press made before a class the trialist then attended stays revoked on an offer board too', () => {
    const offers = new Map([['o_b_one', offerClaim]])
    const trained = { ...pressedCold(trialer), last_attended_at: iso(PRESSED + DAY_MS) }
    expect(routeContact(trained, { offers }, PRESSED + 2 * DAY_MS, [acqD, offerBoard('o_b_one', 1)]).boardKey).toBe('o_b_one')
  })
})
