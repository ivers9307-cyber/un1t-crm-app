import { describe, it, expect } from 'vitest'
import { stageTone } from './stage-tone.js'
import { TAG_TONES } from './ui-styles.js'

const board = (total) => Array.from({ length: total }, (_, i) => stageTone(i, total))

describe('stageTone', () => {
  it.each([
    [3, ['neutral', 'mint', 'plum']],
    [4, ['neutral', 'mint', 'apricot', 'plum']],
    [7, ['neutral', 'mint', 'apricot', 'mint', 'apricot', 'mint', 'plum']],
  ])('a board of %i stages', (total, tones) => expect(board(total)).toEqual(tones))

  it('stages side by side never share a tone, and none is the urgent one', () => {
    for (let total = 1; total <= 12; total++) {
      const tones = board(total)
      tones.forEach((t, i) => { if (i) expect(t).not.toBe(tones[i - 1]) })
      expect(tones).not.toContain('rose')
      tones.forEach((t) => expect(TAG_TONES).toHaveProperty(t))
    }
  })

  it('a board of one, or a position off the board, is neutral', () => {
    expect(stageTone(0, 1)).toBe('neutral')
    expect(stageTone(-1, 4)).toBe('neutral')
    expect(stageTone(4, 4)).toBe('neutral')
    expect(stageTone(undefined, undefined)).toBe('neutral')
  })
})
