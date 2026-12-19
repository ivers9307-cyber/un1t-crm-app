// MOBILE-CONTACTS.1 — the nine default lead sources and their labels, read by
// the server, the web forms and the staff phone's contact forms.
import { describe, it, expect } from 'vitest'
import { DEFAULT_LEAD_SOURCES, LEAD_SOURCE_LABELS, leadSourceLabel } from './lead-sources.js'

describe('DEFAULT_LEAD_SOURCES', () => {
  it('is the nine every studio offers, in the order the forms list them', () => {
    expect(DEFAULT_LEAD_SOURCES).toEqual([
      'booking', 'meta', 'tiktok', 'walkin', 'referral', 'website', 'whatsapp', 'classpass', 'other',
    ])
  })

  it('cannot be changed by a caller', () => {
    expect(Object.isFrozen(DEFAULT_LEAD_SOURCES)).toBe(true)
    expect(Object.isFrozen(LEAD_SOURCE_LABELS)).toBe(true)
  })

  it('every default has a label, and no label names a value that is not a default', () => {
    expect(Object.keys(LEAD_SOURCE_LABELS).sort()).toEqual([...DEFAULT_LEAD_SOURCES].sort())
  })
})

describe('leadSourceLabel', () => {
  it("gives the nine their own words", () => {
    expect(leadSourceLabel('walkin')).toBe('Walk-in')
    expect(leadSourceLabel('meta')).toBe('Meta (Facebook/Instagram)')
    expect(leadSourceLabel(' ClassPass ')).toBe('ClassPass')
  })

  it('shows a studio\'s own value as itself', () => {
    expect(leadSourceLabel('corp_promo')).toBe('corp_promo')
  })

  it('is empty for a value that is not text', () => {
    expect(leadSourceLabel(null)).toBe('')
    expect(leadSourceLabel(undefined)).toBe('')
    expect(leadSourceLabel(7)).toBe('')
  })
})
