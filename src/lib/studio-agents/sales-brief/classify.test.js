// MCPAGENT.3 — the sales brief classifier: one snapshot in, reasons, fact
// lines and a rank out. Pure, so every rule and every exact string is pinned
// here without a database.
import { describe, it, expect } from 'vitest'
import { classifyTarget, classifyChase, compareTargets } from './classify'
import {
  REASON_KEYS, REASON_PRIORITY, TRIAL_ENDING_DAYS, PACK_LOW_MAX_CREDITS, NOTE_MAX_CHARS,
  MAX_PEOPLE_PER_CLASS, CREDITS_UNKNOWN_FACT, CLASSES_ATTENDED_UNKNOWN_FACT, FIRST_CLASS_HERE_FACT, TRIAL_ENDED_FALLBACK_STEM,
  PAID_TRIAL_LEFTOVER_DAYS, LISTED_TRIAL_UNKNOWN_END_DAYS, TRIAL_NAME_MAX_CHARS, TRIAL_PAID_FALLBACK_LABEL,
  TRIAL_FREE_FALLBACK_LABEL, paidTrialEndedFact, reasonLabel,
  NOTHING_BOOKED_AFTER_ALERT, NOTHING_BOOKED_ALERT, NO_CLASS_YET_ALERT, TRIAL_CLASSES_USED_FACT,
  trialLineFact, bookedAfterFact, missedFirstClassAlert, lastClassFact, dayLabel,
} from './constants'

const today = '2026-12-01'

/** A person with nothing to say about them: every test adds only what it tests. */
function snap(over = {}) {
  return {
    contact_id: 'c1',
    name: 'Test Person',
    platform: 'glofox',
    is_member: false,
    is_aggregator: false,
    trial: null,
    has_later_booking: false,
    classes_attended: { count: 0, floor: true },
    never_attended: false,
    pack_credits: null,
    is_pack_holder: false,
    lapsed_member: null,
    past_trialist: false,
    promos: [],
    board: null,
    last_note: null,
    is_member_elsewhere: false,
    first_class_here: false,
    paid_trial_ended: null,
    trial_overrode_member: false,
    ...over,
  }
}

const classify = (over) => classifyTarget(snap(over), { today })
const keys = (result) => result.reasons.map((r) => r.key)
const labels = (result) => result.reasons.map((r) => r.label)
const paid = (over = {}) => ({ kind: 'paid', name: null, ends_on: '2026-12-20', credits_left: 3, started_on: null, source: 'landing_page', ...over })
const free = (over = {}) => ({ kind: 'free', name: null, ends_on: '2026-12-20', credits_left: 3, started_on: null, source: 'platform', ...over })

describe('constants', () => {
  it('holds the thresholds the plan fixes', () => {
    expect(TRIAL_ENDING_DAYS).toBe(3)
    expect(PACK_LOW_MAX_CREDITS).toBe(2)
    expect(NOTE_MAX_CHARS).toBe(140)
    expect(MAX_PEOPLE_PER_CLASS).toBe(15)
    expect(PAID_TRIAL_LEFTOVER_DAYS).toBe(60)
    expect(LISTED_TRIAL_UNKNOWN_END_DAYS).toBe(60)
    expect(TRIAL_NAME_MAX_CHARS).toBe(60)
  })

  it('ranks the reasons in the plan order, each key once', () => {
    expect(REASON_PRIORITY).toEqual([
      'trial_last_class', 'trial_ending', 'first_class', 'trial_paid', 'trial_free',
      'trial_end_unknown', 'pack_low', 'promo_claimer', 'lapsed_member', 'past_trialist',
    ])
    expect(REASON_PRIORITY.at(-1)).toBe(REASON_KEYS.PAST_TRIALIST)
    expect([...REASON_PRIORITY].sort()).toEqual(Object.values(REASON_KEYS).sort())
  })

  it('gives every reason its exact copy', () => {
    expect(reasonLabel('first_class')).toBe('First ever class today')
    expect(TRIAL_PAID_FALLBACK_LABEL).toBe('Paid trial')
    expect(TRIAL_FREE_FALLBACK_LABEL).toBe('Free trial')
    expect(reasonLabel('trial_paid')).toBe('Paid trial')
    expect(reasonLabel('trial_free')).toBe('Free trial')
    expect(reasonLabel('trial_ending', { days: 0 })).toBe('Trial ends today')
    expect(reasonLabel('trial_ending', { days: 1 })).toBe('Trial ends tomorrow')
    expect(reasonLabel('trial_ending', { days: 2 })).toBe('Trial ends in 2 days')
    expect(reasonLabel('trial_ending', { days: 3 })).toBe('Trial ends in 3 days')
    expect(reasonLabel('trial_last_class')).toBe('Final trial class')
    expect(reasonLabel('trial_end_unknown')).toBe('Trial, end date unknown')
    expect(reasonLabel('promo_claimer', { name: 'Open Week' })).toBe('Open Week, nothing bought')
    expect(reasonLabel('pack_low', { credits: 1 })).toBe('Class pack, 1 credit left')
    expect(reasonLabel('pack_low', { credits: 2 })).toBe('Class pack, 2 credits left')
    expect(reasonLabel('lapsed_member')).toBe('Lapsed member, back in the room')
    expect(reasonLabel('past_trialist')).toBe('Tried a trial before, back in the room')
  })

  it('refuses a reason it has no copy for', () => {
    expect(() => reasonLabel('made_up')).toThrow(/no label/)
  })
})

describe("the trial chip is the product's own name", () => {
  it('a named trial reads as its name, paid or free; the key does not change', () => {
    expect(classify({ trial: paid({ name: 'Two Week Reset' }) }).reasons).toEqual([{ key: 'trial_paid', label: 'Two Week Reset' }])
    expect(classify({ trial: free({ name: 'Intro: 3 classes' }) }).reasons).toEqual([{ key: 'trial_free', label: 'Intro: 3 classes' }])
  })

  it('no name, or a blank one, is the fallback for its kind', () => {
    expect(labels(classify({ trial: paid({ name: null }) }))).toEqual(['Paid trial'])
    expect(labels(classify({ trial: paid({ name: '  ' }) }))).toEqual(['Paid trial'])
    expect(labels(classify({ trial: free({ name: undefined }) }))).toEqual(['Free trial'])
  })

  it('the name is put on one line and cut to 60 characters with the cut mark', () => {
    expect(reasonLabel('trial_paid', { name: ' Two\n Week   Reset ' })).toBe('Two Week Reset')
    expect(reasonLabel('trial_paid', { name: 'a'.repeat(60) })).toBe('a'.repeat(60))
    expect(reasonLabel('trial_free', { name: 'a'.repeat(61) })).toBe(`${'a'.repeat(60)}...`)
  })

  it('the other trial reasons keep their own copy beside it', () => {
    const result = classify({ trial: paid({ name: 'Two Week Reset', ends_on: null, credits_left: 0 }) })
    expect(labels(result)).toEqual(['Final trial class', 'Two Week Reset', 'Trial, end date unknown'])
  })
})

describe('classifyTarget: who is never flagged', () => {
  const everything = {
    trial: paid({ ends_on: today, credits_left: 0 }),
    never_attended: true,
    is_pack_holder: true,
    pack_credits: 1,
    lapsed_member: true,
    promos: [{ name: 'Open Week', claimed_at: '2026-11-20T10:00:00Z' }],
  }

  it('returns null for a person with no reason', () => {
    expect(classify()).toBeNull()
  })

  it('returns null for a member, whatever else is true (Review Focus 3)', () => {
    expect(classify({ ...everything, is_member: true })).toBeNull()
  })

  it('returns null for an aggregator visitor, whatever else is true (Review Focus 3)', () => {
    expect(classify({ ...everything, is_aggregator: true })).toBeNull()
  })

  it('returns null for a current member of another studio of the organisation, whatever else is true', () => {
    expect(classify({ ...everything, is_member_elsewhere: true })).toBeNull()
    // Only an exact true excludes: a snapshot without the field is judged on the rest.
    expect(classify({ ...everything, is_member_elsewhere: undefined })).not.toBeNull()
  })

  it('flags the same person once neither is true', () => {
    expect(classify(everything)).not.toBeNull()
  })

  it('needs today as a date string', () => {
    expect(() => classifyTarget(snap(), { today: undefined })).toThrow(/today/)
    expect(() => classifyTarget(snap(), { today: '01/12/2026' })).toThrow(/today/)
  })
})

describe('classifyTarget: trial reasons', () => {
  it('a paid trial is trial_paid', () => {
    const result = classify({ trial: paid() })
    expect(result.reasons).toEqual([{ key: 'trial_paid', label: 'Paid trial' }])
  })

  it('a free trial is trial_free', () => {
    const result = classify({ trial: free() })
    expect(result.reasons).toEqual([{ key: 'trial_free', label: 'Free trial' }])
  })

  it.each([
    ['2026-12-01', 'Trial ends today', 0],
    ['2026-12-02', 'Trial ends tomorrow', 1],
    ['2026-12-03', 'Trial ends in 2 days', 2],
    ['2026-12-04', 'Trial ends in 3 days', 3],
  ])('a trial ending on %s reads "%s"', (endsOn, label, days) => {
    const result = classify({ trial: paid({ ends_on: endsOn }) })
    expect(result.reasons).toEqual([
      { key: 'trial_ending', label },
      { key: 'trial_paid', label: 'Paid trial' },
    ])
    expect(result.rank).toEqual([REASON_PRIORITY.indexOf('trial_ending'), days])
  })

  it('a trial ending in four days is not ending yet', () => {
    expect(keys(classify({ trial: paid({ ends_on: '2026-12-05' }) }))).toEqual(['trial_paid'])
  })

  it('counts days across a month and a year end on date strings', () => {
    const result = classifyTarget(snap({ trial: free({ ends_on: '2027-01-02' }) }), { today: '2026-12-31' })
    expect(labels(result)).toEqual(['Trial ends in 2 days', 'Free trial'])
  })

  it('a trial that ended yesterday gives no trial reason at all', () => {
    expect(classify({ trial: paid({ ends_on: '2026-11-30', credits_left: 0 }) })).toBeNull()
    const withPromo = classify({
      trial: paid({ ends_on: '2026-11-30', credits_left: 0 }),
      promos: [{ name: 'Open Week', claimed_at: '2026-11-20T10:00:00Z' }],
    })
    expect(keys(withPromo)).toEqual(['promo_claimer'])
  })

  it('a trial with no end date is trial_end_unknown beside its kind', () => {
    const result = classify({ trial: free({ ends_on: null }) })
    expect(result.reasons).toEqual([
      { key: 'trial_free', label: 'Free trial' },
      { key: 'trial_end_unknown', label: 'Trial, end date unknown' },
    ])
    expect(keys(result)).not.toContain('trial_ending')
  })

  it('zero trial credits and no later booking is the final trial class', () => {
    const result = classify({ trial: paid({ credits_left: 0 }), has_later_booking: false })
    expect(result.reasons).toEqual([
      { key: 'trial_last_class', label: 'Final trial class' },
      { key: 'trial_paid', label: 'Paid trial' },
    ])
    expect(result.rank).toEqual([0, 0])
  })

  it('one credit left is not the final class: credits are taken at booking', () => {
    expect(keys(classify({ trial: paid({ credits_left: 1 }) }))).toEqual(['trial_paid'])
  })

  it('a later booking means today is not the final class', () => {
    expect(keys(classify({ trial: paid({ credits_left: 0 }), has_later_booking: true }))).toEqual(['trial_paid'])
  })

  it('unknown trial credits never make a final class', () => {
    expect(keys(classify({ trial: paid({ credits_left: null }) }))).toEqual(['trial_paid'])
  })

  it('an unknown later booking never makes a final class', () => {
    expect(keys(classify({ trial: paid({ credits_left: 0 }), has_later_booking: null }))).toEqual(['trial_paid'])
  })

  it('lists every trial reason in priority order', () => {
    const result = classify({ trial: free({ ends_on: today, credits_left: 0 }), never_attended: true })
    expect(keys(result)).toEqual(['trial_last_class', 'trial_ending', 'first_class', 'trial_free'])
  })
})

describe('classifyTarget: first class', () => {
  it('needs never_attended to be exactly true', () => {
    expect(classify({ never_attended: true }).reasons).toEqual([
      { key: 'first_class', label: 'First ever class today' },
    ])
    expect(classify({ never_attended: false })).toBeNull()
    expect(classify({ never_attended: null })).toBeNull()
  })
})

describe('classifyTarget: class packs', () => {
  it.each([
    [1, 'Class pack, 1 credit left'],
    [2, 'Class pack, 2 credits left'],
  ])('a pack with %i left reads "%s"', (credits, label) => {
    const result = classify({ is_pack_holder: true, pack_credits: credits })
    expect(result.reasons).toEqual([{ key: 'pack_low', label }])
    expect(result.rank).toEqual([REASON_PRIORITY.indexOf('pack_low'), credits])
  })

  it('a pack with 3 or 0 left is not low', () => {
    expect(classify({ is_pack_holder: true, pack_credits: 3 })).toBeNull()
    expect(classify({ is_pack_holder: true, pack_credits: 0 })).toBeNull()
  })

  it('credits on a person who holds no pack are not a pack', () => {
    expect(classify({ is_pack_holder: false, pack_credits: 1 })).toBeNull()
  })

  it('a paid trial is never a pack', () => {
    expect(keys(classify({ trial: paid(), is_pack_holder: true, pack_credits: 1 }))).toEqual(['trial_paid'])
  })

  it('a trial that is over no longer hides the pack', () => {
    const result = classify({ trial: paid({ ends_on: '2026-11-30' }), is_pack_holder: true, pack_credits: 2 })
    expect(keys(result)).toEqual(['pack_low'])
  })

  it('unknown credits give the fact and no reason', () => {
    expect(classify({ is_pack_holder: true, pack_credits: null })).toBeNull()
    const result = classify({ is_pack_holder: true, pack_credits: null, never_attended: true })
    expect(keys(result)).toEqual(['first_class'])
    expect(result.facts).toContain('Credits: unknown')
    expect(CREDITS_UNKNOWN_FACT).toBe('Credits: unknown')
  })

  it('known credits never read unknown', () => {
    expect(classify({ is_pack_holder: true, pack_credits: 2 }).facts).not.toContain(CREDITS_UNKNOWN_FACT)
    expect(classify({ never_attended: true }).facts).not.toContain(CREDITS_UNKNOWN_FACT)
  })
})

describe('classifyTarget: lapsed members', () => {
  it('a past trialist needs past_trialist to be exactly true, no live trial and a known non-member', () => {
    expect(classify({ past_trialist: true })).toEqual({
      reasons: [{ key: 'past_trialist', label: 'Tried a trial before, back in the room' }],
      alerts: [],
      facts: [],
      rank: [REASON_PRIORITY.indexOf('past_trialist'), 0],
    })
    expect(classify({ past_trialist: null })).toBeNull()
    expect(classify({ past_trialist: false })).toBeNull()
    expect(classify({ past_trialist: undefined })).toBeNull()
    expect(classify({ past_trialist: true, is_member: true })).toBeNull()
    expect(classify({ past_trialist: true, is_member: null })).toBeNull()
    // On a trial today: the trial is the description.
    expect(keys(classify({ past_trialist: true, trial: free() }))).toEqual(['trial_free'])
    expect(keys(classify({ past_trialist: true, trial: paid() }))).toEqual(['trial_paid'])
    // A trial whose last day has passed is not live, so the past trial is the reason.
    expect(keys(classify({ past_trialist: true, trial: free({ ends_on: '2026-11-20' }) }))).toEqual(['past_trialist'])
  })

  it('a lapsed member is never also called a past trialist; other reasons sit beside it, ranked above', () => {
    expect(keys(classify({ past_trialist: true, lapsed_member: true }))).toEqual(['lapsed_member'])
    const withPack = classify({ past_trialist: true, is_pack_holder: true, pack_credits: 1, promos: [{ name: 'Open Week', claimed_at: 'x' }] })
    // SALESBRIEF.2: a pack holder is a customer, described by their pack, never as a past trialist.
    expect(keys(withPack)).toEqual(['pack_low', 'promo_claimer'])
    expect(withPack.rank).toEqual([REASON_PRIORITY.indexOf('pack_low'), 1])
  })

  it('needs lapsed_member to be exactly true', () => {
    expect(classify({ lapsed_member: true }).reasons).toEqual([
      { key: 'lapsed_member', label: 'Lapsed member, back in the room' },
    ])
    expect(classify({ lapsed_member: null })).toBeNull()
    expect(classify({ lapsed_member: false })).toBeNull()
  })

  it('an unknown membership never makes a lapsed member', () => {
    expect(classify({ lapsed_member: true, is_member: null })).toBeNull()
  })
})

describe('classifyTarget: promo claimers', () => {
  it('each promo gives one reason with its own name', () => {
    const result = classify({
      promos: [
        { name: 'Open Week', claimed_at: '2026-11-20T10:00:00Z' },
        { name: 'Spring Kickstart 2027', claimed_at: '2026-11-25T10:00:00Z' },
      ],
    })
    expect(result.reasons).toEqual([
      { key: 'promo_claimer', label: 'Open Week, nothing bought' },
      { key: 'promo_claimer', label: 'Spring Kickstart 2027, nothing bought' },
    ])
    expect(result.rank).toEqual([REASON_PRIORITY.indexOf('promo_claimer'), 0])
  })

  it('cleans the name and falls back when it is empty', () => {
    const result = classify({
      promos: [
        { name: '  Open\nWeek \r\n 2026 ', claimed_at: '2026-11-20T10:00:00Z' },
        { name: ' \n ', claimed_at: '2026-11-21T10:00:00Z' },
        { name: null, claimed_at: '2026-11-22T10:00:00Z' },
      ],
    })
    expect(labels(result)).toEqual([
      'Open Week 2026, nothing bought', 'Promo, nothing bought', 'Promo, nothing bought',
    ])
  })

  it('no promos, or a missing list, is no reason', () => {
    expect(classify({ promos: [] })).toBeNull()
    expect(classify({ promos: undefined })).toBeNull()
  })
})

describe('classifyTarget: fact lines', () => {
  const flagged = (over) => classify({ never_attended: true, ...over })

  it('an exact count', () => {
    expect(flagged({ classes_attended: { count: 7, floor: false } }).facts).toEqual(['Classes attended: 7'])
    expect(flagged({ classes_attended: { count: 0, floor: false } }).facts).toEqual(['Classes attended: 0'])
  })

  it('a floor reads at least, since June 2026', () => {
    expect(flagged({ classes_attended: { count: 4, floor: true } }).facts)
      .toEqual(['Classes attended: at least 4 since June 2026'])
  })

  it('a floor of zero says nothing', () => {
    expect(flagged({ classes_attended: { count: 0, floor: true } }).facts).toEqual([])
  })

  it('an unknown count reads unknown, never zero', () => {
    expect(flagged({ classes_attended: { count: null, floor: false } }).facts).toEqual(['Classes attended: unknown'])
    expect(flagged({ classes_attended: { count: null, floor: true } }).facts).toEqual(['Classes attended: unknown'])
    expect(flagged({ classes_attended: null }).facts).toEqual([CLASSES_ATTENDED_UNKNOWN_FACT])
  })

  it('the board line', () => {
    expect(flagged({ board: { pipeline: '€39 Trial', stage: '1st Class' } }).facts)
      .toEqual(['Board: €39 Trial / 1st Class'])
    expect(flagged({ board: { pipeline: 'Sales', stage: '' } }).facts).toEqual([])
  })

  it('the last note line, dated from the ISO date part', () => {
    expect(flagged({ last_note: { at: '2026-11-28T23:30:00Z', text: 'Asked about mornings' } }).facts)
      .toEqual(['Last note, 28 Nov: Asked about mornings'])
    expect(flagged({ last_note: { at: '2026-06-05', text: 'Call back' } }).facts)
      .toEqual(['Last note, 5 Jun: Call back'])
  })

  it('puts a note on one line', () => {
    expect(flagged({ last_note: { at: '2026-11-28T09:00:00Z', text: ' Knee injury.\n\nWants   6am\tclasses ' } }).facts)
      .toEqual(['Last note, 28 Nov: Knee injury. Wants 6am classes'])
  })

  it('cuts a long note to 140 characters with three dots', () => {
    const exact = 'a'.repeat(NOTE_MAX_CHARS)
    expect(flagged({ last_note: { at: '2026-11-28T09:00:00Z', text: exact } }).facts)
      .toEqual([`Last note, 28 Nov: ${exact}`])
    expect(flagged({ last_note: { at: '2026-11-28T09:00:00Z', text: `${exact}b` } }).facts)
      .toEqual([`Last note, 28 Nov: ${exact}...`])
  })

  it('an empty note says nothing', () => {
    expect(flagged({ last_note: { at: '2026-11-28T09:00:00Z', text: ' \n ' } }).facts).toEqual([])
  })

  it('first class at this studio: the exact line, first among the facts, and no first ever class', () => {
    expect(FIRST_CLASS_HERE_FACT).toBe('First class at this studio')
    const result = classify({
      never_attended: false, first_class_here: true, lapsed_member: true,
      classes_attended: { count: 0, floor: false }, board: { pipeline: 'Sales', stage: 'New' },
    })
    expect(keys(result)).toEqual(['lapsed_member'])
    expect(result.facts).toEqual(['First class at this studio', 'Classes attended: 0', 'Board: Sales / New'])
    // The line is a fact, never a reason: with nothing else to say the person is not flagged.
    expect(classify({ never_attended: false, first_class_here: true })).toBeNull()
  })

  it('an ended paid trial: the exact line with the day it ended, after the first class line', () => {
    expect(TRIAL_ENDED_FALLBACK_STEM).toBe('Trial ended')
    expect(paidTrialEndedFact({ name: 'Two Week Reset', on: '2026-11-05' })).toBe('Two Week Reset ended 5 Nov')
    expect(paidTrialEndedFact({ name: null, on: '2026-11-05' })).toBe('Trial ended 5 Nov')
    expect(paidTrialEndedFact({ name: '   ', on: '2026-11-05' })).toBe('Trial ended 5 Nov')
    expect(paidTrialEndedFact({ name: `${'n'.repeat(70)}`, on: '2026-11-05' })).toBe(`${'n'.repeat(60)}... ended 5 Nov`)
    expect(paidTrialEndedFact(null)).toBeNull()
    expect(paidTrialEndedFact({ name: 'Two Week Reset', on: 'soon' })).toBeNull()
    const result = classify({ past_trialist: true, paid_trial_ended: { name: 'Two Week Reset', on: '2026-11-05' }, first_class_here: true, pack_credits: 2 })
    expect(labels(result)).toEqual(['Tried a trial before, back in the room'])
    expect(result.facts).toEqual(['First class at this studio', 'Two Week Reset ended 5 Nov'])
  })

  it('keeps the fixed order: classes, credits, board, note', () => {
    const result = flagged({
      classes_attended: { count: null, floor: true },
      is_pack_holder: true,
      pack_credits: null,
      board: { pipeline: 'Class Packs', stage: 'Active' },
      last_note: { at: '2026-11-28T09:00:00Z', text: 'Likes Saturdays' },
    })
    expect(result.facts).toEqual([
      'Classes attended: unknown',
      'Credits: unknown',
      'Board: Class Packs / Active',
      'Last note, 28 Nov: Likes Saturdays',
    ])
  })
})

describe('unknown never becomes a positive reason', () => {
  it('a person whose every fact is unknown is not flagged', () => {
    expect(classify({
      never_attended: null,
      lapsed_member: null,
      is_pack_holder: true,
      pack_credits: null,
      classes_attended: { count: null, floor: false },
    })).toBeNull()
  })
})

describe('SALESBRIEF.2: a pack holder and a converted trialist are customers, not leads', () => {
  it('a pack holder with credits to spare has no reason, whatever trial they once took', () => {
    expect(classify({ past_trialist: true, is_pack_holder: true, pack_credits: 26 })).toBeNull()
    expect(classify({ past_trialist: true, is_pack_holder: true, pack_credits: null })).toBeNull()
    // Not a pack holder, or unknown: the past trial still stands.
    expect(keys(classify({ past_trialist: true, is_pack_holder: false }))).toEqual(['past_trialist'])
    expect(keys(classify({ past_trialist: true, is_pack_holder: null }))).toEqual(['past_trialist'])
  })

  it('a pack bought since the trial began ends the trial as a description', () => {
    const converted = { on: '2026-11-30' }
    expect(classify({ trial: paid(), converted })).toBeNull()
    expect(classify({ trial: free({ ends_on: '2026-12-02', credits_left: 0 }), converted, past_trialist: true })).toBeNull()
    // The pack they bought describes them once it runs low.
    expect(keys(classify({ trial: paid(), converted, is_pack_holder: true, pack_credits: 2 }))).toEqual(['pack_low'])
    // Not converted (null) is the trial as before.
    expect(keys(classify({ trial: paid(), converted: null }))).toEqual(['trial_paid'])
  })
})

describe('SALESBRIEF.5: a pack holder with credits to spare is left off the brief', () => {
  const promos = [{ name: 'Open Week', claimed_at: '2026-11-20T10:00:00Z' }]
  /** Bought a pack, with most of it still to use. */
  const holder = { is_pack_holder: true, pack_credits: 19 }

  it('is not listed at their first ever class: they have bought, so there is no sale to ask for', () => {
    expect(classify({ ...holder, never_attended: true })).toBeNull()
  })

  it('is not listed as a lapsed member or a promo claimer either, alone or all at once', () => {
    expect(classify({ ...holder, lapsed_member: true })).toBeNull()
    expect(classify({ ...holder, promos })).toBeNull()
    expect(classify({ ...holder, never_attended: true, lapsed_member: true, promos, past_trialist: true })).toBeNull()
  })

  it('"to spare" starts above the low-pack line: 3 credits is off the brief, 2 or 1 is on it with every chip', () => {
    expect(classify({ is_pack_holder: true, pack_credits: 3, never_attended: true })).toBeNull()
    expect(keys(classify({ is_pack_holder: true, pack_credits: 2, never_attended: true }))).toEqual(['first_class', 'pack_low'])
    expect(keys(classify({ is_pack_holder: true, pack_credits: 1, lapsed_member: true }))).toEqual(['pack_low', 'lapsed_member'])
  })

  it('credits that could not be read are not "to spare": the person stays and the card says unknown', () => {
    const result = classify({ is_pack_holder: true, pack_credits: null, lapsed_member: true, promos })
    expect(keys(result)).toEqual(['promo_claimer', 'lapsed_member'])
    expect(result.facts).toContain(CREDITS_UNKNOWN_FACT)
  })

  it('needs the pack to be known: credits on a person who holds no pack, or may not, take nobody off', () => {
    expect(keys(classify({ is_pack_holder: false, pack_credits: 19, never_attended: true }))).toEqual(['first_class'])
    expect(keys(classify({ is_pack_holder: null, pack_credits: 19, never_attended: true }))).toEqual(['first_class'])
  })

  it('a person on a trial today is judged by the trial, whatever credits it shows: a paid trial is never a pack', () => {
    expect(keys(classify({ ...holder, trial: paid(), never_attended: true }))).toEqual(['first_class', 'trial_paid'])
    expect(keys(classify({ ...holder, trial: free() }))).toEqual(['trial_free'])
  })

  it('a trial that is over, or ended by a pack bought since, no longer keeps the pack holder on', () => {
    expect(classify({ ...holder, trial: paid({ ends_on: '2026-11-30' }), never_attended: true })).toBeNull()
    expect(classify({ ...holder, trial: paid(), converted: { on: '2026-11-30' }, never_attended: true })).toBeNull()
  })
})

describe('SALESBRIEF.2: the trial line, later bookings and alerts', () => {
  it('the trial line opens the facts: the day of the trial and its last day', () => {
    const result = classify({ trial: paid({ started_on: '2026-11-21', ends_on: '2026-12-04' }), classes_attended: { count: 2, floor: false } })
    expect(result.facts[0]).toBe('Trial: day 11, ends Fri 4 Dec')
    expect(trialLineFact({ started_on: '2026-12-01', ends_on: '2026-12-14' }, today)).toBe('Trial: day 1, ends Mon 14 Dec')
  })

  it('either half alone when the other is unknown, and nothing when neither is known', () => {
    expect(trialLineFact({ started_on: null, ends_on: '2026-12-04' }, today)).toBe('Trial: ends Fri 4 Dec')
    expect(trialLineFact({ started_on: '2026-11-28', ends_on: null }, today)).toBe('Trial: day 4')
    expect(trialLineFact({ started_on: null, ends_on: null }, today)).toBeNull()
    expect(trialLineFact(null, today)).toBeNull()
    // A start after today or a date that is not one is left out, never guessed.
    expect(trialLineFact({ started_on: '2026-12-05', ends_on: 'soon' }, today)).toBeNull()
    expect(trialLineFact({ started_on: '2026-02-31', ends_on: '2026-12-04' }, today)).toBe('Trial: ends Fri 4 Dec')
  })

  it('a trial that is over, or a person not on one, has no trial line', () => {
    const over = classify({ past_trialist: true, trial: free({ started_on: '2026-11-01', ends_on: '2026-11-20' }) })
    expect(over.facts.some((line) => line.startsWith('Trial: '))).toBe(false)
  })

  it('says how many classes are booked after today, only when there are some', () => {
    expect(bookedAfterFact(1)).toBe('Booked after today: 1 class')
    expect(bookedAfterFact(4)).toBe('Booked after today: 4 classes')
    for (const none of [0, null, undefined, -1, 1.5, '2']) expect(bookedAfterFact(none)).toBeNull()
    const result = classify({ trial: paid(), has_later_booking: true, later_bookings: 4 })
    expect(result.facts).toContain('Booked after today: 4 classes')
    expect(result.alerts).toEqual([])
  })

  it('alerts that nothing is booked after today for a person on a trial or at a first class, on a known zero only', () => {
    expect(classify({ trial: paid(), later_bookings: 0 }).alerts).toEqual([NOTHING_BOOKED_AFTER_ALERT])
    expect(classify({ never_attended: true, has_later_booking: false }).alerts).toEqual([NOTHING_BOOKED_AFTER_ALERT])
    // Unknown is never "nothing".
    expect(classify({ trial: paid(), has_later_booking: null }).alerts).toEqual([])
    expect(classify({ trial: paid(), has_later_booking: true }).alerts).toEqual([])
    // Not for a lapsed member or a low pack: on everyone it is noise.
    expect(classify({ lapsed_member: true }).alerts).toEqual([])
    expect(classify({ is_pack_holder: true, pack_credits: 1 }).alerts).toEqual([])
    expect(NOTHING_BOOKED_AFTER_ALERT).toBe('Nothing booked after today')
  })
})

describe('classifyChase (SALESBRIEF.2)', () => {
  const chase = (over, options = {}) => classifyChase(snap(over), { today, ...options })
  const onTrial = { trial: paid({ name: '14 Day Reset', started_on: '2026-11-28', ends_on: '2026-12-11' }), classes_attended: { count: 2, floor: false } }

  it('a person on a trial with nothing booked is worth a message', () => {
    const result = chase(onTrial, { last: { date: '2026-11-30', time_label: '07:00', name: 'HAUL', outcome: 'came' } })
    expect(result.reasons).toEqual([{ key: 'trial_paid', label: '14 Day Reset' }])
    expect(result.alerts).toEqual([NOTHING_BOOKED_ALERT])
    expect(result.facts).toEqual(['Trial: day 4, ends Fri 11 Dec', 'Last class: Mon 30 Nov 07:00 HAUL, came', 'Classes attended: 2'])
  })

  it('needs a known nothing booked: a later booking, or an unread answer, is nobody to chase', () => {
    expect(chase({ ...onTrial, has_later_booking: true })).toBeNull()
    expect(chase({ ...onTrial, has_later_booking: null })).toBeNull()
    expect(chase({ ...onTrial, has_later_booking: undefined })).toBeNull()
  })

  it('a person who booked and has never attended is worth a message; a missed first class says so and goes first', () => {
    const missed = chase(
      { never_attended: true, promos: [{ name: 'Open Week', claimed_at: 'x' }] },
      { last: { date: '2026-11-30', time_label: '07:00', name: 'HAUL', outcome: 'missed' } },
    )
    // "First ever class today" is about a class today: they have none.
    expect(missed.reasons).toEqual([{ key: 'promo_claimer', label: 'Open Week, nothing bought' }])
    expect(missed.alerts).toEqual(['Missed first class, Mon 30 Nov', NOTHING_BOOKED_ALERT])
    expect(missed.facts).toContain('Last class: Mon 30 Nov 07:00 HAUL, missed')
    expect(missed.rank[0]).toBe(0)

    // Attendance not recorded: no claim that they missed it.
    const unrecorded = chase({ never_attended: true }, { last: { date: '2026-11-30', time_label: '07:00', name: 'HAUL', outcome: null } })
    expect(unrecorded.alerts).toEqual([NO_CLASS_YET_ALERT, NOTHING_BOOKED_ALERT])
    expect(unrecorded.facts).toContain('Last class: Mon 30 Nov 07:00 HAUL')
    expect(unrecorded.reasons).toEqual([])
    expect(unrecorded.rank[0]).toBe(1)
    expect(compareTargets({ name: 'A', rank: unrecorded.rank }, { name: 'B', rank: missed.rank })).toBeGreaterThan(0)
  })

  it('never a member, a sister-studio member, an aggregator visitor, a pack holder with credits, or someone the brief has no reason for', () => {
    expect(chase({ ...onTrial, is_member: true })).toBeNull()
    expect(chase({ ...onTrial, is_member_elsewhere: true })).toBeNull()
    expect(chase({ ...onTrial, is_aggregator: true })).toBeNull()
    expect(chase({ ...onTrial, converted: { on: '2026-11-30' } })).toBeNull()
    expect(chase({})).toBeNull()
    expect(classifyChase(null, { today })).toBeNull()
  })

  it('a lapsed member, a past trialist or a low pack who has attended is not chased: the section is for trials and no-shows', () => {
    expect(chase({ lapsed_member: true })).toBeNull()
    expect(chase({ past_trialist: true })).toBeNull()
    expect(chase({ is_pack_holder: true, pack_credits: 1 })).toBeNull()
    // never_attended must be exactly true.
    expect(chase({ promos: [{ name: 'Open Week', claimed_at: 'x' }], never_attended: null })).toBeNull()
  })

  it('SALESBRIEF.5: a pack holder with credits to spare who has never come is not chased; a low pack still is', () => {
    const missed = { last: { date: '2026-11-30', time_label: '07:00', name: 'HAUL', outcome: 'missed' } }
    expect(chase({ is_pack_holder: true, pack_credits: 19, never_attended: true }, missed)).toBeNull()
    const low = chase({ is_pack_holder: true, pack_credits: 2, never_attended: true }, missed)
    expect(low.reasons).toEqual([{ key: 'pack_low', label: 'Class pack, 2 credits left' }])
    expect(low.alerts).toEqual(['Missed first class, Mon 30 Nov', 'Nothing booked'])
  })

  it('says when the trial\'s classes are used up, and drops "Final trial class" (there is no class today)', () => {
    const result = chase({ trial: free({ credits_left: 0, started_on: '2026-11-25', ends_on: '2026-12-02' }) })
    expect(result.reasons.map((r) => r.key)).toEqual(['trial_ending', 'trial_free'])
    expect(result.facts).toEqual(['Trial: day 7, ends Wed 2 Dec', TRIAL_CLASSES_USED_FACT])
    // Nearest trial end first among people on a trial.
    const later = chase({ trial: free({ started_on: '2026-11-25', ends_on: '2026-12-04' }) })
    expect(compareTargets({ name: 'A', rank: result.rank }, { name: 'B', rank: later.rank })).toBeLessThan(0)
  })

  it('the copy', () => {
    expect(missedFirstClassAlert('2026-12-01')).toBe('Missed first class, Tue 1 Dec')
    expect(missedFirstClassAlert('nope')).toBe('Missed first class')
    expect(lastClassFact({ date: '2026-12-01', time_label: '07:00', name: 'HAUL', outcome: 'came' })).toBe('Last class: Tue 1 Dec 07:00 HAUL, came')
    expect(lastClassFact({ date: '2026-12-01', time_label: null, name: null, outcome: 'other' })).toBe('Last class: Tue 1 Dec')
    expect(lastClassFact({ date: null })).toBeNull()
    expect(lastClassFact(null)).toBeNull()
    expect(dayLabel('2026-12-04')).toBe('Fri 4 Dec')
    expect(dayLabel('2026-13-04')).toBeNull()
    for (const line of [NOTHING_BOOKED_AFTER_ALERT, NOTHING_BOOKED_ALERT, NO_CLASS_YET_ALERT, TRIAL_CLASSES_USED_FACT,
      missedFirstClassAlert('2026-12-01'), trialLineFact({ started_on: '2026-11-28', ends_on: '2026-12-04' }, today), bookedAfterFact(2)]) {
      expect(line).not.toMatch(/[–—]/)
    }
  })
})

describe('no em dash in any copy', () => {
  it('holds for every reason and fact line', () => {
    const result = classify({
      trial: free({ ends_on: null, credits_left: 0 }),
      never_attended: true,
      lapsed_member: true,
      promos: [{ name: 'Open Week', claimed_at: '2026-11-20T10:00:00Z' }],
      classes_attended: { count: 3, floor: true },
      board: { pipeline: 'Free Trial', stage: 'Booked' },
      last_note: { at: '2026-11-28T09:00:00Z', text: 'x'.repeat(200) },
    })
    const copy = [...labels(result), ...result.facts,
      reasonLabel('pack_low', { credits: 1 }), reasonLabel('trial_ending', { days: 2 }), CREDITS_UNKNOWN_FACT,
      FIRST_CLASS_HERE_FACT, paidTrialEndedFact({ name: 'Two Week Reset', on: '2026-11-05' }), paidTrialEndedFact({ name: null, on: '2026-11-05' }),
      reasonLabel('trial_paid'), reasonLabel('trial_free'), reasonLabel('trial_paid', { name: 'x'.repeat(80) })]
    for (const line of copy) expect(line).not.toMatch(/[–—]/)
  })
})

describe('compareTargets', () => {
  const person = (name, over) => ({ name, rank: classify(over).rank })

  it('orders mixed people by the plan priority, nearest and fewest first, then by name', () => {
    const promo = [{ name: 'Open Week', claimed_at: '2026-11-20T10:00:00Z' }]
    const people = [
      person('Lapsed', { lapsed_member: true }),
      person('Promo', { promos: promo }),
      person('Pack two', { is_pack_holder: true, pack_credits: 2 }),
      person('Pack one', { is_pack_holder: true, pack_credits: 1 }),
      person('End unknown', { trial: free({ ends_on: null }) }),
      person('Free trial', { trial: free() }),
      person('Zed paid', { trial: paid() }),
      person('Amy paid', { trial: paid() }),
      person('First class', { never_attended: true }),
      person('Ends in three', { trial: paid({ ends_on: '2026-12-04' }) }),
      person('Ends today', { trial: free({ ends_on: today }) }),
      person('Final class', { trial: paid({ credits_left: 0 }) }),
    ]
    expect([...people].sort(compareTargets).map((p) => p.name)).toEqual([
      'Final class', 'Ends today', 'Ends in three', 'First class', 'Amy paid', 'Zed paid',
      'End unknown', 'Free trial', 'Pack one', 'Pack two', 'Promo', 'Lapsed',
    ])
  })

  it('a trial with no end date ranks by its kind: the kind reason is always there and ranks higher', () => {
    expect(classify({ trial: free({ ends_on: null }) }).rank).toEqual([REASON_PRIORITY.indexOf('trial_free'), 0])
    expect(classify({ trial: paid({ ends_on: null }) }).rank).toEqual([REASON_PRIORITY.indexOf('trial_paid'), 0])
  })

  it('ranks a person by their best reason, not their first-listed fact', () => {
    const both = person('Zara', { lapsed_member: true, never_attended: true })
    const lapsedOnly = person('Adam', { lapsed_member: true })
    expect([lapsedOnly, both].sort(compareTargets).map((p) => p.name)).toEqual(['Zara', 'Adam'])
  })

  it('ties by name without regard to case, and survives a missing name', () => {
    const rank = [REASON_PRIORITY.indexOf('first_class'), 0]
    const sorted = [{ name: 'bob', rank }, { name: null, rank }, { name: 'Alice', rank }].sort(compareTargets)
    expect(sorted.map((p) => p.name)).toEqual([null, 'Alice', 'bob'])
  })
})
