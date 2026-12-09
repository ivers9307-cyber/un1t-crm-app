import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  HANDOFF_CATEGORIES, HANDOFF_CATEGORY_LABELS, MODEL_HANDOFF_CATEGORIES,
  splitHandoffReason, codeHandoffCategory, handoffCategoryOf, countHandoffCategories, isHandoffCategory,
} from './handoff-category'

describe('the fixed list', () => {
  it('is nine categories, each with a label', () => {
    expect(HANDOFF_CATEGORIES).toHaveLength(9)
    expect(new Set(HANDOFF_CATEGORIES).size).toBe(9)
    for (const c of HANDOFF_CATEGORIES) expect(HANDOFF_CATEGORY_LABELS[c], c).toBeTruthy()
  })

  it('the model may name seven of them: never the two that are the code\'s', () => {
    expect(MODEL_HANDOFF_CATEGORIES).toHaveLength(7)
    for (const c of MODEL_HANDOFF_CATEGORIES) expect(HANDOFF_CATEGORIES).toContain(c)
    expect(MODEL_HANDOFF_CATEGORIES).not.toContain('system')
    expect(MODEL_HANDOFF_CATEGORIES).not.toContain('cannot_read')
  })

  it('isHandoffCategory knows only the list', () => {
    expect(isHandoffCategory('booking')).toBe(true)
    expect(isHandoffCategory('Booking')).toBe(false)
    expect(isHandoffCategory('refund')).toBe(false)
    expect(isHandoffCategory(null)).toBe(false)
  })
})

describe('splitHandoffReason', () => {
  it('reads the category in front of the reason', () => {
    expect(splitHandoffReason('knowledge_gap: is there parking at the studio'))
      .toEqual({ category: 'knowledge_gap', reason: 'is there parking at the studio' })
    expect(splitHandoffReason('account: wants to cancel membership'))
      .toEqual({ category: 'account', reason: 'wants to cancel membership' })
  })

  it.each([
    ['Knowledge gap: opening hours on a bank holiday', 'knowledge_gap'],
    ['KNOWLEDGE-GAP: opening hours on a bank holiday', 'knowledge_gap'],
    ['<booking>: could not find the 6pm class', 'booking'],
    ['**sensitive**: hurt their shoulder in class', 'sensitive'],
    ['"asked_for_person": wants to talk to a coach', 'asked_for_person'],
    ['  offer :  asks if the trial still runs', 'offer'],
  ])('tolerates how a model writes it: %s', (raw, category) => {
    expect(splitHandoffReason(raw).category).toBe(category)
    expect(splitHandoffReason(raw).reason).not.toMatch(/^[<*"\s]/)
  })

  it('a reason with no category is other, kept whole', () => {
    expect(splitHandoffReason('wants to cancel membership'))
      .toEqual({ category: 'other', reason: 'wants to cancel membership' })
  })

  it('a colon in an ordinary reason is not read as a category', () => {
    expect(splitHandoffReason('asked about two things: parking and showers'))
      .toEqual({ category: 'other', reason: 'asked about two things: parking and showers' })
  })

  it('an unknown word is other, and the whole text stays the reason', () => {
    expect(splitHandoffReason('refund: charged twice'))
      .toEqual({ category: 'other', reason: 'refund: charged twice' })
  })

  it('the model cannot name the code\'s two categories', () => {
    expect(splitHandoffReason('system: something broke').category).toBe('other')
    expect(splitHandoffReason('cannot_read: a picture').category).toBe('other')
  })

  it('keeps a later colon inside the reason', () => {
    expect(splitHandoffReason('booking: wants the 18:30 class tomorrow'))
      .toEqual({ category: 'booking', reason: 'wants the 18:30 class tomorrow' })
  })

  it('a category with nothing after it still hands off, reason unspecified', () => {
    expect(splitHandoffReason('account:')).toEqual({ category: 'account', reason: 'unspecified' })
  })

  it('nothing at all is other, unspecified', () => {
    expect(splitHandoffReason('')).toEqual({ category: 'other', reason: 'unspecified' })
    expect(splitHandoffReason(null)).toEqual({ category: 'other', reason: 'unspecified' })
  })
})

describe('codeHandoffCategory', () => {
  it.each([
    ['no_credits', 'booking'],
    ['account_conflict', 'account'],
    ['purchase_link_open', 'account'],
    ['verify_failed', 'account'],
    ['unsupported_type', 'cannot_read'],
    ['voice_unclear', 'cannot_read'],
    ['voice_too_long', 'cannot_read'],
    ['voice_unavailable', 'cannot_read'],
    ['rate_limited', 'system'],
    ['rate_limited: hourly agent-reply cap hit', 'system'],
    ['ai_cap', 'system'],
    ['wallet_empty', 'system'],
    ['model_error', 'system'],
    ['model_exception', 'system'],
    ['model_refusal', 'system'],
    ['model_truncated', 'system'],
    ['empty_model_response', 'system'],
    ['tool_error', 'system'],
    ['turn_deadline', 'system'],
    ['unanswered_alert', 'system'],
  ])('%s is %s', (reason, category) => {
    expect(codeHandoffCategory(reason)).toBe(category)
  })

  it('a code word it does not know is other', () => {
    expect(codeHandoffCategory('something_new')).toBe('other')
    expect(codeHandoffCategory(undefined)).toBe('other')
  })
})

describe('handoffCategoryOf', () => {
  it('a turn that was not a handoff has none', () => {
    expect(handoffCategoryOf({ action: 'reply', reason: 'replied' })).toBeNull()
    expect(handoffCategoryOf({ action: 'no_reply', reason: 'no_reply_needed' })).toBeNull()
    expect(handoffCategoryOf({ handled: false, reason: 'in_flight' })).toBeNull()
    expect(handoffCategoryOf(undefined)).toBeNull()
  })

  it('the model\'s own category wins', () => {
    expect(handoffCategoryOf({ action: 'handoff', reason: 'is there parking', category: 'knowledge_gap' })).toBe('knowledge_gap')
  })

  it('a code handoff is read from its code word', () => {
    expect(handoffCategoryOf({ action: 'handoff', reason: 'verify_failed' })).toBe('account')
    expect(handoffCategoryOf({ action: 'soft_handoff', reason: 'unsupported_type' })).toBe('cannot_read')
    expect(handoffCategoryOf({ action: 'soft_handoff', reason: 'turn_deadline' })).toBe('system')
  })

  it('a category outside the list is ignored', () => {
    expect(handoffCategoryOf({ action: 'handoff', reason: 'verify_failed', category: 'made_up' })).toBe('account')
  })
})

describe('countHandoffCategories', () => {
  it('gives every category in the fixed order, zero included', () => {
    const out = countHandoffCategories([
      { category: 'knowledge_gap' }, { category: 'knowledge_gap' }, { category: 'system' },
      { category: 'made_up' }, { category: null }, {},
    ])
    expect(out.map((r) => r.category)).toEqual(HANDOFF_CATEGORIES)
    expect(out.find((r) => r.category === 'knowledge_gap')).toEqual({ category: 'knowledge_gap', label: HANDOFF_CATEGORY_LABELS.knowledge_gap, count: 2 })
    expect(out.find((r) => r.category === 'system').count).toBe(1)
    expect(out.find((r) => r.category === 'booking').count).toBe(0)
    expect(out.reduce((n, r) => n + r.count, 0)).toBe(3)
  })

  it('no rows is all zeros', () => {
    expect(countHandoffCategories(undefined).every((r) => r.count === 0)).toBe(true)
  })
})

// The guard: every code word the agent ends a handoff with has a category of
// its own. A new one added to auto-reply.js or core.js without a line in
// CODE_REASON_CATEGORY would be counted as "Other" for ever, and nobody would
// see it; this reads the source and fails instead.
describe('every coded handoff reason has a category', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8')
  const autoReply = read('auto-reply.js')
  const core = read('core.js')

  function codedReasons() {
    const found = new Set()
    for (const src of [autoReply, core]) {
      for (const m of src.matchAll(/action: 'handoff',(?: text: '',)? reason: '([a-z_]+)'/g)) found.add(m[1])
    }
    // The reasons a failed turn ends its soft handoff with.
    for (const m of autoReply.matchAll(/stopFailure = '([a-z_]+)'/g)) found.add(m[1])
    // softHandoff's default, and the reason named in each call to it.
    for (const m of autoReply.matchAll(/async function softHandoff\([^)]*reason = '([a-z_]+)'/g)) found.add(m[1])
    for (const m of autoReply.matchAll(/await softHandoff\(db, adapter, \{([\s\S]{0,900}?)\n\s*\}\)/g)) {
      const r = m[1].match(/\breason: '([a-z_]+)'/)
      if (r) found.add(r[1])
    }
    // The voice-note reasons.
    const voice = autoReply.match(/VOICE_HANDOFF_REASON = (?:Object\.freeze\()?\{([^}]*)\}/)
    for (const m of (voice?.[1] || '').matchAll(/'(voice_[a-z_]+)'/g)) found.add(m[1])
    return [...found].sort()
  }

  it('finds the code words it is meant to guard', () => {
    const found = codedReasons()
    for (const r of ['no_credits', 'account_conflict', 'purchase_link_open', 'verify_failed', 'rate_limited', 'empty_model_response',
      'turn_deadline', 'tool_error', 'model_refusal', 'model_truncated', 'model_error', 'model_exception',
      'ai_cap', 'wallet_empty', 'unsupported_type', 'voice_unclear', 'voice_too_long', 'voice_unavailable']) {
      expect(found, r).toContain(r)
    }
  })

  it('none of them falls through to other', () => {
    for (const r of codedReasons()) expect(codeHandoffCategory(r), r).not.toBe('other')
  })
})
