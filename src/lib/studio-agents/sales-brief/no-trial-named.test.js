// TRIALPRODUCTS.3 — no trial is named in the sales brief's code. A trial is
// whatever the studio's Trial products list, a trial landing page or the
// platform's own free trial says, and the chip is the product's own name: so
// no price and no "N-day trial" may be written into these files. Comments are
// blanked with the shared parser-based helper (never a regex), so prose about
// a price cannot hide code and cannot trip the guard either.
import { describe, it, expect } from 'vitest'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { stripComments, stripCommentsOfFile } from '../../../../tests/helpers/js-code.js'

const DIR = import.meta.dirname
const isTest = (name) => name.includes('.test.') || name.includes('.test-helpers.')
const sources = readdirSync(DIR).filter((name) => name.endsWith('.js') && !isTest(name)).sort()

const EURO = '€'
/** Whether `code` holds a digit followed by ' trial' (any case): "39 trial", "14 Trial". */
function digitThenTrial(code) {
  const text = code.toLowerCase()
  for (let at = text.indexOf(' trial'); at !== -1; at = text.indexOf(' trial', at + 1)) {
    const before = text[at - 1]
    if (before >= '0' && before <= '9') return true
  }
  return false
}

describe('no trial is named in the sales brief', () => {
  it('finds the files it guards', () => {
    expect(sources).toEqual(expect.arrayContaining(['classify.js', 'constants.js', 'snapshots.js', 'targets.js']))
  })

  it.each(sources)('%s holds no euro sign and no digit before " trial"', (name) => {
    const code = stripCommentsOfFile(path.join(DIR, name))
    expect(code.includes(EURO)).toBe(false)
    expect(digitThenTrial(code)).toBe(false)
  })

  it('the scan sees what it is looking for, in code and not in a comment', () => {
    const bad = stripComments(`export const A = '${EURO}39 trial'\nexport const B = '14 Trial'\n`)
    expect(bad.includes(EURO)).toBe(true)
    expect(digitThenTrial(bad)).toBe(true)
    const prose = stripComments(`// the ${EURO}39 trial is a product, not code\nexport const A = 'Paid trial'\n`)
    expect(prose.includes(EURO)).toBe(false)
    expect(digitThenTrial(prose)).toBe(false)
  })
})
