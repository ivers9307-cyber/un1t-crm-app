// HOSTSETUP.1 — the "Get set up" list: state in, items out, and it hides
// itself when everything the host can act on is done.
import { describe, it, expect } from 'vitest'
import { hostSetupChecklist, nextEventToPublish } from './host-setup-checklist.js'

const stripeHost = (over = {}) => ({ id: 'h1', payment_provider: 'stripe_connect', stripe_connected_account_id: null, charges_enabled: false, details_submitted: false, ...over })
const ready = () => stripeHost({ stripe_connected_account_id: 'acct_1', charges_enabled: true, details_submitted: true })
const revolut = () => ({ id: 'h1', payment_provider: 'revolut' })
const ev = (id, status, race_date = '2027-01-10', name = `Event ${id}`) => ({ id, name, status, race_date })
const item = (list, key) => list.items.find((i) => i.key === key)
const keys = (list) => list.items.map((i) => i.key)

describe('hostSetupChecklist', () => {
  it('a brand new Stripe host: three things to do, nothing done', () => {
    const list = hostSetupChecklist({ host: stripeHost(), events: [] })
    expect(list.show).toBe(true)
    expect(keys(list)).toEqual(['payments', 'event', 'on_sale'])
    expect([list.done, list.total]).toEqual([0, 3])
    expect(item(list, 'payments')).toMatchObject({ done: false, state: 'none', action: 'stripe', actionLabel: 'Set up payments' })
    expect(item(list, 'event')).toMatchObject({ done: false, href: '/host/events/new' })
    expect(item(list, 'on_sale')).toMatchObject({ done: false, detail: 'Create an event first.' })
    expect(item(list, 'on_sale').href).toBeUndefined()
  })

  it('an account that cannot charge yet reads "Finish setting up payments"', () => {
    const started = item(hostSetupChecklist({ host: stripeHost({ stripe_connected_account_id: 'acct_1' }), events: [] }), 'payments')
    expect(started).toMatchObject({ done: false, state: 'started', action: 'stripe', actionLabel: 'Finish setting up payments' })
    expect(started.detail).toMatch(/started but not finished/)
    const checking = item(hostSetupChecklist({ host: stripeHost({ stripe_connected_account_id: 'acct_1', details_submitted: true }), events: [] }), 'payments')
    expect(checking.detail).toMatch(/checking them/)
  })

  it('ready payments are done, with nothing to press', () => {
    const p = item(hostSetupChecklist({ host: ready(), events: [] }), 'payments')
    expect(p).toMatchObject({ done: true, state: 'ready' })
    expect(p.action).toBeUndefined()
  })

  it('a Revolut host sees nothing about payments or Stripe', () => {
    const list = hostSetupChecklist({ host: revolut(), events: [] })
    expect(keys(list)).toEqual(['event', 'on_sale'])
    expect(list.total).toBe(2)
    expect(JSON.stringify(list)).not.toMatch(/stripe|payment/i)
  })

  it('never puts the Stripe account id in an item', () => {
    const list = hostSetupChecklist({ host: stripeHost({ stripe_connected_account_id: 'acct_SECRET' }), events: [ev('e1', 'draft')], blockers: [] })
    expect(JSON.stringify(list)).not.toContain('acct_SECRET')
  })

  it('a draft with blockers says what is stopping it and links to its setup page', () => {
    const blockers = [{ code: 'no_sessions', message: 'Add at least one session with a start time.' }, { code: 'stripe_not_connected', message: 'Connect a Stripe account.' }]
    const s = item(hostSetupChecklist({ host: stripeHost(), events: [ev('e1', 'draft')], blockers }), 'on_sale')
    expect(s).toMatchObject({ done: false, href: '/host/events/e1/setup', detail: 'Event e1 cannot go on sale yet:' })
    expect(s.reasons).toEqual([{ code: 'no_sessions', message: 'Add at least one session with a start time.' }, { code: 'stripe_not_connected', message: 'Connect a Stripe account.' }])
  })

  it('a draft with nothing stopping it says to press Publish', () => {
    const s = item(hostSetupChecklist({ host: ready(), events: [ev('e1', 'draft')], blockers: [] }), 'on_sale')
    expect(s.detail).toBe('Event e1 is ready. Open it and press Publish.')
    expect(s.reasons).toBeUndefined()
  })

  it('blockers that could not be read never read as "ready"', () => {
    const s = item(hostSetupChecklist({ host: ready(), events: [ev('e1', 'draft')], blockers: null }), 'on_sale')
    expect(s.detail).toBe('Event e1 is not on sale yet.')
  })

  it('an event in review says who it is waiting on', () => {
    const s = item(hostSetupChecklist({ host: ready(), events: [ev('e1', 'pending_review')], brandName: 'Brand X' }), 'on_sale')
    expect(s).toMatchObject({ done: false, href: '/host/events/e1' })
    expect(s.detail).toMatch(/waiting for Brand X to approve it/)
  })

  it('a published event, on sale or since taken off, is "on sale" done', () => {
    const list = hostSetupChecklist({ host: stripeHost(), events: [ev('e1', 'published', '2026-01-01'), ev('e2', 'draft')] })
    expect(item(list, 'event').done).toBe(true)
    expect(item(list, 'on_sale').done).toBe(true)
    expect(list.show).toBe(true) // payments still to do
    expect([list.done, list.total]).toEqual([2, 3])
  })

  it('hides itself once everything that counts is done', () => {
    const list = hostSetupChecklist({ host: ready(), events: [ev('e1', 'published')], sender: { verified: false, email: null } })
    expect(list.show).toBe(false)
    expect([list.done, list.total]).toEqual([3, 3])
    expect(keys(list)).not.toContain('sender')
  })

  it('a Revolut host with an event on sale has nothing left', () => {
    expect(hostSetupChecklist({ host: revolut(), events: [ev('e1', 'published')] }).show).toBe(false)
  })

  it('the sending address only informs: shown while the list is open, never counted, never keeps it open', () => {
    const open = hostSetupChecklist({ host: stripeHost(), events: [], sender: { verified: false, email: null }, brandName: 'Brand X' })
    expect(item(open, 'sender')).toMatchObject({ info: true, counts: false, done: false })
    expect(item(open, 'sender').detail).toMatch(/Brand X sets up your sending address/)
    expect(item(open, 'sender').href).toBeUndefined()
    expect(open.total).toBe(3)
    const verified = hostSetupChecklist({ host: stripeHost(), events: [], sender: { verified: true, email: 'news@example.test' } })
    expect(item(verified, 'sender')).toMatchObject({ done: true, detail: 'Your emails are sent from news@example.test.' })
    // verified with no address is not "set up": a send needs both
    expect(item(hostSetupChecklist({ host: stripeHost(), events: [], sender: { verified: true, email: null } }), 'sender').done).toBe(false)
    // not read: left out
    expect(keys(hostSetupChecklist({ host: stripeHost(), events: [] }))).not.toContain('sender')
  })

  it('events that could not be read: only the payments item, and no claim about events', () => {
    const list = hostSetupChecklist({ host: stripeHost(), events: null })
    expect(keys(list)).toEqual(['payments'])
    expect(list.show).toBe(true)
    expect(hostSetupChecklist({ host: ready(), events: null }).show).toBe(false)
    expect(hostSetupChecklist({ host: revolut(), events: null })).toMatchObject({ show: false, items: [] })
  })
})

describe('nextEventToPublish', () => {
  it('a draft or sent-back event before one in review, the soonest first, undated last', () => {
    expect(nextEventToPublish([ev('a', 'pending_review', '2027-01-01'), ev('b', 'draft', '2027-03-01'), ev('c', 'rejected', '2027-02-01'), ev('d', 'draft', null)]).id).toBe('c')
    expect(nextEventToPublish([ev('a', 'pending_review', '2027-01-01'), ev('d', 'draft', null)]).id).toBe('d')
    expect(nextEventToPublish([ev('a', 'pending_review')]).id).toBe('a')
  })

  it('null when there is nothing left to publish', () => {
    expect(nextEventToPublish([ev('a', 'published')])).toBeNull()
    expect(nextEventToPublish([])).toBeNull()
    expect(nextEventToPublish(null)).toBeNull()
  })
})
