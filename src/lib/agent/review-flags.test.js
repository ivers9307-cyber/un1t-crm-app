// MIAREVIEW.1: the thirteen flags the nightly reviewer may file.
import { describe, it, expect } from 'vitest'
import { REVIEW_FLAGS, REVIEW_FLAG_KEYS, isReviewFlag, reviewFlagLabel, cleanReviewFlags, countReviewFlags } from './review-flags'

describe('REVIEW_FLAGS', () => {
  it('is thirteen flags, each with a key, a label and a meaning', () => {
    expect(REVIEW_FLAGS).toHaveLength(13)
    for (const f of REVIEW_FLAGS) {
      expect(f.key).toMatch(/^[a-z]+(_[a-z]+)*$/)
      expect(f.label.length).toBeGreaterThan(3)
      expect(f.means.length).toBeGreaterThan(40)
    }
  })

  it('has no key or label twice', () => {
    expect(new Set(REVIEW_FLAG_KEYS).size).toBe(13)
    expect(new Set(REVIEW_FLAGS.map((f) => f.label)).size).toBe(13)
  })

  it('holds the two problems the free-text labels hid', () => {
    expect(REVIEW_FLAG_KEYS).toContain('wrong_date_or_time')
    expect(REVIEW_FLAG_KEYS).toContain('premature_confirmation')
  })

  it('no meaning has a long dash: the reviewer is told a long dash is a tone fault', () => {
    for (const f of REVIEW_FLAGS) expect(f.means).not.toMatch(/[—–]/)
  })

  it('is frozen', () => {
    expect(Object.isFrozen(REVIEW_FLAGS)).toBe(true)
    expect(Object.isFrozen(REVIEW_FLAG_KEYS)).toBe(true)
  })
})

describe('isReviewFlag and reviewFlagLabel', () => {
  it('knows the thirteen and nothing else', () => {
    expect(isReviewFlag('tone')).toBe(true)
    expect(isReviewFlag('date_error')).toBe(false)
    expect(isReviewFlag('TONE')).toBe(false)
    expect(isReviewFlag(null)).toBe(false)
    expect(isReviewFlag(7)).toBe(false)
  })

  it('labels a fixed flag, and shows an old free-text label as it was filed', () => {
    expect(reviewFlagLabel('premature_confirmation')).toBe('Said "done" too early')
    expect(reviewFlagLabel('eligibility_overreach')).toBe('eligibility_overreach')
    expect(reviewFlagLabel(null)).toBe('')
  })
})

describe('cleanReviewFlags', () => {
  it('keeps only fixed flags, each once, in the list\'s order', () => {
    expect(cleanReviewFlags(['tone', 'made_up', 'wrong_date_or_time', 'tone', 7, null])).toEqual(['wrong_date_or_time', 'tone'])
  })

  it('is empty for anything that is not a list', () => {
    expect(cleanReviewFlags(null)).toEqual([])
    expect(cleanReviewFlags('tone')).toEqual([])
    expect(cleanReviewFlags({ 0: 'tone' })).toEqual([])
  })
})

describe('countReviewFlags', () => {
  it('counts each fixed flag across rows, most frequent first, and leaves out the ones never filed', () => {
    const rows = [
      { flags: ['wrong_date_or_time', 'tone'] },
      { flags: ['wrong_date_or_time'] },
      { flags: ['premature_confirmation', 'wrong_date_or_time'] },
      { flags: [] },
    ]
    expect(countReviewFlags(rows)).toEqual([
      { flag: 'wrong_date_or_time', label: 'Wrong date or time', count: 3 },
      { flag: 'premature_confirmation', label: 'Said "done" too early', count: 1 },
      { flag: 'tone', label: 'Tone', count: 1 },
    ])
  })

  it('a row filed before the list adds nothing', () => {
    expect(countReviewFlags([{ flags: ['date_error', 'double_confirm'] }, { flags: null }, {}, null])).toEqual([])
  })

  it('a flag repeated inside one row counts once', () => {
    expect(countReviewFlags([{ flags: ['tone', 'tone'] }])).toEqual([{ flag: 'tone', label: 'Tone', count: 1 }])
  })

  it('no rows is no counts', () => {
    expect(countReviewFlags([])).toEqual([])
    expect(countReviewFlags(undefined)).toEqual([])
  })
})
