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

const SCREENS = 'mobile/app/(staff)/'
const MINE = read(`${SCREENS}events/mine/[id].jsx`)

// HOSTAPP.1
describe('"My events" on the phone (wiring)', () => {
  it('every screen both sides share asks the one judge of whose events these are', () => {
    for (const f of ['events/index.jsx', 'events/new.jsx', 'events/edit/[id].jsx', 'races/checkin/[id].jsx', 'races/scan.jsx']) {
      expect(read(SCREENS + f), f).toMatch(/useEventSide\(\)/)
    }
  })
  it('the door says whose event it is on every call', () => {
    const code = read(`${SCREENS}races/checkin/[id].jsx`)
    expect(code.match(/locationId: activeLocation\?\.id/g)).toHaveLength(code.match(/locationId: activeLocation\?\.id, mine \}/g).length)
    expect(read(`${SCREENS}races/scan.jsx`)).toMatch(/locationId: activeLocation\?\.id, mine \}/)
  })
  it('a host\'s event page asks only the host\'s routes, and links to no studio-only screen', () => {
    expect(MINE).toMatch(/getCheckinRoster\(id, \{ mine: true \}\)/)
    expect(MINE).not.toMatch(/event-tools-api|events\/(entries|solos|waitlist|walk-up|raffle)|getEventSetup/)
    for (const [, to] of MINE.matchAll(/router\.push\(`([^`]+)`\)/g)) expect(to).toMatch(/\?mine=1$/)
  })
  it('publishing one goes through the host\'s own checks', () => {
    expect(SETUP).toMatch(/setup\.mine \? await publishMyEvent\(setup\.id\)/)
  })
})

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
  // Two changes can arrive before the screen redraws: one built from the form
  // on screen undoes the other (a typed time or a picked day vanished).
  it('a change is made to the newest form, never to the one on screen', () => {
    for (const code of [FORM, PARTS]) {
      expect(code.match(/\bset\((?=\(f\) =>|addSession\))/g).length).toBeGreaterThan(5)
      expect(code.replace(/\bconst set = /g, '')).not.toMatch(/\bset\((?!\(f\) =>|addSession\))/)
      expect(code).not.toMatch(/\.\.\.form\b/)
    }
    expect(FORM).toMatch(/latest\.current = change\(before\)/)
    expect(FORM).toMatch(/const now = latest\.current/)
  })
  it('leaving with something typed asks first', () => {
    expect(FORM).toMatch(/usePreventRemove\(!savedId && !leaving && \(dirty \|\| saving \|\| page !== null\)/)
  })
  it('an event goes on sale only from the check sheet', () => {
    expect(FORM).not.toMatch(/\bactive: /)
    expect(SETUP.match(/active: true/g)).toHaveLength(1)
    expect(SETUP).toMatch(/onPress=\{putOnSale\}/)
  })
  it('every screen has a header', () => {
    for (const name of ['new', 'edit/[id]', 'mine/[id]']) expect(LAYOUT).toContain(`name="${name}"`)
  })
})
