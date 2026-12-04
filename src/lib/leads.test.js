import { describe, it, expect } from 'vitest'
import {
  LeadSchema, normaliseLead, leadConfigFromBlocks,
  DEFAULT_LEAD_TAG, DEFAULT_LEAD_SOURCE,
} from './leads'

const valid = {
  first_name: '  Sarah ', email: 'Sarah@Example.com ', phone: '087 123 4567',
  consent: true, public_path: 'hatch-street',
}

describe('LeadSchema', () => {
  it('accepts a valid submission', () => {
    expect(LeadSchema.safeParse(valid).success).toBe(true)
  })
  it('rejects a blank name', () => {
    expect(LeadSchema.safeParse({ ...valid, first_name: '   ' }).success).toBe(false)
  })
  it('rejects a bad email', () => {
    expect(LeadSchema.safeParse({ ...valid, email: 'nope' }).success).toBe(false)
  })
  it('rejects a too-short phone', () => {
    expect(LeadSchema.safeParse({ ...valid, phone: '123' }).success).toBe(false)
  })
  // The three shapes real Hatch Street leads actually typed. The bare
  // no-trunk-zero form and the +353 form both appear in live signups, so a
  // stricter gate must keep accepting them.
  it.each(['0870000176', '870000110', '+353870000121', '087 123 4567'])(
    'accepts the real mobile form %s', (phone) => {
      expect(LeadSchema.safeParse({ ...valid, phone }).success).toBe(true)
    })
  // 2026-08-24→28: a bot posted 71 signups to the hatch-street lead form with
  // random 10-digit non-Irish numbers. The old >=7-digits refine waved every
  // one through; a mobile gate rejects all of them.
  it.each(['9102985384', '5124203409', '2331614872', '4016013375'])(
    'rejects the bot-signup number %s', (phone) => {
      expect(LeadSchema.safeParse({ ...valid, phone }).success).toBe(false)
    })
  it('rejects consent !== true', () => {
    expect(LeadSchema.safeParse({ ...valid, consent: false }).success).toBe(false)
    expect(LeadSchema.safeParse({ ...valid, consent: undefined }).success).toBe(false)
  })
  it('ignores unknown/legacy fields (e.g. a cached pre-honeypot-removal build still sending company)', () => {
    expect(LeadSchema.safeParse({ ...valid, company: 'whatever' }).success).toBe(true)
  })
  it('accepts an optional campaign key', () => {
    expect(LeadSchema.safeParse({ ...valid, campaign: 'stillorgan-free-class' }).success).toBe(true)
  })
})

describe('LeadSchema visit (VISIT-ORIGIN.1)', () => {
  it('accepts an optional visit object and passes it through normaliseLead', () => {
    const body = { first_name: 'Sam', email: 'sam@example.com', phone: '0871234567', consent: true, public_path: 'hatch-street', visit: { referrer: 'https://l.instagram.com/', landing_path: '/hatch-street' } }
    const parsed = LeadSchema.safeParse(body)
    expect(parsed.success).toBe(true)
    expect(normaliseLead(parsed.data).visit).toEqual({ referrer: 'https://l.instagram.com/', landing_path: '/hatch-street' })
  })
  it('is null when the form sent none', () => {
    const body = { first_name: 'Sam', email: 'sam@example.com', phone: '0871234567', consent: true, public_path: 'hatch-street' }
    expect(normaliseLead(LeadSchema.parse(body)).visit).toBeNull()
  })
})

describe('normaliseLead', () => {
  it('trims name/phone and lowercases email', () => {
    expect(normaliseLead(valid)).toEqual({
      firstName: 'Sarah', email: 'sarah@example.com', phone: '087 123 4567', publicPath: 'hatch-street',
      visit: null,
    })
  })
  it('a campaign key is no part of a lead any more (a campaign is a page of its own)', () => {
    const parsed = LeadSchema.parse({ ...valid, campaign: 'stillorgan-free-class' })
    expect(parsed).not.toHaveProperty('campaign')
    expect(normaliseLead(parsed)).not.toHaveProperty('campaign')
  })
})

describe('leadConfigFromBlocks', () => {
  it('falls back to defaults when no lead_form block exists', () => {
    expect(leadConfigFromBlocks([{ type: 'hero' }])).toEqual({ tag: DEFAULT_LEAD_TAG, leadSource: DEFAULT_LEAD_SOURCE })
    expect(leadConfigFromBlocks(null)).toEqual({ tag: DEFAULT_LEAD_TAG, leadSource: DEFAULT_LEAD_SOURCE })
  })
  it('uses the block tag/lead_source when present', () => {
    const blocks = [{ type: 'lead_form', tag: 'vip-list', lead_source: 'spring_promo' }]
    expect(leadConfigFromBlocks(blocks)).toEqual({ tag: 'vip-list', leadSource: 'spring_promo' })
  })
  it('falls back when the block fields are blank', () => {
    const blocks = [{ type: 'lead_form', tag: '  ', lead_source: '' }]
    expect(leadConfigFromBlocks(blocks)).toEqual({ tag: DEFAULT_LEAD_TAG, leadSource: DEFAULT_LEAD_SOURCE })
  })
})
