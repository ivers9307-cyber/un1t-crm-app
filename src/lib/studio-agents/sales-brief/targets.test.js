// MCPAGENT.3 — loadConversionTargets end to end on the schema-checked fake
// database: one Glofox studio and one un1t.online studio of one organisation.
// The plan's Review Focus 1, 2, 3 and 5 are pinned here (4 is promo-claims.test.js).
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/paid-trial-products', () => ({ paidTrialProductIdsFor: vi.fn() }))

import { paidTrialProductIdsFor } from '@/lib/paid-trial-products'
import { loadConversionTargets } from './targets.js'
import { NoMembershipPlatformError } from './snapshots.js'
import { MAX_PEOPLE_PER_CLASS } from './constants.js'
import {
  GLO, UNI, NONE, ORG, ZONE, TODAY, NOW_MS, PAID_TRIAL_PRODUCT, FREE_TRIAL_PRODUCT, PACK_PRODUCT,
  at, id, studioOf, studios, noPlatformStudio, occurrence, booking, contact, studioRow, un1tClient, un1tTx, un1tBooking, un1tSub,
  un1tProducts, promo, promoClaim, glofoxMembership, planPurchase, makeDb,
} from './sales-brief.test-helpers.js'

const G = {
  member: id(401), paused: id(402), classpass: id(403), paidTrial: id(404), freeTrial: id(405), pack: id(406),
  lapsed: id(407), claimer: id(408), nobody: id(409),
}
const H = {
  member: id(421), classpass: id(422), wellhub: id(423), freeTrial: id(424), paidTrial: id(425), pack: id(426),
  lapsed: id(427),
}
/** At both studios: a paying member of the Glofox studio, on a free trial at the un1t.online one. Flagged at neither. */
const BOTH = id(440)
/** At both studios the other way round: a member of the un1t.online studio, on a trial at the Glofox one. Flagged at neither. */
const BOTH_REVERSED = id(441)

const glofoxRow = (cid, name, over = {}) => contact(cid, name, {
  glofox_membership_status: 'lead', glofox_membership_type: null, trial_credits_remaining: null, gympass_member_id: null,
  last_attended_at: at(-7), glofox_history_synced_at: at(-1), ...over,
})

function world() {
  const contacts = [
    glofoxRow(G.member, 'Mia Member', { glofox_membership_status: 'member', glofox_membership_type: 'time' }),
    glofoxRow(G.paused, 'Paul Paused', { glofox_membership_status: 'member', glofox_membership_type: 'time', glofox_membership_state: 'paused' }),
    glofoxRow(G.classpass, 'Cleo Classpass', { glofox_membership_status: 'classpass_payg', glofox_membership_type: 'payg' }),
    glofoxRow(G.paidTrial, 'Tara Trial', { glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 0 }),
    glofoxRow(G.freeTrial, 'Fionn First', { glofox_membership_status: 'trial', trial_credits_remaining: 2, last_attended_at: null }),
    glofoxRow(G.pack, 'Penny Pack', { glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 2 }),
    glofoxRow(G.lapsed, 'Liam Lapsed', { glofox_membership_status: 'ex_member', glofox_membership_type: 'time' }),
    glofoxRow(G.claimer, 'Orla Openweek'),
    glofoxRow(G.nobody, 'Ned Nothing'),
    contact(H.member, 'Hana Member'), contact(H.classpass, 'Hugo Classpass'), contact(H.wellhub, 'Wim Wellhub'),
    contact(H.freeTrial, 'Freya Final'), contact(H.paidTrial, 'Pia Paid'), contact(H.pack, 'Pavel Pack'),
    contact(H.lapsed, 'Lena Lapsed'),
    glofoxRow(BOTH, 'Bo Both', { glofox_membership_status: 'member', glofox_membership_type: 'time', trial_credits_remaining: 9 }),
    glofoxRow(BOTH_REVERSED, 'Rae Reversed', { glofox_membership_status: 'trial', trial_credits_remaining: 1 }),
  ]
  const atGlo = [...Object.values(G), BOTH, BOTH_REVERSED].map((c) => studioRow(c, GLO))
  const atUni = [
    ...Object.values(H).map((c) => studioRow(c, UNI, {
      membership_status: c === H.member ? 'active' : c === H.lapsed ? 'ended' : null,
    })),
    studioRow(BOTH, UNI),
    studioRow(BOTH_REVERSED, UNI, { membership_status: 'active' }),
  ]
  // The un1t.online trialists the aggregator bookings belong to are on a free trial too:
  // the booking's source alone must keep them off.
  const trialists = [H.classpass, H.wellhub, H.freeTrial, BOTH]
  return {
    contacts,
    contact_studios: [...atGlo, ...atUni],
    class_occurrences: [
      occurrence(GLO, id(451), 'g1', 'HIIT', 6),
      occurrence(GLO, id(452), 'g2', 'Strength', 17),
      occurrence(GLO, id(453), 'g3', 'Empty', 19),
      occurrence(UNI, id(461), 'un1t:h1', 'Run Club', 6),
    ],
    class_bookings: [
      ...Object.values(G).map((c) => booking(GLO, 'g1', c)),
      booking(GLO, 'g1', BOTH), booking(GLO, 'g1', BOTH_REVERSED),
      booking(GLO, 'g1', null),
      // Review Focus 1: the same two people in the evening class as well.
      booking(GLO, 'g2', G.freeTrial), booking(GLO, 'g2', G.member),
      ...Object.values(H).map((c) => booking(UNI, 'un1t:h1', c, {
        source: c === H.classpass ? 'classpass' : c === H.wellhub ? 'wellhub' : 'direct',
      })),
      booking(UNI, 'un1t:h1', BOTH), booking(UNI, 'un1t:h1', BOTH_REVERSED),
      // Two attended classes for the final-class trialist.
      booking(UNI, 'un1t:old1', H.freeTrial, { starts_at: at(-3), status: 'ATTENDED', attended: true }),
      booking(UNI, 'un1t:old2', H.freeTrial, { starts_at: at(-2), status: 'ATTENDED', attended: true }),
    ],
    trial_purchases: [
      { id: id(470), location_id: GLO, contact_id: G.paidTrial, status: 'granted', payment_status: 'paid', granted_at: at(-10), duration_days: 14, product_name: 'Two Week Reset' },
    ],
    corp_promos: [promo(GLO, 'open-week', 'Open Week')],
    // Everyone here claimed the promo and bought nothing: only the first may be flagged for it.
    corp_promo_claims: [G.claimer, G.member, G.paused, G.classpass].map((c) => promoClaim(GLO, c, 'open-week')),
    un1t_products: un1tProducts(),
    un1t_clients: [
      ...trialists.map((c) => un1tClient(c, `u-${c}`, { credit_balance: c === H.freeTrial ? 0 : 2 })),
      un1tClient(H.paidTrial, `u-${H.paidTrial}`, { credit_balance: 6, last_attended_at: at(-2) }),
      un1tClient(H.pack, `u-${H.pack}`, { credit_balance: 1, last_attended_at: at(-2) }),
      un1tClient(H.lapsed, `u-${H.lapsed}`, { last_attended_at: at(-90) }),
      un1tClient(H.member, `u-${H.member}`, { credit_balance: 1 }),
    ],
    un1t_transactions: [
      ...trialists.map((c) => un1tTx(c, `u-${c}`, FREE_TRIAL_PRODUCT, { remote_created_at: at(-4) })),
      un1tTx(H.paidTrial, `u-${H.paidTrial}`, PAID_TRIAL_PRODUCT, { amount_cents: 3900, remote_created_at: at(-12) }),
      un1tTx(H.pack, `u-${H.pack}`, PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-50) }),
      // A member with a low paid pack is still a member.
      un1tTx(H.member, `u-${H.member}`, PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-50) }),
    ],
    un1t_bookings: ['old1', 'old2', 'h1'].map((ev) => un1tBooking(H.freeTrial, `u-${H.freeTrial}`, ev, { remote_created_at: at(-3) })),
    pipelines: [{ id: id(480), location_id: GLO, key: 'acquisition', name: 'New members' }],
    pipeline_stages: [{ id: id(481), pipeline_id: id(480), location_id: GLO, name: 'Trial', slug: 'trial' }],
    deals: [{ id: id(482), title: 'x', contact_id: G.freeTrial, location_id: GLO, status: 'open', pipeline_id: id(480), stage_id: id(481), stage_entered_at: at(-1) }],
    notes: [{ id: id(483), contact_id: G.freeTrial, location_id: GLO, content: 'Wants mornings', created_at: at(-1) }],
  }
}

const targets = (db, studioId, today = TODAY) => loadConversionTargets(db, { studio: studioOf(studioId), today, zone: ZONE, nowMs: NOW_MS })
const labels = (person) => person.reasons.map((r) => r.label)
const named = (cls) => cls.people.map((p) => p.name)

beforeEach(() => {
  vi.clearAllMocks()
  paidTrialProductIdsFor.mockResolvedValue(new Set([PAID_TRIAL_PRODUCT]))
})

describe('loadConversionTargets at a Glofox studio', () => {
  it('lists every class in timetable order with the flagged people in priority order', async () => {
    const out = await targets(makeDb(world()), GLO)
    expect(out).toMatchObject({ date: TODAY, studio: { id: GLO, name: 'Glofox Studio' }, unknown_reads: [] })
    expect(out.classes.map((c) => [c.time_label, c.name, c.booked, c.more])).toEqual([
      ['07:00', 'HIIT', 12, 0], ['18:00', 'Strength', 2, 0], ['20:00', 'Empty', 0, 0],
    ])
    const [hiit, strength, empty] = out.classes
    expect(named(hiit)).toEqual(['Tara Trial', 'Fionn First', 'Penny Pack', 'Orla Openweek', 'Liam Lapsed'])
    const by = Object.fromEntries(hiit.people.map((p) => [p.name, p]))
    expect(labels(by['Tara Trial'])).toEqual(['Final trial class', 'Two Week Reset'])
    expect(labels(by['Fionn First'])).toEqual(['First ever class today', 'Free trial', 'Trial, end date unknown'])
    expect(by['Fionn First'].facts).toEqual(['Classes attended: 0', 'Board: New members / Trial', 'Last note, 14 Jul: Wants mornings'])
    expect(labels(by['Penny Pack'])).toEqual(['Class pack, 2 credits left'])
    expect(labels(by['Orla Openweek'])).toEqual(['Open Week, nothing bought'])
    expect(labels(by['Liam Lapsed'])).toEqual(['Lapsed member, back in the room'])
    // A class with nobody to flag is still there.
    expect(empty.people).toEqual([])
    // Only the plan's keys leave: no rank, no snapshot.
    expect(Object.keys(hiit.people[0]).sort()).toEqual(['alerts', 'contact_id', 'facts', 'name', 'reasons'])
    expect(strength.people).toHaveLength(1)
  })

  it('Review Focus 1: a person in two classes is under both, with the same reasons', async () => {
    const out = await targets(makeDb(world()), GLO)
    const [first, second] = [out.classes[0], out.classes[1]].map((c) => c.people.find((p) => p.contact_id === G.freeTrial))
    expect(second).toEqual(first)
    expect(named(out.classes[1])).toEqual(['Fionn First'])
  })

  it("a person who trialled a year ago and books a drop-in reads as a past trialist, never 'Free trial' or 'Final trial class'", async () => {
    const OLD = id(490)
    const db = makeDb({
      // Glofox's `trial` status is lifetime: no credits, an old contact row, nothing claimed lately.
      contacts: [glofoxRow(OLD, 'Olga Oldtrial', { glofox_membership_status: 'trial', trial_credits_remaining: 0, created_at: at(-365) })],
      contact_studios: [studioRow(OLD, GLO)],
      class_occurrences: [occurrence(GLO, id(451), 'g1', 'HIIT', 6)],
      class_bookings: [booking(GLO, 'g1', OLD)],
    })
    const [cls] = (await targets(db, GLO)).classes
    expect(cls.people.map((p) => [p.name, p.reasons])).toEqual([
      ['Olga Oldtrial', [{ key: 'past_trialist', label: 'Tried a trial before, back in the room' }]],
    ])
  })

  it('Review Focus 3: a member (paused or not, promo claimer or not) and a ClassPass person are never flagged', async () => {
    const out = await targets(makeDb(world()), GLO)
    const flagged = new Set(out.classes.flatMap((c) => c.people.map((p) => p.contact_id)))
    for (const who of [G.member, G.paused, G.classpass, G.nobody, BOTH, BOTH_REVERSED]) expect(flagged.has(who), who).toBe(false)
  })

  it('a paid trial that ended two weeks ago with credits left over: a past trialist, never a free trial or a class pack', async () => {
    const ENDED = id(491)
    const PACKED = id(492)
    const db = makeDb({
      contacts: [
        // Glofox still shows the trial's two unused credits, under its lifetime trial status...
        glofoxRow(ENDED, 'Enda Ended', { glofox_membership_status: 'trial', trial_credits_remaining: 2 }),
        // ...or under the credit plan a class pack would show.
        glofoxRow(PACKED, 'Petra Leftover', { glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 2 }),
      ],
      contact_studios: [studioRow(ENDED, GLO), studioRow(PACKED, GLO)],
      class_occurrences: [occurrence(GLO, id(451), 'g1', 'HIIT', 6)],
      class_bookings: [booking(GLO, 'g1', ENDED), booking(GLO, 'g1', PACKED)],
      trial_purchases: [ENDED, PACKED].map((c, i) => (
        { id: id(470 + i), location_id: GLO, contact_id: c, status: 'granted', payment_status: 'paid', granted_at: at(-28), duration_days: 14, product_name: 'Two Week Reset' }
      )),
    })
    const [cls] = (await targets(db, GLO)).classes
    expect(cls.people.map((p) => [p.name, labels(p), p.facts])).toEqual([
      ['Enda Ended', ['Tried a trial before, back in the room'], ['Two Week Reset ended 1 Jul']],
      ['Petra Leftover', ['Tried a trial before, back in the room'], ['Two Week Reset ended 1 Jul']],
    ])
  })
})

describe('loadConversionTargets at a un1t.online studio', () => {
  it('flags from its own rows, in priority order', async () => {
    const out = await targets(makeDb(world()), UNI)
    expect(out.unknown_reads).toEqual([])
    const [run] = out.classes
    expect(run).toMatchObject({ time_label: '07:00', name: 'Run Club', booked: 9, more: 0 })
    expect(named(run)).toEqual(['Freya Final', 'Pia Paid', 'Pavel Pack', 'Lena Lapsed'])
    const by = Object.fromEntries(run.people.map((p) => [p.name, p]))
    expect(labels(by['Freya Final'])).toEqual(['Final trial class', 'Free trial'])
    expect(by['Freya Final'].facts).toEqual(['Trial: day 5, ends Fri 25 Jul', 'Classes attended: 2'])
    // On a trial with nothing booked after today: the alert a coach acts on.
    expect(by['Freya Final'].alerts).toEqual(['Nothing booked after today'])
    expect(by['Lena Lapsed'].alerts).toEqual([])
    expect(labels(by['Pia Paid'])).toEqual(['Trial ends in 2 days', 'The Trial'])
    expect(labels(by['Pavel Pack'])).toEqual(['Class pack, 1 credit left'])
    expect(labels(by['Lena Lapsed'])).toEqual(['Lapsed member, back in the room'])
  })

  it('a current member of the sister studio is on neither brief, whatever this studio\'s own rows say', async () => {
    const db = makeDb(world())
    const uni = (await targets(db, UNI)).classes[0].people
    const glo = (await targets(db, GLO)).classes[0].people
    // A paying Glofox member, on a free trial with 2 credits at the un1t.online studio.
    expect(uni.some((p) => p.contact_id === BOTH)).toBe(false)
    expect(glo.some((p) => p.contact_id === BOTH)).toBe(false)
    // A member of the un1t.online studio whose Glofox row says trial with a credit.
    expect(uni.some((p) => p.contact_id === BOTH_REVERSED)).toBe(false)
    expect(glo.some((p) => p.contact_id === BOTH_REVERSED)).toBe(false)
  })

  it('Review Focus 2: a person at both studios, a member of neither, is judged by each studio on its own rows', async () => {
    const X = id(495)
    const db = makeDb({
      // 9 Glofox credits on a class pack, and trained at the Glofox studio last week by its contact row.
      contacts: [glofoxRow(X, 'Xena Both', { glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 9 })],
      contact_studios: [studioRow(X, GLO), studioRow(X, UNI)],
      class_occurrences: [occurrence(GLO, id(451), 'g1', 'HIIT', 6), occurrence(UNI, id(461), 'un1t:h1', 'Run Club', 6)],
      class_bookings: [booking(GLO, 'g1', X), booking(UNI, 'un1t:h1', X)],
      un1t_products: un1tProducts(),
      un1t_clients: [un1tClient(X, 'u-x', { credit_balance: 2 })],
      un1t_transactions: [un1tTx(X, 'u-x', FREE_TRIAL_PRODUCT, { remote_created_at: at(-4) })],
    })
    // The un1t.online studio: a free trial with its own 2 credits, never the 9, and no pack.
    const [uni] = (await targets(db, UNI)).classes[0].people
    expect(labels(uni)).toEqual(['First ever class today', 'Free trial'])
    expect(uni.facts).toEqual(['Trial: day 5, ends Fri 25 Jul', 'Classes attended: 0'])
    // The Glofox studio: 9 credits is not a low pack, and nothing of the un1t.online trial shows.
    expect((await targets(db, GLO)).classes[0].people).toEqual([])
  })

  it('first ever class is across the organisation: a class attended at the sister studio makes it a first class at this studio', async () => {
    const X = id(496)
    const db = makeDb({
      contacts: [contact(X, 'Vera Visitor')],
      contact_studios: [studioRow(X, GLO), studioRow(X, UNI)],
      class_occurrences: [occurrence(UNI, id(461), 'un1t:h1', 'Run Club', 6)],
      class_bookings: [booking(UNI, 'un1t:h1', X), booking(GLO, 'old', X, { starts_at: at(-20), attended: true })],
      un1t_products: un1tProducts(),
      un1t_clients: [un1tClient(X, 'u-x', { credit_balance: 2 })],
      un1t_transactions: [un1tTx(X, 'u-x', FREE_TRIAL_PRODUCT, { remote_created_at: at(-4) })],
    })
    const [person] = (await targets(db, UNI)).classes[0].people
    expect(labels(person)).toEqual(['Free trial'])
    expect(person.facts).toEqual(['First class at this studio', 'Trial: day 5, ends Fri 25 Jul', 'Classes attended: 0'])
  })

  it('a member whose subscription is paused is never called a lapsed member', async () => {
    const w = world()
    w.un1t_subscriptions = [un1tSub(H.lapsed, `u-${H.lapsed}`, { status: 'paused' })]
    const flagged = (await targets(makeDb(w), UNI)).classes[0].people.map((p) => p.name)
    expect(flagged).toEqual(['Freya Final', 'Pia Paid', 'Pavel Pack'])
    await expect(targets(makeDb(w, { un1t_subscriptions: { select: { message: 'boom' } } }), UNI)).rejects.toThrow()
  })

  it('Review Focus 3: a member and a ClassPass or Wellhub booking are never flagged, whatever else is true of them', async () => {
    const flagged = new Set((await targets(makeDb(world()), UNI)).classes[0].people.map((p) => p.contact_id))
    for (const who of [H.member, H.classpass, H.wellhub, BOTH, BOTH_REVERSED]) expect(flagged.has(who), who).toBe(false)
  })

  it('an aggregator is judged per booking: the same person booked direct into another class is flagged there', async () => {
    const w = world()
    w.class_occurrences.push(occurrence(UNI, id(462), 'un1t:h2', 'Evening Run', 17))
    w.class_bookings.push(booking(UNI, 'un1t:h2', H.classpass))
    const out = await targets(makeDb(w), UNI)
    expect(out.classes[0].people.some((p) => p.contact_id === H.classpass)).toBe(false)
    expect(out.classes[1].people.map((p) => p.contact_id)).toEqual([H.classpass])
  })

  it('more than the cap in one class: the cap, in order, and the rest counted', async () => {
    const extra = Array.from({ length: MAX_PEOPLE_PER_CLASS + 2 }, (_, i) => id(3000 + i))
    const db = makeDb({
      contacts: extra.map((c, i) => contact(c, `Person ${String(i).padStart(2, '0')}`)),
      contact_studios: extra.map((c) => studioRow(c, UNI, { membership_status: 'ended' })),
      class_occurrences: [occurrence(UNI, id(461), 'un1t:h1', 'Run Club', 6)],
      class_bookings: extra.map((c) => booking(UNI, 'un1t:h1', c)),
    })
    const [cls] = (await targets(db, UNI)).classes
    expect(cls.booked).toBe(MAX_PEOPLE_PER_CLASS + 2)
    expect(cls.more).toBe(2)
    expect(named(cls)).toEqual(Array.from({ length: MAX_PEOPLE_PER_CLASS }, (_, i) => `Person ${String(i).padStart(2, '0')}`))
  })
})

describe('a class pack holder with credits to spare is on no brief (SALESBRIEF.5)', () => {
  it('at a un1t.online studio: a paid pack bought last week and a first ever class today; the same pack run low is still listed', async () => {
    const [SPARE, LOW] = [id(601), id(602)]
    const db = makeDb({
      contacts: [contact(SPARE, 'Posy Prepaid'), contact(LOW, 'Lola Lowpack')],
      contact_studios: [SPARE, LOW].map((c) => studioRow(c, UNI)),
      class_occurrences: [occurrence(UNI, id(461), 'un1t:h1', 'Run Club', 6)],
      class_bookings: [SPARE, LOW].map((c) => booking(UNI, 'un1t:h1', c)),
      un1t_products: un1tProducts(),
      // Neither has attended a class: no last_attended_at, no attended booking anywhere.
      un1t_clients: [un1tClient(SPARE, 'u-spare', { credit_balance: 9 }), un1tClient(LOW, 'u-low', { credit_balance: 2 })],
      un1t_transactions: [
        un1tTx(SPARE, 'u-spare', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-5) }),
        un1tTx(LOW, 'u-low', PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-5) }),
      ],
    })
    const out = await targets(db, UNI)
    expect(out.unknown_reads).toEqual([])
    const [run] = out.classes
    expect(run).toMatchObject({ name: 'Run Club', booked: 2, more: 0 })
    expect(named(run)).toEqual(['Lola Lowpack'])
    expect(labels(run.people[0])).toEqual(['First ever class today', 'Class pack, 2 credits left'])
  })

  it('at a Glofox studio: a credit pack with classes left and a first ever class today; the same pack run low is still listed', async () => {
    const [SPARE, LOW] = [id(611), id(612)]
    const pack = (cid, name, credits) => glofoxRow(cid, name, {
      glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: credits, last_attended_at: null,
    })
    const db = makeDb({
      contacts: [pack(SPARE, 'Gus Twentypack', 24), pack(LOW, 'Lil Lastclass', 2)],
      contact_studios: [SPARE, LOW].map((c) => studioRow(c, GLO)),
      class_occurrences: [occurrence(GLO, id(451), 'g1', 'HIIT', 6)],
      class_bookings: [SPARE, LOW].map((c) => booking(GLO, 'g1', c)),
    })
    const out = await targets(db, GLO)
    expect(out.unknown_reads).toEqual([])
    const [hiit] = out.classes
    expect(hiit).toMatchObject({ name: 'HIIT', booked: 2, more: 0 })
    expect(named(hiit)).toEqual(['Lil Lastclass'])
    expect(labels(hiit.people[0])).toEqual(['First ever class today', 'Class pack, 2 credits left'])
  })
})

describe('loadConversionTargets when a read fails', () => {
  it('Review Focus 5: one platform reader failing still answers, names the read, and its facts read unknown', async () => {
    const out = await targets(makeDb(world(), { whatsapp_conversations: { select: { message: 'boom' } } }), UNI)
    expect(out.unknown_reads).toEqual(['un1t_card_signals'])
    const [run] = out.classes
    // The trial reasons went with the failed read; the pack and the lapsed membership are still read.
    expect(named(run)).toEqual(['Pavel Pack', 'Lena Lapsed'])
    expect(run.people[0].facts).toEqual(['Classes attended: unknown'])
    expect(run.booked).toBe(9)

    const glo = await targets(makeDb(world(), { whatsapp_conversations: { select: { message: 'boom' } } }), GLO)
    expect(glo.unknown_reads).toEqual(['glofox_card_signals'])
    expect(named(glo.classes[0])).toEqual(['Fionn First', 'Penny Pack', 'Orla Openweek', 'Liam Lapsed'])
    expect(labels(glo.classes[0].people[0])).toEqual(['First ever class today'])
  })

  it('throws when the classes, the bookings or the members cannot be read', async () => {
    for (const table of ['class_occurrences', 'class_bookings', 'contact_studios', 'contacts', 'locations']) {
      const err = table === 'class_bookings'
        // Only the roster's read: the card signals read the table too, and that one is survivable.
        ? { select: (q) => (q.filters.some((f) => f.column === 'glofox_event_id') ? { message: 'boom' } : null) }
        : { select: { message: 'boom' } }
      await expect(targets(makeDb(world(), { [table]: err }), GLO), table).rejects.toThrow()
    }
  })

  it('a day with no classes, and a class with nobody booked, read nothing about people', async () => {
    const none = makeDb({})
    const empty = await targets(none, GLO)
    expect(empty.classes).toEqual([])
    // Nobody was booked in lately either: an empty list, which is a known "nobody to chase".
    expect(empty.chase).toEqual({ people: [], more: 0 })
    expect(empty.previous).toBeNull()
    const quiet = makeDb({ class_occurrences: [occurrence(GLO, id(451), 'g1', 'HIIT', 6)] })
    expect((await targets(quiet, GLO)).classes).toEqual([
      { id: id(451), name: 'HIIT', starts_at: at(0, 6), time_label: '07:00', booked: 0, people: [], more: 0 },
    ])
    // The studio's platform is the one read beyond the roster.
    // The recent classes and the recent trial buyers (SALESBRIEF.2), then the studio's platform: nothing about a person.
    expect(quiet.calls.map((c) => c.table).sort()).toEqual(['class_bookings', 'class_occurrences', 'class_occurrences', 'locations', 'trial_purchases'])
  })
})

describe('loadConversionTargets at a studio with no membership platform', () => {
  const bare = { id: NONE, name: 'Bare Studio', organization_id: ORG, timezone: ZONE }
  const at3 = (tables = {}) => loadConversionTargets(
    makeDb({ locations: [...studios(), noPlatformStudio()], ...tables }),
    { studio: bare, today: TODAY, zone: ZONE, nowMs: NOW_MS },
  )

  it('throws NoMembershipPlatformError, with people booked or on an empty day', async () => {
    const X = id(497)
    await expect(at3({
      // A Glofox row that would read as a free trial if this studio were taken for a Glofox one.
      contacts: [glofoxRow(X, 'Gus Glofox', { glofox_membership_status: 'trial', trial_credits_remaining: 2 })],
      contact_studios: [studioRow(X, NONE)],
      class_occurrences: [occurrence(NONE, id(451), 'n1', 'Open Gym', 6)],
      class_bookings: [booking(NONE, 'n1', X)],
    })).rejects.toBeInstanceOf(NoMembershipPlatformError)
    await expect(at3()).rejects.toBeInstanceOf(NoMembershipPlatformError)
  })
})

// TRIALPRODUCTS.3 — the studio's Trial products list, end to end: the chip is the product's own name.
describe('loadConversionTargets with a Trial products list', () => {
  const withList = (studioId, list) => studios().map((st) => (st.id === studioId
    ? { ...st, settings: { ...st.settings, trial_products: list } } : st))
  const MEMBERSHIP = 'mem-intro'

  it('a listed Glofox membership: its buyer is listed under its name while it is live, and is a member again after (Review Focus 1)', async () => {
    const [ON, OVER, MEMBER] = [id(501), id(502), id(503)]
    const member = { glofox_membership_status: 'member', glofox_membership_type: 'time' }
    const db = makeDb({
      locations: withList(GLO, [{ platform: 'glofox', product_id: MEMBERSHIP }]),
      contacts: [glofoxRow(ON, 'Tess Trial', member), glofoxRow(OVER, 'Mia Moved', member), glofoxRow(MEMBER, 'Max Member', member)],
      contact_studios: [ON, OVER, MEMBER].map((c) => studioRow(c, GLO)),
      glofox_memberships: [glofoxMembership(MEMBERSHIP, 'Intro Fortnight', [{ code: 'p1', name: '14 days' }])],
      glofox_plan_purchases: [
        planPurchase(ON, MEMBERSHIP, { started_at: at(-12), first_seen_at: at(-12), expires_at: at(2) }),
        // The trial ran out and a membership that is not on the list was bought.
        planPurchase(OVER, MEMBERSHIP, { started_at: at(-40), first_seen_at: at(-40), expires_at: at(-26) }),
        planPurchase(OVER, 'mem-real', { started_at: at(-26), first_seen_at: at(-26) }),
        planPurchase(MEMBER, 'mem-real', { started_at: at(-200), first_seen_at: at(-200) }),
      ],
      class_occurrences: [occurrence(GLO, id(451), 'g1', 'HIIT', 6)],
      class_bookings: [ON, OVER, MEMBER].map((c) => booking(GLO, 'g1', c)),
    })
    const out = await targets(db, GLO)
    expect(out.unknown_reads).toEqual([])
    const [cls] = out.classes
    expect(cls.booked).toBe(3)
    expect(cls.people.map((p) => [p.name, p.reasons])).toEqual([
      ['Tess Trial', [{ key: 'trial_ending', label: 'Trial ends in 2 days' }, { key: 'trial_paid', label: 'Intro Fortnight' }]],
    ])
  })

  it('a listed un1t.online product: named by its title, with an unknown end said as such', async () => {
    const [A, B] = [id(511), id(512)]
    const extra = [
      { id: id(520), location_id: UNI, un1t_id: 'p-intro', title: 'Intro Offer', type: 'one_time', price_cents: 2500, credits_per_period: 5, raw: { expire_credits_in_days: 30 } },
      { id: id(521), location_id: UNI, un1t_id: 'p-open', title: 'Taster', type: 'one_time', price_cents: 0, credits_per_period: 1, raw: {} },
    ]
    const db = makeDb({
      locations: withList(UNI, [{ platform: 'un1t_online', product_id: 'p-intro', days: 15 }, { platform: 'un1t_online', product_id: 'p-open' }]),
      contacts: [contact(A, 'Ada Intro'), contact(B, 'Ben Taster')],
      contact_studios: [studioRow(A, UNI), studioRow(B, UNI)],
      un1t_products: [...un1tProducts(), ...extra],
      un1t_clients: [un1tClient(A, 'u-a', { credit_balance: 4, last_attended_at: at(-3) }), un1tClient(B, 'u-b', { credit_balance: 1, last_attended_at: at(-3) })],
      un1t_transactions: [
        un1tTx(A, 'u-a', 'p-intro', { amount_cents: 2500, remote_created_at: at(-5) }),
        un1tTx(B, 'u-b', 'p-open', { amount_cents: 0, remote_created_at: at(-5) }),
      ],
      class_occurrences: [occurrence(UNI, id(452), 'un1t:h1', 'Run Club', 6)],
      class_bookings: [booking(UNI, 'un1t:h1', A), booking(UNI, 'un1t:h1', B)],
    })
    const [cls] = (await targets(db, UNI)).classes
    const by = Object.fromEntries(cls.people.map((p) => [p.name, labels(p)]))
    expect(by['Ada Intro']).toEqual(['Intro Offer'])
    expect(by['Ben Taster']).toEqual(['Taster', 'Trial, end date unknown'])
  })

  it('a pack bought after a listed un1t.online trial is a pack: its holder gets the low-credits reason, ended trial or live', async () => {
    const [ENDED, LIVE, ONLY_TRIAL] = [id(531), id(532), id(533)]
    const intro = { id: id(540), location_id: UNI, un1t_id: 'p-intro', title: 'Intro Offer', type: 'one_time', price_cents: 2500, credits_per_period: 5, raw: { expire_credits_in_days: 30 } }
    const pack = (cid, user) => un1tTx(cid, user, PACK_PRODUCT, { amount_cents: 15000, remote_created_at: at(-5) })
    const trial = (cid, user, daysAgo) => un1tTx(cid, user, 'p-intro', { amount_cents: 2500, remote_created_at: at(-daysAgo) })
    const db = makeDb({
      locations: withList(UNI, [{ platform: 'un1t_online', product_id: 'p-intro', days: 15 }]),
      contacts: [contact(ENDED, 'Enda Ended'), contact(LIVE, 'Liv Live'), contact(ONLY_TRIAL, 'Tom Trial')],
      contact_studios: [ENDED, LIVE, ONLY_TRIAL].map((c) => studioRow(c, UNI)),
      un1t_products: [...un1tProducts(), intro],
      un1t_clients: [
        un1tClient(ENDED, 'u-e', { credit_balance: 2, last_attended_at: at(-3) }),
        un1tClient(LIVE, 'u-l', { credit_balance: 2, last_attended_at: at(-3) }),
        un1tClient(ONLY_TRIAL, 'u-t', { credit_balance: 2, last_attended_at: at(-3) }),
      ],
      un1t_transactions: [
        // The 15 days ended 10 days ago; the pack was bought 5 days ago.
        trial(ENDED, 'u-e', 25), pack(ENDED, 'u-e'),
        // The 15 days would still be running; the pack was bought since.
        trial(LIVE, 'u-l', 8), pack(LIVE, 'u-l'),
        // No pack: still on the trial.
        trial(ONLY_TRIAL, 'u-t', 8),
      ],
      class_occurrences: [occurrence(UNI, id(453), 'un1t:h2', 'Run Club', 6)],
      class_bookings: [ENDED, LIVE, ONLY_TRIAL].map((c) => booking(UNI, 'un1t:h2', c)),
    })
    const out = await targets(db, UNI)
    expect(out.unknown_reads).toEqual([])
    const by = Object.fromEntries(out.classes[0].people.map((p) => [p.name, p.reasons.map((r) => r.key)]))
    expect(by['Enda Ended']).toEqual(['pack_low'])
    expect(by['Liv Live']).toEqual(['pack_low'])
    expect(by['Tom Trial']).toEqual(['trial_paid'])
  })
})

describe('chase today and the last brief (SALESBRIEF.2)', () => {
  const C = { trial: id(501), missed: id(502), bookedLater: id(503), member: id(504), buyer: id(505), today: id(506), joined: id(507) }
  const YESTERDAY = '2031-07-14'
  const R1 = id(551)
  const trialRow = (cid, name, over = {}) => glofoxRow(cid, name, {
    glofox_membership_status: 'credit_member', glofox_membership_type: 'num_classes', trial_credits_remaining: 3, ...over,
  })
  const purchase = (n, cid, days) => ({
    id: id(560 + n), location_id: GLO, contact_id: cid, status: 'granted', payment_status: 'paid',
    paid_at: at(days), granted_at: at(days), duration_days: 14, product_name: 'Two Week Reset',
  })
  const chaseWorld = (over = {}) => ({
    contacts: [
      trialRow(C.trial, 'Tess Trial'),
      glofoxRow(C.missed, 'Noel Noshow', { last_attended_at: null }),
      trialRow(C.bookedLater, 'Bea Booked'),
      glofoxRow(C.member, 'Mia Member', { glofox_membership_status: 'member', glofox_membership_type: 'time' }),
      trialRow(C.buyer, 'Bryn Buyer', { last_attended_at: null }),
      trialRow(C.today, 'Tom Today'),
      glofoxRow(C.joined, 'Jo Joined', { glofox_membership_status: 'member', glofox_membership_type: 'time' }),
    ],
    contact_studios: Object.values(C).map((cid) => studioRow(cid, GLO)),
    class_occurrences: [
      occurrence(GLO, R1, 'r1', 'HAUL', 6, { starts_at: at(-1, 6) }),
      occurrence(GLO, id(552), 't1', 'HIIT', 6),
    ],
    class_bookings: [
      booking(GLO, 'r1', C.trial, { starts_at: at(-1, 6), attended: true }),
      booking(GLO, 'r1', C.missed, { starts_at: at(-1, 6) }),
      booking(GLO, 'r1', C.bookedLater, { starts_at: at(-1, 6), attended: true }),
      booking(GLO, 'r1', C.member, { starts_at: at(-1, 6), attended: true }),
      booking(GLO, 'r1', C.today, { starts_at: at(-1, 6), attended: true }),
      booking(GLO, 'r1', C.joined, { starts_at: at(-1, 6), attended: true }),
      booking(GLO, 'later', C.bookedLater, { starts_at: at(2, 6) }),
      booking(GLO, 't1', C.today),
    ],
    trial_purchases: [purchase(1, C.trial, -3), purchase(2, C.bookedLater, -3), purchase(3, C.buyer, -2), purchase(4, C.today, -3)],
    notes: [{ id: id(570), contact_id: C.trial, location_id: GLO, content: 'Loved it', created_at: at(0, 5) }],
    ...over,
  })
  const run = (db, previous = null) => loadConversionTargets(db, { studio: studioOf(GLO), today: TODAY, zone: ZONE, nowMs: NOW_MS, previous })

  it('lists the people not booked in who are on a trial or never came, a missed first class first', async () => {
    const out = await run(makeDb(chaseWorld()))
    expect(out.unknown_reads).toEqual([])
    expect(out.chase.more).toBe(0)
    expect(out.chase.people.map((p) => p.name)).toEqual(['Noel Noshow', 'Bryn Buyer', 'Tess Trial'])
    const by = Object.fromEntries(out.chase.people.map((p) => [p.name, p]))
    expect(by['Noel Noshow'].alerts).toEqual(['Missed first class, Mon 14 Jul', 'Nothing booked'])
    expect(by['Noel Noshow'].facts).toContain('Last class: Mon 14 Jul 07:00 HAUL, missed')
    // Paid for a trial and never booked: seen through the purchase, with no class to speak of.
    expect(labels(by['Bryn Buyer'])).toEqual(['Two Week Reset'])
    expect(by['Bryn Buyer'].alerts).toEqual(['No class attended yet', 'Nothing booked'])
    expect(labels(by['Tess Trial'])).toEqual(['Two Week Reset'])
    expect(by['Tess Trial'].alerts).toEqual(['Nothing booked'])
    expect(by['Tess Trial'].facts.slice(0, 2)).toEqual(['Trial: day 4, ends Sat 26 Jul', 'Last class: Mon 14 Jul 07:00 HAUL, came'])
    // Booked in today: in the room, not on the chase list. Booked later, or a member: on neither.
    expect(out.classes[0].people.map((p) => p.name)).toEqual(['Tom Today'])
    expect(Object.keys(out.chase.people[0]).sort()).toEqual(['alerts', 'contact_id', 'facts', 'name', 'reasons'])
  })

  it('without the recent classes or the later bookings there is no chase list, and the read is named: unknown is never "nobody"', async () => {
    // The recent roster is the read of class_occurrences that ends before today.
    const recentFails = { class_occurrences: { select: (q) => (q.filters.some((f) => f.column === 'starts_at' && f.op === 'lt' && f.value === at(-1, 23)) ? { message: 'boom' } : null) } }
    const noRecent = await run(makeDb(chaseWorld(), recentFails))
    expect(noRecent.chase).toBeNull()
    expect(noRecent.unknown_reads).toContain('recent_bookings')
    expect(noRecent.classes).toHaveLength(1)

    const laterFails = { class_bookings: { select: (q) => (q.filters.some((f) => f.column === 'contact_id') && q.filters.some((f) => f.column === 'starts_at') ? { message: 'boom' } : null) } }
    const noLater = await run(makeDb(chaseWorld(), laterFails))
    expect(noLater.chase).toBeNull()
    expect(noLater.unknown_reads).toContain('later_bookings')
  })

  it('a failed read of the recent trial buyers is named and the list still stands on the bookings', async () => {
    const out = await run(makeDb(chaseWorld(), { trial_purchases: { select: (q) => (q.filters.some((f) => f.column === 'paid_at') ? { message: 'boom' } : null) } }))
    expect(out.unknown_reads).toContain('recent_trial_purchases')
    expect(out.chase.people.map((p) => p.name)).toEqual(['Noel Noshow', 'Tess Trial'])
  })

  it('says what happened to the people of the last brief: came, missed, became a member, a note since', async () => {
    const previous = {
      date: YESTERDAY,
      people: [
        { class_id: R1, contact_id: C.trial }, { class_id: R1, contact_id: C.missed }, { class_id: R1, contact_id: C.joined },
        // The same person flagged in a second class is one person.
        { class_id: id(599), contact_id: C.trial },
      ],
    }
    const out = await run(makeDb(chaseWorld()), previous)
    expect(out.previous).toEqual({
      date: YESTERDAY, flagged: 3, came: 2, missed: 1, unrecorded: 0, joined: 1, noted: 1,
      missed_names: ['Noel Noshow'], no_note_names: ['Noel Noshow'],
    })
  })

  it('reads and names nobody who held no place in the class named: an id from anywhere else is only counted', async () => {
    const OUTSIDER = id(590)
    const w = chaseWorld()
    // A contact of the organisation who was never in that class, and a booking cancelled since.
    w.contacts.push(glofoxRow(OUTSIDER, 'Olga Outsider'))
    w.class_bookings.push(booking(GLO, 'r1', C.buyer, { starts_at: at(-1, 6), status: 'CANCELLED' }))
    const db = makeDb(w)
    const out = await run(db, {
      date: YESTERDAY,
      people: [{ class_id: R1, contact_id: OUTSIDER }, { class_id: R1, contact_id: C.buyer }, { class_id: R1, contact_id: C.missed }],
    })
    expect(out.previous).toMatchObject({ flagged: 3, came: 0, missed: 1, unrecorded: 2, missed_names: ['Noel Noshow'], no_note_names: ['Noel Noshow'] })
    expect(JSON.stringify(out)).not.toContain('Olga')
    // No read about the outsider at all.
    const asked = db.calls.flatMap((c) => c.filters).filter((f) => Array.isArray(f.value)).flatMap((f) => f.value)
    expect(asked).not.toContain(OUTSIDER)
  })

  it('a class with no attendance recorded says "not recorded", never "missed"', async () => {
    const w = chaseWorld()
    w.class_bookings = w.class_bookings.map((b) => ({ ...b, attended: false }))
    const out = await run(makeDb(w), { date: YESTERDAY, people: [{ class_id: R1, contact_id: C.trial }, { class_id: R1, contact_id: C.missed }] })
    expect(out.previous).toMatchObject({ flagged: 2, came: 0, missed: 0, unrecorded: 2, missed_names: [] })
  })

  it('no previous brief asks nothing; one whose classes cannot be read is left out and named', async () => {
    expect((await run(makeDb(chaseWorld()))).previous).toBeNull()
    expect((await run(makeDb(chaseWorld()), { date: YESTERDAY, people: [] })).previous).toBeNull()
    const fails = { class_occurrences: { select: (q) => (q.filters.some((f) => f.column === 'id') ? { message: 'boom' } : null) } }
    const out = await run(makeDb(chaseWorld(), fails), { date: YESTERDAY, people: [{ class_id: R1, contact_id: C.trial }] })
    expect(out.previous).toBeNull()
    expect(out.unknown_reads).toContain('previous_attendance')
    expect(out.classes).toHaveLength(1)
  })
})


describe('member highlights (SALESBRIEF.4)', () => {
  /** The un1t.online member with `n` classes attended at the studio before today. */
  const withAttended = (n, who = H.member) => {
    const w = world()
    for (let i = 1; i <= n; i += 1) {
      w.class_bookings.push(booking(UNI, `un1t:past${i}`, who, { starts_at: at(-i), status: 'ATTENDED', attended: true }))
    }
    return w
  }

  it('a member whose class today is their 10th is highlighted with the class, and stays off the sales list', async () => {
    const out = await targets(makeDb(withAttended(9)), UNI)
    expect(out.highlights).toEqual({
      people: [{ contact_id: H.member, name: 'Hana Member', milestone: 10, class_id: id(461), class_name: 'Run Club', time_label: '07:00' }],
      more: 0,
    })
    expect(out.classes[0].people.some((p) => p.contact_id === H.member)).toBe(false)
    expect(out.unknown_reads).toEqual([])
  })

  it('a member short of or past a milestone, and everyone who is not a member, is not highlighted', async () => {
    for (const n of [8, 10]) expect((await targets(makeDb(withAttended(n)), UNI)).highlights, String(n)).toEqual({ people: [], more: 0 })
    // The final-class trialist with 9 classes behind her: a trialist, never a member highlight.
    const w = withAttended(7, H.freeTrial)
    expect((await targets(makeDb(w), UNI)).highlights).toEqual({ people: [], more: 0 })
  })

  it('classes at the sister studio do not count: the milestone is this studio\'s own', async () => {
    const w = withAttended(8)
    w.class_bookings.push(booking(GLO, 'gpast', H.member, { starts_at: at(-20), status: 'ATTENDED', attended: true }))
    expect((await targets(makeDb(w), UNI)).highlights).toEqual({ people: [], more: 0 })
  })

  it('a Glofox studio has no highlights: its count starts in June 2026, so the answer is null, never nobody', async () => {
    const w = world()
    for (let i = 1; i <= 9; i += 1) w.class_bookings.push(booking(GLO, `gp${i}`, G.member, { starts_at: at(-i), status: 'ATTENDED', attended: true }))
    const out = await targets(makeDb(w), GLO)
    expect(out.highlights).toBeNull()
    expect(out.unknown_reads).toEqual([])
  })

  it('a count that could not be read is null and named, never an empty list', async () => {
    const out = await targets(makeDb(withAttended(9), { whatsapp_conversations: { select: { message: 'boom' } } }), UNI)
    expect(out.highlights).toBeNull()
    expect(out.unknown_reads).toEqual(['un1t_card_signals'])
  })

  it('a day with no classes at a un1t.online studio highlights nobody', async () => {
    const w = world()
    w.class_occurrences = w.class_occurrences.filter((c) => c.location_id !== UNI)
    expect((await targets(makeDb(w), UNI)).highlights).toEqual({ people: [], more: 0 })
  })
})
