// @vitest-environment jsdom
//
// LOOK.5: what approving and rejecting a draft rota sends, and what the owner
// is told. The page is only refreshed once the owner has read the message.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import RosterApprovalActions from './RosterApprovalActions'
import { answerAsk } from './answer-ask.test-helper'

let sent
function setUp(reply = { success: true }, { ok = true, drop = false } = {}) {
  sent = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    sent.push([opts.method, url, opts.body ? JSON.parse(opts.body) : null])
    if (drop) throw new TypeError('Failed to fetch')
    return { ok, status: ok ? 200 : 409, json: async () => reply }
  }))
  render(<RosterApprovalActions rosterId="ros1" canApprove />)
}
const press = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }
async function approve(yes = true) {
  await press('Approve & publish')
  await act(async () => { answerAsk(yes) })
}
async function reject({ yes = true, note = '' } = {}) {
  await press('Reject')
  expect(screen.getByText(/The draft is deleted/)).toBeTruthy()
  if (note) fireEvent.change(screen.getByRole('textbox'), { target: { value: note } })
  await press(yes ? 'Reject and delete draft' : 'Back')
}

beforeEach(() => refresh.mockClear())
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('RosterApprovalActions', () => {
  it('approves with one POST and no body, then refreshes', async () => {
    setUp()
    await approve()
    expect(sent).toEqual([['POST', '/api/schedule/rosters/ros1/approve', null]])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the owner says no', async () => {
    setUp()
    await approve(false)
    await reject({ yes: false })
    expect(sent).toEqual([])
  })

  it('rejects with the reason, or null without one', async () => {
    setUp()
    await reject({ note: 'Too many hours on Friday' })
    await reject()
    expect(sent).toEqual([
      ['POST', '/api/schedule/rosters/ros1/reject', { note: 'Too many hours on Friday' }],
      ['POST', '/api/schedule/rosters/ros1/reject', { note: null }],
    ])
  })

  it('says the figures that changed, and any warning', async () => {
    setUp({ success: true, projection_changed: true, previous_projection: { projected_contractor_eur: 100 }, current_projection: { projected_contractor_eur: 250 }, warning: 'Two shifts were not tagged.' })
    await approve()
    const told = screen.getByRole('dialog', { name: 'Roster approved' })
    expect(told.textContent).toContain('250.00')
    expect(told.textContent).toContain('Two shifts were not tagged.')
    expect(refresh).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(within(told).getAllByRole('button', { name: 'Close' }).at(-1)) })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('a refusal or a dropped connection is said, and nothing is refreshed', async () => {
    setUp({ success: false, error: 'Not your studio' }, { ok: false })
    await approve()
    expect(screen.getByRole('alert').textContent).toContain('Not your studio')
    cleanup()
    setUp(null, { drop: true })
    await reject({ note: 'Too many hours' })
    expect(screen.getByRole('alert').textContent).toContain('Network error, the roster was not rejected.')
    expect(screen.getByRole('textbox').value).toBe('Too many hours')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('someone who cannot approve sees no buttons', () => {
    render(<RosterApprovalActions rosterId="ros1" canApprove={false} />)
    expect(screen.getByText('Owner approval required')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
