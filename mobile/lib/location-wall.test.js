import { describe, expect, it } from 'vitest'
import { locationHolds, locationState } from './location-wall'

const asked = { required: true, by_hand: false }
const phone = (value, blocks) => ({ value, blocks })

describe('where a phone stands', () => {
  it('asked and set to Always, or not', () => {
    expect(locationState(asked, phone('always', false))).toBe('on')
    expect(['denied', 'undetermined', 'when_in_use'].map((v) => locationState(asked, phone(v, true)))).toEqual(['off', 'off', 'off'])
  })
  it('anything not known blocks nobody', () => {
    expect(locationState(null, phone('denied', true))).toBeNull()
    expect(locationState(asked, null)).toBeNull()
    expect(locationState(asked, phone('unknown', false))).toBeNull()
  })
  it('somebody excused clocks in by hand, whatever the phone says', () => {
    expect(locationState({ required: false, by_hand: true }, phone('denied', true))).toBe('by_hand')
  })
  it('somebody on no rota is asked nothing', () => {
    expect(locationState({ required: false, by_hand: false }, phone('denied', true))).toBeNull()
  })
})

describe('which screens wait', () => {
  const holds = (pathname, over = {}) => locationHolds({ state: 'off', setup: null, setupLoading: false, segments: ['(staff)', '(tabs)'], pathname, ...over })
  it.each(['/', '/schedule', '/schedule/availability', '/dashboard', '/whatsapp', '/contacts/1', '/approvals', '/doors', '/more', '/invoices/inbox', '/settings/widgets'])('%s waits, the rota included', (p) => expect(holds(p)).toBe(true))
  it.each(['/location', '/location/excuse', '/location/clock-in', '/setup', '/contracts/c1', '/policies/handbook', '/invoices', '/expenses/e1', '/schedule/my-leave', '/schedule/time-off-new', '/plan', '/settings/app'])('%s stays open', (p) => expect(holds(p)).toBe(false))
  it('only when location is off', () => {
    for (const state of ['on', 'by_hand', null]) expect(holds('/', { state })).toBe(false)
  })
  it('a new person’s setup comes first', () => {
    expect(holds('/', { setupLoading: true })).toBe(false)
    expect(holds('/', { setup: { locked: true } })).toBe(false)
    expect(holds('/', { setup: { locked: false } })).toBe(true)
  })
  it('never the sign-in page or the member side', () => {
    expect(holds('/login', { segments: ['(staff)', '(auth)'] })).toBe(false)
    expect(holds('/home', { segments: ['(member)', '(tabs)'] })).toBe(false)
  })
})
