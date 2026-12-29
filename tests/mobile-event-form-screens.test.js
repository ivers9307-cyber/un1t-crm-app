// EVENTFORM.APP — the phone's event form (wiring only: there is no RN
// component runner). The decisions are mobile/lib/event-form.test.js.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8'), path.basename(rel))
const FORM = read('mobile/components/EventForm.jsx')
const PARTS = read('mobile/components/EventFormParts.jsx')
const SETUP = read('mobile/components/EventSetup.jsx')
const API = read('mobile/lib/event-form-api.js')
const LAYOUT = read('mobile/app/(staff)/events/_layout.jsx')

describe('the event form on the phone (wiring)', () => {
  it('a screen never calls the network itself', () => {
    for (const code of [FORM, PARTS, SETUP]) expect(code).not.toMatch(/\bfetch\(|supabase|Authorization/)
  })
  it('a photo never travels as a form body', () => {
    expect(API).toMatch(/uploadToSlots\(/)
    expect(API).not.toMatch(/FormData/)
  })
  it('saving and putting on sale ignore a second tap', () => {
    for (const code of [FORM, SETUP]) expect(code).toMatch(/if \(inFlight\.current\) return/)
  })
  it('a second tap never opens a second photo picker (two lock the phone)', () => {
    expect(PARTS).toMatch(/if \(opening\.current\) return\s+opening\.current = true/)
    expect(PARTS).toMatch(/finally \{\s+opening\.current = false/)
  })
  it('leaving with something typed asks first', () => {
    expect(FORM).toMatch(/usePreventRemove\(!savedId && \(dirty \|\| saving \|\| page !== null\)/)
  })
  it('an event goes on sale only from the check sheet', () => {
    expect(FORM).not.toMatch(/\bactive: /)
    expect(SETUP.match(/active: true/g)).toHaveLength(1)
    expect(SETUP).toMatch(/onPress=\{putOnSale\}/)
  })
  it('both screens have a header', () => {
    for (const name of ['new', 'edit/[id]']) expect(LAYOUT).toContain(`name="${name}"`)
  })
})
