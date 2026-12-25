import { describe, it, expect } from 'vitest'
import { NOT_KNOWN, changeProblem, readProblem } from './answers.js'

describe('what to say when a request threw', () => {
  it('uses the server\'s own words when it gave some', () => {
    expect(changeProblem(new Error('Refused by the bank.'))).toBe('Refused by the bank.')
    expect(readProblem(new Error('Forbidden'), 'the orders')).toBe('Forbidden')
  })
  it.each([[new TypeError('Failed to fetch')], [new SyntaxError('Unexpected token')], [new DOMException('x', 'AbortError')], [undefined]])('%s is not known, never failed', (e) => {
    expect(changeProblem(e)).toBe(NOT_KNOWN)
    expect(NOT_KNOWN).not.toMatch(/failed/i)
    expect(readProblem(e, 'the orders')).toBe('Could not load the orders. Try again.')
  })
})
