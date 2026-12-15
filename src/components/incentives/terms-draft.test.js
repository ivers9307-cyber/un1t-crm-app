// INCPLAN.1 — the terms form's draft: a blank is never turned into 0, and saved terms round-trip.
import { describe, it, expect } from 'vitest'
import { termsToDraft, draftToTerms } from './terms-draft'
import { TERMS } from './fixtures'

const IDS = ['loc-a', 'loc-b']

describe('terms draft', () => {
  it('round-trips saved terms', () => {
    expect(draftToTerms(termsToDraft(TERMS, IDS), IDS)).toEqual(TERMS)
  })

  it('leaves a blank bar and a blank tier out, never as 0', () => {
    const draft = termsToDraft(TERMS, IDS)
    draft.kpis[0].stretch = ''
    draft.tiers[2] = { tier: 3, supplement: '', thresholds: { 'loc-a': '', 'loc-b': '' } }
    const out = draftToTerms(draft, IDS)
    expect('stretch' in out.kpis[0]).toBe(false)
    expect(out.tiers.map((t) => t.tier)).toEqual([1, 2])
  })

  it('shows the weight as a percentage and saves it as a share', () => {
    const draft = termsToDraft(TERMS, IDS)
    expect(draft.kpis[0].weight).toBe('50')
    draft.kpis[0].weight = '12.5'
    expect(draftToTerms(draft, IDS).kpis[0].weight).toBe(0.125)
  })

  it('keeps a base rise and debt it was given', () => {
    const t = { ...TERMS, base_rise: { amount: 100, condition: 'x' }, debt: { per_milestone: 50, milestones: 3 } }
    const out = draftToTerms(termsToDraft(t, IDS), IDS)
    expect(out.base_rise).toEqual(t.base_rise)
    expect(out.debt).toEqual(t.debt)
  })
})

describe('terms draft: base rise and debt', () => {
  const full = { ...TERMS, base_rise: { amount: 200, condition: 'Debt cleared' }, debt: { per_milestone: 500, milestones: 10 } }
  it('edits base rise and debt as typed fields and posts them', () => {
    const draft = termsToDraft(full, IDS)
    expect(draft.base_rise).toEqual({ amount: '200', condition: 'Debt cleared' })
    expect(draft.debt).toEqual({ per_milestone: '500', milestones: '10' })
    draft.debt.milestones = '8'
    expect(draftToTerms(draft, IDS).debt).toEqual({ per_milestone: 500, milestones: 8 })
    expect(draftToTerms(termsToDraft(full, IDS), IDS)).toEqual(full)
  })
  it('a blank base rise or debt is left out', () => {
    const draft = termsToDraft(TERMS, IDS)
    const out = draftToTerms(draft, IDS)
    expect('base_rise' in out).toBe(false)
    expect('debt' in out).toBe(false)
  })
})
