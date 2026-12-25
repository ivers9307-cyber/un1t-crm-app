// @vitest-environment jsdom
// INCPLAN.3 — the lock panel: each ended month and quarter with its state in words, a lock that
// confirms before it posts, the route's missing list in words, and a reopen that needs a reason.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('next/link', () => ({ default: ({ children, href, ...rest }) => <a href={href} {...rest}>{children}</a> }))

import LockPanel from './LockPanel'
import { STUDIOS } from './fixtures'

const ORG = '00000000-0000-4000-8000-000000000001'
const PLANS = [{ id: 'plan-1', person_name: 'Person Example' }]

const periods = (over = {}) => ({
  year: 2027,
  months: [
    { period: '2027-01', state: 'locked', reopenable: true, waits_for: null },
    { period: '2027-02', state: 'next', reopenable: false, waits_for: null },
    { period: '2027-03', state: 'waiting', reopenable: false, waits_for: '2027-02' },
  ],
  quarters: [{ period: '2027-Q1', state: 'waiting', reopenable: false, waits_for: 'months' }],
  ...over,
})

const lockItem = { plan_id: 'plan-1', organization_id: ORG, kind: 'lock_month', location_id: null, period: '2027-02', label: 'Lock February 2027', due_since: '2027-03-01' }

const reply = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) })

beforeEach(() => { globalThis.fetch = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); refresh.mockReset() })

const draw = (props = {}) => render(
  <LockPanel organizationId={ORG} periods={periods()} needs={[lockItem]} plans={PLANS} studios={STUDIOS} {...props} />,
)

describe('LockPanel', () => {
  it('says each period\'s state in words and anchors it where "Needs you" links', () => {
    const { container } = draw()
    const jan = container.querySelector('[id="lock-2027-01"]')
    expect(within(jan).getByText('Locked')).toBeTruthy()
    expect(within(container.querySelector('[id="lock-2027-02"]')).getByText('Ready to lock')).toBeTruthy()
    expect(within(container.querySelector('[id="lock-2027-03"]')).getByText(/after February 2027/)).toBeTruthy()
    // A locked month has no lock button, and only the latest locked one reopens.
    expect(within(jan).queryByRole('button', { name: /^Lock/ })).toBeNull()
    expect(within(jan).getByRole('button', { name: 'Reopen January 2027' })).toBeTruthy()
  })

  it('says a month needs figures, and links each one, when "Needs you" has no lock for it', () => {
    const figure = { plan_id: 'plan-1', kind: 'month_figure', location_id: 'loc-a', period: '2027-02', measure: 'active', label: 'Month-end figure, Person Example, active members, Studio A, February 2027', due_since: '2027-03-01' }
    const { container } = draw({ needs: [figure] })
    const feb = container.querySelector('[id="lock-2027-02"]')
    expect(within(feb).getByText('Needs figures')).toBeTruthy()
    expect(within(feb).getByRole('link', { name: /active members, Studio A/i }).getAttribute('href'))
      .toBe('/dashboard/plan/plan-1#enter-month_figure-2027-02-loc-a-active')
  })

  it('names the month of each monthly figure a quarter is waiting for, and links to that month\'s form', () => {
    const due = (period) => ({ plan_id: 'plan-1', kind: 'cleanliness', location_id: 'loc-a', period, label: 'Cleanliness', due_since: '2027-04-01' })
    draw({
      periods: periods({ quarters: [{ period: '2027-Q1', state: 'next', reopenable: false, waits_for: null }] }),
      needs: [due('2027-01'), due('2027-03')],
    })
    expect(screen.getByRole('link', { name: /January 2027/ }).getAttribute('href')).toBe('/dashboard/plan/plan-1#enter-cleanliness-2027-01')
    expect(screen.getByRole('link', { name: /March 2027/ }).getAttribute('href')).toBe('/dashboard/plan/plan-1#enter-cleanliness-2027-03')
  })

  it('asks to confirm before it posts the lock', async () => {
    fetch.mockReturnValue(reply(200, { success: true, data: { count: 1 } }))
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Lock February 2027' }))
    expect(fetch).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/every plan/i)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lock February 2027' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ organization_id: ORG, kind: 'month', period: '2027-02', action: 'lock' })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('cancelling the confirm posts nothing', () => {
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Lock February 2027' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('lists each missing figure from a 422 in words, never a raw key', async () => {
    fetch.mockReturnValue(reply(422, {
      success: false,
      error: 'Enter the missing figures first',
      missing: [
        { plan_id: 'plan-1', kind: 'month_figure', location_id: 'loc-a', measure: 'start_active' },
        { plan_id: 'plan-1', kind: 'cleanliness', location_id: null },
        { plan_id: 'plan-1', kind: 'pay', location_id: null },
      ],
    }))
    const { container } = draw()
    fireEvent.click(screen.getByRole('button', { name: 'Lock February 2027' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lock February 2027' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch('Enter the missing figures first')
    const feb = container.querySelector('[id="lock-2027-02"]')
    expect(within(feb).getByRole('link', { name: /members at the start of the month, Studio A/i }).getAttribute('href'))
      .toBe('/dashboard/plan/plan-1#enter-month_figure-2027-02-loc-a-start_active')
    expect(within(feb).getByRole('link', { name: /Cleanliness/ }).getAttribute('href')).toBe('/dashboard/plan/plan-1#enter-cleanliness-2027-02')
    expect(within(feb).getByText(/pay for the month/i)).toBeTruthy()
    expect(feb.textContent).not.toMatch(/start_active|month_figure|\bpay\b,/)
  })

  it('shows the route\'s refusal words', async () => {
    fetch.mockReturnValue(reply(409, { success: false, error: 'Lock January 2027 first' }))
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Lock February 2027' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lock February 2027' }))
    expect((await screen.findByRole('alert')).textContent).toMatch('Lock January 2027 first')
  })

  it('will not post a reopen without a reason', async () => {
    fetch.mockReturnValue(reply(200, { success: true, data: { count: 1 } }))
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Reopen January 2027' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reopen January 2027' }))
    expect(fetch).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('alert').textContent).toMatch(/say why/i)
    const reason = within(dialog).getByLabelText(/why is it reopened/i)
    expect(reason.getAttribute('aria-invalid')).toBe('true')
    fireEvent.change(reason, { target: { value: 'A figure was wrong' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reopen January 2027' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      organization_id: ORG, kind: 'month', period: '2027-01', action: 'reopen', reason: 'A figure was wrong',
    })
  })

  it('says when the locks could not be read, never that nothing is locked', () => {
    draw({ periods: null, error: true })
    expect(screen.getByText(/could not read/i)).toBeTruthy()
  })

  it('the confirm lands on Cancel, and warns when figures are still missing', () => {
    draw({ needs: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Lock February 2027' }))
    const dialog = screen.getByRole('dialog')
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(within(dialog).getByText(/figures are still missing; the lock will list them/i)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    cleanup()
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Lock February 2027' }))
    expect(within(screen.getByRole('dialog')).queryByText(/still missing/i)).toBeNull()
  })

  it('says a lock went through without a count when the route gives none', async () => {
    fetch.mockReturnValue(reply(200, { success: true, data: {} }))
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Lock February 2027' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Lock February 2027' }))
    expect((await screen.findByRole('status')).textContent).toBe('✓ February 2027 is locked.')
  })
})
