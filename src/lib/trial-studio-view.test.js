import { describe, it, expect } from 'vitest'
import { clientTrialBlock, trialStudioView } from './trial-studio-view'
import { PAID_TRIAL_REVIEW_BODY, PAID_TRIAL_REFUNDED_BODY } from './paid-trial'

const block = { eyebrow: 'e', heading: 'h', cta_label: 'Go', membership_id: 'm1', plan_code: 'p1', un1t_product_id: 'u1', tag: 't', studio_label: '' }
describe('clientTrialBlock', () => {
  it('keeps only the card words and resolves the refusal copy', () => {
    const out = clientTrialBlock(block)
    expect(out).toMatchObject({ eyebrow: 'e', heading: 'h', cta_label: 'Go' })
    for (const k of ['membership_id', 'plan_code', 'un1t_product_id', 'tag', 'studio_label']) expect(out).not.toHaveProperty(k)
    expect(typeof out.trial_used_text).toBe('string')
    expect(typeof out.help_cta_label).toBe('string')
  })
  it('TRIALHAND.1: hands the card the finishing-by-hand and refunded words, the block\'s own or the defaults', () => {
    expect(clientTrialBlock(block).review_body).toBe(PAID_TRIAL_REVIEW_BODY)
    expect(clientTrialBlock(block).refunded_body).toBe(PAID_TRIAL_REFUNDED_BODY)
    const own = clientTrialBlock({ ...block, review_body: 'We will ring you today.', refunded_body: ' Refunded. ' })
    expect(own.review_body).toBe('We will ring you today.')
    expect(own.refunded_body).toBe('Refunded.')
  })
})
describe('trialStudioView', () => {
  const entry = { key: 'hatch', publicPath: 'hatch-street', locationId: 'loc', sellable: true, block, config: { provider: 'un1t_online', priceCents: 3900, currency: 'EUR', durationDays: 14, productName: 'Reset' } }
  it('labels from the brand when studio_label is blank and marks the right provider sellable', () => {
    expect(trialStudioView(entry, { companyName: 'UN1T Hatch Street' })).toEqual({
      key: 'hatch', publicPath: 'hatch-street', label: 'UN1T Hatch Street', sellable: true, block: clientTrialBlock(block),
      priceCents: 3900, currency: 'EUR', durationDays: 14, productName: 'Reset',
      metaPixelId: null,
    })
  })
  it("HATCHTRACK.1 — carries the studio's own Meta dataset id when it has one, and never the location id", () => {
    const hatch = trialStudioView({ ...entry, locationId: '28c78d6b-f7b3-4edf-8c7c-840bd047b3f4' }, null)
    expect(hatch.metaPixelId).toBe('39174085025538525')
    expect(JSON.stringify(hatch)).not.toContain('28c78d6b')
    expect(trialStudioView({ ...entry, locationId: 'a0000000-0000-0000-0000-000000000001' }, null).metaPixelId).toBeNull()
    expect(trialStudioView({ ...entry, locationId: null }, null).metaPixelId).toBeNull()
  })
  it('a Glofox-provider block at hatch is not sellable; no brand falls back to the studio name', () => {
    const v = trialStudioView({ ...entry, config: { ...entry.config, provider: 'glofox' } }, null)
    expect(v.sellable).toBe(false)
    expect(v.label).toBe('Hatch Street')
  })
})
