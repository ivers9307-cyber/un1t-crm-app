// @vitest-environment jsdom
//
// LOOK.5: what declining, cancelling and withdrawing sends from the Time off
// and Swaps pages, and that a no sends nothing.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }))

import TimeOffManager from './TimeOffManager.jsx'
import SwapRequestsManager from './SwapRequestsManager.jsx'
import { answerAsk } from './answer-ask.test-helper'

const at = (id, role) => ({ id, role, employment_type: 'fte', activeLocation: { id: 'loc1', name: 'Studio One' } })
const REQUEST = { id: 'r1', profile_id: 'other', type: 'holiday', status: 'pending', start_date: '2026-10-05', end_date: '2026-10-07', total_days: 3, profiles: { full_name: 'Sam Demo' } }
const SWAP = {
  id: 's1', status: 'awaiting_approval', requester_id: 'other', requester: { full_name: 'Sam Demo' },
  requester_shift: { shift_date: '2026-06-01', shift_templates: { name: 'Morning', start_time: '06:00:00', end_time: '14:00:00' } },
}

async function setUp(ui, rows, reply = { success: true, data: {} }) {
  const sent = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    if (opts.method) {
      sent.push([opts.method, url, opts.body ? JSON.parse(opts.body) : null])
      return { ok: reply.success, status: reply.success ? 200 : 409, json: async () => reply }
    }
    return { ok: true, status: 200, json: async () => ({ success: true, data: url.includes('allowances') ? null : url.includes('/api/staff') ? [] : rows }) }
  }))
  await act(async () => { render(ui) })
  return sent
}
const press = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }
const answer = async (yes) => { let words; await act(async () => { words = answerAsk(yes) }); return words }

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Time off', () => {
  it('rejects with the reason, or null without one; Back sends nothing', async () => {
    const sent = await setUp(<TimeOffManager user={at('me', 'manager')} canApprove />, [REQUEST])
    await press('Reject Holiday request from Sam Demo')
    fireEvent.change(screen.getByLabelText('Reason for rejection (optional)'), { target: { value: 'We are short that week' } })
    await press('Back')
    expect(sent).toEqual([])
    await press('Reject Holiday request from Sam Demo')
    fireEvent.change(screen.getByLabelText('Reason for rejection (optional)'), { target: { value: 'We are short that week' } })
    await press('Reject')
    await press('Reject Holiday request from Sam Demo')
    await press('Reject')
    expect(sent).toEqual([
      ['PUT', '/api/schedule/time-off/r1', { status: 'rejected', review_note: 'We are short that week' }],
      ['PUT', '/api/schedule/time-off/r1', { status: 'rejected', review_note: null }],
    ])
  })

  it('a refused rejection says why and keeps the reason', async () => {
    await setUp(<TimeOffManager user={at('me', 'manager')} canApprove />, [REQUEST], { success: false, error: 'Already decided' })
    await press('Reject Holiday request from Sam Demo')
    fireEvent.change(screen.getByLabelText('Reason for rejection (optional)'), { target: { value: 'Short that week' } })
    await press('Reject')
    expect(screen.getByRole('alert').textContent).toBe('Already decided')
    expect(screen.getByLabelText('Reason for rejection (optional)').value).toBe('Short that week')
  })

  it('Reject comes before Approve', async () => {
    await setUp(<TimeOffManager user={at('me', 'manager')} canApprove />, [REQUEST])
    const names = screen.getAllByRole('button').map((b) => b.textContent)
    expect(names.indexOf('Reject')).toBeLessThan(names.indexOf('Approve'))
    expect(names).toContain('Approve')
  })

  it('cancels my own waiting request after a yes', async () => {
    const sent = await setUp(<TimeOffManager user={at('other', 'staff')} canApprove={false} />, [REQUEST])
    await press('Cancel Holiday request from Sam Demo')
    await answer(false)
    expect(sent).toEqual([])
    await press('Cancel Holiday request from Sam Demo')
    await answer(true)
    expect(sent).toEqual([['PUT', '/api/schedule/time-off/r1', { status: 'cancelled' }]])
  })

  it('a master cancels their own approved leave outright, after a yes', async () => {
    const sent = await setUp(<TimeOffManager user={at('other', 'master')} canApprove />, [{ ...REQUEST, status: 'approved', can_request_cancel: true, cancel_needs_owner: false }])
    await press('Cancel approved Holiday request from Sam Demo')
    expect(await answer(false)).toContain('Any holiday days go back to your allowance.')
    expect(sent).toEqual([])
    await press('Cancel approved Holiday request from Sam Demo')
    await answer(true)
    expect(sent).toEqual([['PUT', '/api/schedule/time-off/r1', { status: 'cancelled' }]])
  })
})

describe('Swaps', () => {
  it('rejects with the reason typed, or null without one; Back sends nothing', async () => {
    const sent = await setUp(<SwapRequestsManager user={at('me', 'manager')} />, [SWAP])
    await press('Reject')
    await press('Back')
    expect(sent).toEqual([])
    await press('Reject')
    fireEvent.change(screen.getByLabelText('Reason for rejection (optional)'), { target: { value: 'Not enough cover' } })
    await press('Reject')
    await press('Reject')
    await press('Reject')
    expect(sent).toEqual([
      ['PUT', '/api/schedule/swaps/s1', { status: 'rejected', review_note: 'Not enough cover' }],
      ['PUT', '/api/schedule/swaps/s1', { status: 'rejected', review_note: null }],
    ])
  })

  it('a refused rejection says why and keeps the reason', async () => {
    await setUp(<SwapRequestsManager user={at('me', 'manager')} />, [SWAP], { success: false, error: 'Already decided' })
    await press('Reject')
    fireEvent.change(screen.getByLabelText('Reason for rejection (optional)'), { target: { value: 'No cover' } })
    await press('Reject')
    expect(screen.getByRole('alert').textContent).toBe('Already decided')
    expect(screen.getByLabelText('Reason for rejection (optional)').value).toBe('No cover')
  })

  it('staff cancel their own request, and cannot decide it', async () => {
    const sent = await setUp(<SwapRequestsManager user={at('other', 'staff')} />, [SWAP])
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    await press('Cancel')
    expect(sent).toEqual([['PUT', '/api/schedule/swaps/s1', { status: 'cancelled' }]])
  })

  it('staff have no buttons on someone else’s request', async () => {
    await setUp(<SwapRequestsManager user={at('me', 'staff')} />, [SWAP])
    expect(screen.queryByRole('button', { name: /^(Approve|Reject|Cancel)$/ })).toBeNull()
  })
})
