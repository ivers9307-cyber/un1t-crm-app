// @vitest-environment jsdom
//
// LOOK.4.9: what the class timer sends. Starting, pausing, skipping and
// stopping are one press each and never ask; only deleting a timer does.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => { throw new Error('none here') } }))
import { answerAsk } from '@/components/answer-ask.test-helper.js'
import TimerControlClient from './TimerControlClient.jsx'

const STRUCTURE = [{ kind: 'segment', label: 'Work', type: 'work', seconds: 600 }]
const T = { id: 't1', name: 'Tens', total_seconds: 600, structure: STRUCTURE, glofox_program: null }
const run = (status = 'running') => ({ id: 'r1', name: 'Tens', status, structure_snapshot: STRUCTURE, started_at: new Date().toISOString(), accumulated_pause_ms: 0, skip_offset_ms: 0, paused_at: status === 'paused' ? new Date().toISOString() : null })
let active, calls
beforeEach(() => {
  calls = []
  active = { success: true, run: null }
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (init?.method) {
      const body = init.body ? JSON.parse(init.body) : null
      calls.push([url, init.method, body])
      if (url === '/api/timer/runs') active = { success: true, run: run() }
      if (url.endsWith('/control')) active = { success: true, run: run({ pause: 'paused', stop: 'stopped' }[body.action] || 'running') }
      return { json: async () => ({ ...active, template: T }) }
    }
    return { json: async () => (url.includes('/active') ? active : { success: true, templates: [T] }) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const press = async (name) => fireEvent.click(await screen.findByRole('button', { name }))
const ctl = (action, direction) => ['/api/timer/runs/r1/control', 'POST', direction ? { action, direction } : { action }]

describe('TimerControlClient', () => {
  it('Start, Pause, Resume, Prev, Next and Stop each send one request and never ask', async () => {
    render(<TimerControlClient locationId="loc1" />)
    await press(/^Start/)
    await press('Pause')
    await press('Resume')
    await press('Next')
    await waitFor(() => expect(calls).toHaveLength(4))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Prev' }).disabled).toBe(false))
    await press('Prev')
    await waitFor(() => expect(calls).toHaveLength(5))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop' }).disabled).toBe(false))
    await press('Stop')
    await screen.findByText('Start a timer')
    expect(calls).toEqual([
      ['/api/timer/runs', 'POST', { location_id: 'loc1', template_id: 't1' }],
      ctl('pause'), ctl('resume'), ctl('skip', 'next'), ctl('skip', 'prev'), ctl('stop'),
    ])
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('a class that is on now offers its timer in one press', async () => {
    active = { success: true, run: null, suggested_template: T, live_class: { class_name: 'Lift' } }
    render(<TimerControlClient locationId="loc1" />)
    await screen.findByText(/Lift is on now/)
    await press('Load timer')
    await waitFor(() => expect(calls).toEqual([['/api/timer/runs', 'POST', { location_id: 'loc1', template_id: 't1' }]]))
  })
  it('Delete asks; No sends nothing, Yes deletes', async () => {
    render(<TimerControlClient locationId="loc1" />)
    await press(/^Delete/)
    expect(answerAsk(false).trim()).toBe('Delete this timer?')
    expect(calls).toEqual([])
    await press(/^Delete/)
    answerAsk(true)
    await waitFor(() => expect(calls).toEqual([['/api/timer/templates/t1', 'DELETE', null]]))
  })
  it('a preset is added whole', async () => {
    render(<TimerControlClient locationId="loc1" />)
    await press(/EMOM/)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0][2]).toEqual({ location_id: 'loc1', name: 'EMOM — 10 min', structure: [{ kind: 'round', count: 10, segments: [{ label: 'Minute', type: 'work', seconds: 60 }] }] })
  })
  it('the editor puts an edit and posts a new timer', async () => {
    render(<TimerControlClient locationId="loc1" />)
    await press(/^Edit/)
    fireEvent.change(screen.getByPlaceholderText('e.g. DR1VE intervals'), { target: { value: 'Tens again' } })
    fireEvent.change(screen.getByDisplayValue('600'), { target: { value: '90' } })
    await press('Save')
    await waitFor(() => expect(calls).toEqual([['/api/timer/templates/t1', 'PUT', { name: 'Tens again', structure: [{ ...STRUCTURE[0], seconds: 90 }], glofox_program: null }]]))
    await press(/New timer/)
    fireEvent.change(screen.getByPlaceholderText('e.g. DR1VE intervals'), { target: { value: 'Fresh' } })
    await press('Save')
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]).toMatchObject(['/api/timer/templates', 'POST', { location_id: 'loc1', name: 'Fresh', glofox_program: null }])
  })
})
