// @vitest-environment jsdom
//
// LOOK.4.9: what each action on the Hyrox planner sends: generate, finish a
// week, approve, save, send back, push to the TV, regenerate.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

let sessions
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('') }))
vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({
    from: (table) => {
      const q = {
        select: () => q, eq: () => q, order: () => q, limit: () => q,
        maybeSingle: async () => ({ data: BLOCK }),
        then: (ok) => Promise.resolve({ data: table === 'hyrox_sessions' ? sessions : [] }).then(ok),
      }
      return q
    },
  }),
}))
vi.mock('@/components/HyroxBoard', () => ({ default: () => <p>THE BOARD</p> }))

import HyroxPlanner from './HyroxPlanner.jsx'

const BLOCK = { id: 'b1', title: 'Winter', weeks: 2, sessions_per_week: 2, starts_on: '2026-12-14', difficulty_dial: 'mixed' }
const S = (id, week_no, slot, status, focus) => ({ id, week_no, slot, status, focus, phase: 'base', board: { format: 'EMOM', stations: [{ name: 'Row', target: '500 m' }] }, full_session: { main: `Main ${id}` } })
let calls
beforeEach(() => {
  sessions = [S('s1', 1, 1, 'draft', 'Engine'), S('s2', 1, 2, 'draft', 'Sled'), S('s3', 2, 1, 'approved', 'Tempo')]
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    calls.push([url, init.method, init.body ? JSON.parse(init.body) : null])
    return { ok: true, status: 200, json: async () => ({ success: true, data: { block: BLOCK, pushed: 2 } }) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const page = (props = {}) => render(<HyroxPlanner initialBlock={BLOCK} initialSessions={sessions} initialSettings={{ charter: '', houseStyle: '', styleExamples: [] }} locationId="loc1" canManage {...props} />)
const openSession = (focus) => { fireEvent.click(screen.getByRole('button', { name: new RegExp(focus) })); return within(screen.getByRole('dialog')) }

describe('HyroxPlanner: what each action sends', () => {
  it('Approve all approves the drafts of that week only', async () => {
    page()
    fireEvent.click(screen.getByRole('button', { name: /Approve all \(2\)/ }))
    await waitFor(() => expect(calls).toEqual([
      ['/api/hyrox/sessions/s1', 'PUT', { status: 'approved' }],
      ['/api/hyrox/sessions/s2', 'PUT', { status: 'approved' }],
    ]))
  })
  it('Finish week expands that week', async () => {
    page()
    fireEvent.click(screen.getByRole('button', { name: /Finish week/ }))
    await waitFor(() => expect(calls).toEqual([['/api/hyrox/blocks/b1/expand', 'POST', { week_no: 2 }]]))
  })
  it('a session: a changed target is sent with Save changes, then Approve', async () => {
    page()
    const d = openSession('Engine')
    fireEvent.change(d.getByDisplayValue('500 m'), { target: { value: '750 m' } })
    fireEvent.click(d.getByRole('button', { name: 'Save changes' }))
    const body = { focus: 'Engine', board: { format: 'EMOM', stations: [{ name: 'Row', target: '750 m' }] } }
    await waitFor(() => expect(calls).toEqual([['/api/hyrox/sessions/s1', 'PUT', body]]))
    await waitFor(() => expect(d.getByRole('button', { name: 'Approve' }).disabled).toBe(false))
    fireEvent.click(d.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(calls[1]).toEqual(['/api/hyrox/sessions/s1', 'PUT', { ...body, status: 'approved' }]))
  })
  it('a draft cannot be pushed; an approved one can, and says how many screens', async () => {
    page()
    expect(openSession('Engine').queryByRole('button', { name: 'Push to TV' })).toBeNull()
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Close', { selector: 'button' }))
    const d = openSession('Tempo')
    fireEvent.click(d.getByRole('button', { name: 'Push to TV' }))
    await d.findByText(/Live on the TV \(2 screens\)/)
    expect(calls).toEqual([['/api/hyrox/sessions/s3/push', 'POST', null]])
  })
  it('Send back to draft and Regenerate act on the open session', async () => {
    page()
    const d = openSession('Tempo')
    fireEvent.click(d.getByRole('button', { name: 'Send back to draft' }))
    await waitFor(() => expect(calls[0][2]).toMatchObject({ status: 'draft' }))
    await waitFor(() => expect(d.getByRole('button', { name: 'Regenerate' }).disabled).toBe(false))
    fireEvent.click(d.getByRole('button', { name: 'Regenerate' }))
    await waitFor(() => expect(calls[1]).toEqual(['/api/hyrox/sessions/s3/regenerate', 'POST', null]))
  })
  it('the TV preview draws the board and sends nothing', () => {
    page()
    fireEvent.click(openSession('Engine').getByRole('button', { name: 'Preview on TV' }))
    expect(screen.getByText('THE BOARD')).toBeTruthy()
    expect(calls).toEqual([])
  })
  it('Regenerate block asks first; Cancel sends nothing', async () => {
    page()
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate block' }))
    let d = within(screen.getByRole('dialog'))
    expect(d.getByText(/deletes every draft and approved session/)).toBeTruthy()
    fireEvent.click(d.getByRole('button', { name: 'Cancel' }))
    expect(calls).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate block' }))
    d = within(screen.getByRole('dialog'))
    fireEvent.click(d.getByRole('button', { name: 'Regenerate block' }))
    await waitFor(() => expect(calls).toEqual([['/api/hyrox/blocks/b1/regenerate', 'POST', null]]))
  })
  it('Generate block sends the form, then fills the first weeks one at a time', async () => {
    page({ initialBlock: null, initialSessions: [] })
    fireEvent.change(screen.getByLabelText('Start date (week 1 Monday)'), { target: { value: '2026-12-14' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fri' }))
    fireEvent.click(screen.getByRole('button', { name: 'Generate block' }))
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls).toEqual([
      ['/api/hyrox/blocks', 'POST', { location_id: 'loc1', starts_on: '2026-12-14', session_weekdays: [3, 5, 7], difficulty_dial: 'mixed', auto_tune_enabled: false, expand_weeks: 2 }],
      ['/api/hyrox/blocks/b1/expand', 'POST', { week_no: 1 }],
      ['/api/hyrox/blocks/b1/expand', 'POST', { week_no: 2 }],
    ])
  })
  it('without canManage: no generating, no house style, approving stays', () => {
    page({ canManage: false })
    expect(screen.queryByRole('button', { name: /Regenerate block|Finish week|Generate/ })).toBeNull()
    expect(screen.queryByText(/House style/)).toBeNull()
    expect(screen.getByRole('button', { name: /Approve all/ })).toBeTruthy()
  })
})
