// @vitest-environment jsdom
// INCPLAN.2 — one small form per kind of figure. A figure already entered asks for a reason before it
// is sent; a figure another plan already holds is asked for one by the route (422), and the form asks
// in turn rather than failing.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('next/link', () => ({ default: ({ children, href }) => <a href={href}>{children}</a> }))

import {
  CleanlinessForm, PassFailForm, ProfitGateForm, EventCostForm, DebtBalanceForm, BaseRiseForm, MonthFigureForm, WithdrawForm,
  REASON_NEEDED, reasonWords,
} from './InputForms'

const reply = (status, body) => ({ ok: status < 300, status, json: async () => body })
let fetchMock
beforeEach(() => {
  refresh.mockClear()
  fetchMock = vi.fn(async () => reply(201, { success: true, data: [] }))
  global.fetch = fetchMock
})
afterEach(() => { cleanup(); delete global.fetch })

const common = { planId: 'plan-1', names: { 'u-1': 'Admin Example' }, zone: 'UTC' }
const sentBody = (i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body)

describe('InputForms', () => {
  it('a first entry posts the figure with no reason', async () => {
    render(<CleanlinessForm {...common} period="2027-01" locationId={null} current={null} />)
    fireEvent.change(screen.getByLabelText(/score/i), { target: { value: '85' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/incentive-plans/plan-1/inputs')
    expect(sentBody()).toEqual({ kind: 'cleanliness', period: '2027-01', location_id: null, value: { score: 85 } })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/saved/i))
  })

  it('a second entry shows the figure held, who entered it and when, and asks for a reason before it submits', async () => {
    const current = { kind: 'cleanliness', location_id: null, period: '2027-01', value: { score: 80 }, entered_by: 'u-1', entered_at: '2027-02-01T10:00:00Z', reason: null }
    render(<CleanlinessForm {...common} period="2027-01" locationId={null} current={current} />)
    expect(screen.getByText(/80%/)).toBeTruthy()
    expect(screen.getByText(/Admin Example/)).toBeTruthy()
    expect(screen.getByText(/1 Feb 2027/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/score/i), { target: { value: '85' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/why/i)

    fireEvent.change(screen.getByLabelText(/why/i), { target: { value: 'Made-up correction' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(sentBody()).toMatchObject({ value: { score: 85 }, reason: 'Made-up correction' })
  })

  it('when the route asks for a reason (another plan holds the figure), shows the reason field and lets the person send again', async () => {
    fetchMock.mockResolvedValueOnce(reply(422, { success: false, error: REASON_NEEDED }))
    render(<CleanlinessForm {...common} period="2027-01" locationId={null} current={null} />)
    expect(screen.queryByLabelText(/why/i)).toBeNull()
    fireEvent.change(screen.getByLabelText(/score/i), { target: { value: '85' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    const why = await screen.findByLabelText(/why/i)
    expect(screen.getByRole('alert').textContent).toMatch(/already/i)
    expect(refresh).not.toHaveBeenCalled()
    // Focus moves in an effect, which React may run after the text is already on screen.
    await waitFor(() => expect(document.activeElement).toBe(why))

    fireEvent.change(why, { target: { value: 'Made-up reason' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(sentBody(1)).toMatchObject({ value: { score: 85 }, reason: 'Made-up reason' })
  })

  it('shows any other refusal as the route words it', async () => {
    fetchMock.mockResolvedValueOnce(reply(422, { success: false, error: 'That month is locked' }))
    render(<CleanlinessForm {...common} period="2027-01" locationId={null} current={null} />)
    fireEvent.change(screen.getByLabelText(/score/i), { target: { value: '85' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect((await screen.findByRole('alert')).textContent).toMatch('That month is locked')
    expect(screen.queryByLabelText(/why/i)).toBeNull()
  })

  it('the communication form shows each studio\'s churn for that month beside the tick', () => {
    render(<PassFailForm {...common} kind="communication" period="2027-01" locationId={null} current={null}
      churn={[{ studio: 'Studio A', pct: 2.5 }, { studio: 'Studio B', pct: null }]} />)
    expect(screen.getByText(/Studio A/).textContent).toMatch(/2\.5%/)
    expect(screen.getByText(/Studio B/).textContent).toMatch(/Not tracked yet/)
    expect(screen.getByRole('radio', { name: 'Met' })).toBeTruthy()
  })

  it('a sign-off posts passed or not', async () => {
    render(<PassFailForm {...common} kind="coaching" period="2027-Q1" locationId="loc-a" current={null} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Not met' }))
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(sentBody()).toEqual({ kind: 'coaching', period: '2027-Q1', location_id: 'loc-a', value: { passed: false } })
  })

  it('words the route\'s ask for a reason by whether the figure is shared', async () => {
    expect(reasonWords('cleanliness')).toMatch(/another plan/i)
    expect(reasonWords('profit_gate')).toMatch(/another plan/i)
    expect(reasonWords('debt_balance')).not.toMatch(/another plan/i)
    expect(reasonWords('coaching')).toMatch(/already entered/i)
    fetchMock.mockResolvedValueOnce(reply(422, { success: false, error: REASON_NEEDED }))
    render(<DebtBalanceForm {...common} />)
    fireEvent.change(screen.getByLabelText('Balance on'), { target: { value: '2027-01-31' } })
    fireEvent.change(screen.getByLabelText('Balance (€)'), { target: { value: '1000' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await screen.findByLabelText(/why/i)
    expect(screen.getByRole('alert').textContent).toMatch(/already entered/i)
    expect(screen.getByRole('alert').textContent).not.toMatch(/another plan/i)
  })

  it('the profit gate takes a loss as a negative result', async () => {
    render(<ProfitGateForm {...common} period="2027-Q1" current={null} />)
    fireEvent.change(screen.getByLabelText(/minimum/i), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText(/result/i), { target: { value: '-1000' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(sentBody()).toEqual({ kind: 'profit_gate', period: '2027-Q1', location_id: null, value: { minimum: 0, result: -1000 } })
  })

  it('the profit gate still refuses a negative minimum', () => {
    render(<ProfitGateForm {...common} period="2027-Q1" current={null} />)
    fireEvent.change(screen.getByLabelText(/minimum/i), { target: { value: '-5' } })
    fireEvent.change(screen.getByLabelText(/result/i), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/minimum/i)
  })

  it('the profit gate form says it is saved to every plan', () => {
    render(<ProfitGateForm {...common} period="2027-Q1" current={null} />)
    expect(screen.getByText(/saved to every plan/i)).toBeTruthy()
  })

  it('the event cost form names the event and its sales', async () => {
    render(<EventCostForm {...common} event={{ id: 'ev-1', name: 'Made-up race', race_date: '2027-02-10', location_id: 'loc-a', sales: 1000 }} current={null} />)
    expect(screen.getByText(/Made-up race/)).toBeTruthy()
    expect(screen.getByText(/€1,000\.00/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/cost/i), { target: { value: '250' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(sentBody()).toEqual({ kind: 'event_cost', period: 'event:ev-1', location_id: 'loc-a', value: { cost: 250 } })
  })

  it('after a save, the status and focus survive the form being remounted with the new row', async () => {
    const { rerender } = render(<CleanlinessForm {...common} title="Cleanliness, January 2027" period="2027-01" locationId={null} current={null} />)
    fireEvent.change(screen.getByLabelText(/score/i), { target: { value: '85' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    const status = screen.getByRole('status')
    const heading = screen.getByRole('heading', { name: 'Cleanliness, January 2027' })
    expect(document.activeElement).toBe(heading)
    const saved = { kind: 'cleanliness', location_id: null, period: '2027-01', value: { score: 85 }, entered_by: 'u-1', entered_at: '2027-02-02T10:00:00Z', reason: null }
    rerender(<CleanlinessForm {...common} title="Cleanliness, January 2027" period="2027-01" locationId={null} current={saved} />)
    expect(screen.getByRole('status')).toBe(status)
    expect(status.textContent).toMatch(/saved/i)
    expect(document.activeElement).toBe(heading)
    expect(screen.getByText(/85%/)).toBeTruthy()
  })

  it('a locked month\'s figure is read-only: what is held, "Locked", and the way to the lock panel (INCPLAN.3)', () => {
    const current = { kind: 'cleanliness', location_id: null, period: '2027-01', value: { score: 80 }, entered_by: 'u-1', entered_at: '2027-02-01T10:00:00Z', reason: null }
    render(<CleanlinessForm {...common} title="Cleanliness, January 2027" period="2027-01" locationId={null} current={current} lockedHref="/settings/incentive-plans#lock-2027-01" />)
    expect(screen.getByText('Locked')).toBeTruthy()
    expect(screen.getByText(/80%/)).toBeTruthy()
    expect(screen.queryAllByRole('form').length).toBe(0)
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull()
    expect(screen.getByRole('link', { name: /lock panel/i }).getAttribute('href')).toBe('/settings/incentive-plans#lock-2027-01')
  })

  it('a month-end count is a whole number and always needs a reason (INCPLAN.3)', async () => {
    render(<MonthFigureForm {...common} title="Active members, Studio A, January 2027" period="2027-01" locationId="loc-a" measure="active" measureWords="active members" current={null} />)
    const count = screen.getByLabelText(/number of active members/i)
    fireEvent.change(count, { target: { value: '40.5' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/whole number/i)
    fireEvent.change(count, { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/by hand/i)
    fireEvent.change(screen.getByLabelText(/why is it entered by hand/i), { target: { value: 'The record was down that day' } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(sentBody()).toEqual({
      kind: 'month_figure', period: '2027-01', location_id: 'loc-a', value: { measure: 'active', value: 40 }, reason: 'The record was down that day',
    })
  })

  it('a delivered base rise can be withdrawn, only with a reason (INCPLAN.3)', async () => {
    const current = { kind: 'base_rise', location_id: null, period: 'plan', value: { delivered_on: '2027-01-10' }, entered_by: 'u-1', entered_at: '2027-01-11T10:00:00Z', reason: null }
    render(<BaseRiseForm {...common} current={current} />)
    fireEvent.click(screen.getByRole('button', { name: /withdraw base rise/i }))
    expect(document.activeElement).toBe(screen.getByLabelText(/why is it withdrawn/i))
    fireEvent.click(screen.getByRole('button', { name: /^withdraw$/i }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/say why it is withdrawn/i)
    fireEvent.change(screen.getByLabelText(/why is it withdrawn/i), { target: { value: 'Entered by mistake' } })
    fireEvent.click(screen.getByRole('button', { name: /^withdraw$/i }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(sentBody()).toEqual({ kind: 'base_rise', period: 'plan', location_id: null, value: { withdrawn: true }, reason: 'Entered by mistake' })
  })

  it('a withdrawn base rise offers no second withdrawal, and shows the route\'s refusal words', async () => {
    const withdrawn = { kind: 'base_rise', location_id: null, period: 'plan', value: { withdrawn: true }, entered_by: 'u-1', entered_at: '2027-01-12T10:00:00Z', reason: 'Entered by mistake' }
    render(<BaseRiseForm {...common} current={withdrawn} />)
    expect(screen.queryByRole('button', { name: /withdraw/i })).toBeNull()
    cleanup()
    fetchMock.mockResolvedValueOnce(reply(422, { success: false, error: 'Reopen the months back to January 2027 first' }))
    render(<WithdrawForm planId="plan-1" kind="debt_milestone" period="m1" what="Milestone 1" />)
    fireEvent.click(screen.getByRole('button', { name: /withdraw milestone 1/i }))
    fireEvent.change(screen.getByLabelText(/why is it withdrawn/i), { target: { value: 'Entered by mistake' } })
    fireEvent.click(screen.getByRole('button', { name: /^withdraw$/i }))
    expect((await screen.findByRole('alert')).textContent).toMatch('Reopen the months back to January 2027 first')
  })
})
