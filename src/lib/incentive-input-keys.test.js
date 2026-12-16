import { describe, it, expect } from 'vitest'
import { inputKey, REASON_NEEDED } from './incentive-input-keys.js'
import { inputKey as libInputKey } from './incentive-inputs.js'

describe('incentive input keys', () => {
  it('keys a figure by kind, studio and period, an empty studio for none', () => {
    expect(inputKey('cleanliness', null, '2027-01')).toBe('cleanliness||2027-01')
    expect(inputKey('coaching', 'loc-a', '2027-Q1')).toBe('coaching|loc-a|2027-Q1')
  })
  it('is the one inputKey the store uses, and names the reason refusal', () => {
    expect(libInputKey).toBe(inputKey)
    expect(REASON_NEEDED).toBe('Say why the figure changed')
  })
})
