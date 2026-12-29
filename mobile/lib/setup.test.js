import { describe, expect, it } from 'vitest'
import { appSteps, locationWaitsForSetup, nextStep, policyToAgree, reminderStep, setupHolds, stepPath } from './setup'

const step = (key, state = 'todo', words = 'w') => ({ key, label: key, state, words })
const setup = (over = {}) => ({ locked: true, contractId: null, policies: [], steps: [step('details'), step('contract', 'wait'), step('photo'), step('app', 'done')], ...over })
const staff = ['(staff)', '(tabs)']

describe('which screens wait', () => {
  const holds = (pathname, segments = staff, s = setup()) => setupHolds({ setup: s, segments, pathname })
  it.each(['/', '/schedule', '/schedule/availability', '/whatsapp', '/contacts/1', '/approvals', '/doors', '/invoices/inbox', '/invoices/queue', '/setupx'])('%s waits', (p) => expect(holds(p)).toBe(true))
  it.each(['/setup', '/setup/photo', '/contracts', '/contracts/c1', '/policies/handbook', '/invoices', '/invoices/new', '/expenses/e1', '/schedule/my-leave', '/schedule/time-off-new'])('%s stays open', (p) => expect(holds(p)).toBe(false))
  it('never the sign-in page, the member side, or anybody not held back', () => {
    expect(holds('/login', ['(staff)', '(auth)'])).toBe(false)
    expect(holds('/home', ['(member)', '(tabs)'])).toBe(false)
    expect(holds('/', [])).toBe(false)
    expect(holds('/', staff, null)).toBe(false)
    expect(holds('/', staff, setup({ locked: false }))).toBe(false)
  })
})

describe('the location screen', () => {
  const waits = (over) => locationWaitsForSetup({ setup: null, loading: false, pathname: '/', ...over })
  it('comes as before for somebody not being set up', () => {
    expect(waits({})).toBe(false)
    expect(waits({ pathname: '/contracts/c1' })).toBe(false)
  })
  it('waits until we know, while the setup holds the app, and on the setup itself', () => {
    expect(waits({ loading: true })).toBe(true)
    expect(waits({ setup: setup() })).toBe(true)
    expect(waits({ setup: setup({ locked: false }), pathname: '/setup/photo' })).toBe(true)
    expect(waits({ setup: setup({ locked: false }), pathname: '/policies/handbook' })).toBe(true)
  })
  it('comes when they go on to the rest of the app', () => {
    expect(waits({ setup: setup({ locked: false }), pathname: '/schedule' })).toBe(false)
  })
})

describe('the list', () => {
  it('has notifications where the website says to get the app', () => {
    const keys = (permission) => appSteps(setup(), permission).map((s) => s.key)
    expect(keys('undetermined')).toEqual(['details', 'contract', 'photo', 'notifications'])
    expect(keys(null)).toEqual(['details', 'contract', 'photo'])
  })
  it('a question not answered is to do, a no is theirs to change, never a nag', () => {
    const state = (permission) => appSteps(setup(), permission).at(-1).state
    expect([state('undetermined'), state('granted'), state('denied')]).toEqual(['todo', 'done', 'wait'])
  })
  it('goes to the first step they can do', () => {
    expect(nextStep([step('a', 'done'), step('b', 'wait'), step('c')]).key).toBe('c')
    expect(nextStep([step('a', 'done')])).toBeNull()
  })
  it('opens the contract itself, and nothing before there is one', () => {
    expect(stepPath(step('contract'), setup())).toBeNull()
    expect(stepPath(step('contract'), setup({ contractId: 'c1' }))).toBe('/contracts/c1')
    expect(stepPath(step('photo'), setup())).toBe('/setup/photo')
  })
  it('the reminder on the tabs names the next step, and goes when none is left', () => {
    expect(reminderStep(setup()).key).toBe('details')
    expect(reminderStep(setup({ steps: [step('photo', 'wait'), step('app', 'todo')] }))).toBeNull()
    expect(reminderStep(null)).toBeNull()
  })
  it('asks for agreement only to a policy still to agree to', () => {
    const s = setup({ policies: [{ slug: 'a', agreed_at: null }, { slug: 'b', agreed_at: '2026-12-29' }] })
    expect(policyToAgree(s, 'a').slug).toBe('a')
    expect(policyToAgree(s, 'b')).toBeNull()
    expect(policyToAgree(null, 'a')).toBeNull()
  })
})
