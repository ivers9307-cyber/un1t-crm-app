// @vitest-environment jsdom
//
// LOOK.4.8: what the race adjust window sends for times and penalties.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import RaceAdjustModal from './RaceAdjustModal.jsx'

const REG = { id: 'r1', race_started_at: '2026-06-01T09:00:00.000Z', race_finished_at: '2026-06-01T09:40:10.000Z', penalties: [{ id: 'p1', seconds: 30, reason: 'Lap missed' }, { id: 'p2', seconds: -15, reason: 'Held at the start' }] }
let calls, onChanged, onClose
beforeEach(() => {
  calls = []
  onChanged = vi.fn()
  onClose = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url, init) => { calls.push([url, init.method, init.body ? JSON.parse(init.body) : null]); return { ok: true, status: 200, json: async () => ({ success: true }) } }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const open = (reg = REG) => render(<RaceAdjustModal open registration={reg} teamName="Low Tides" onClose={onClose} onChanged={onChanged} />)
const times = () => [...document.querySelectorAll('input[type="datetime-local"]')]

describe('RaceAdjustModal', () => {
  it('unchanged times are sent back as the same instants', async () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Save times' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(calls).toEqual([['/api/registrations/r1/race-edit', 'PATCH', { started_at: REG.race_started_at, finished_at: REG.race_finished_at }]])
  })
  it('Clear (un-finish) empties the finish and is sent only on Save', async () => {
    open()
    fireEvent.click(screen.getByText('Clear (un-finish)'))
    expect(calls).toEqual([])
    expect(times()[1].value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Save times' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0][2]).toEqual({ started_at: REG.race_started_at, finished_at: null })
  })
  it('a penalty is sent with its sign and reason', async () => {
    open()
    fireEvent.change(screen.getByPlaceholderText('+30'), { target: { value: '-20' } })
    fireEvent.change(screen.getByPlaceholderText(/Reason/), { target: { value: ' Held up ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(calls).toEqual([['/api/registrations/r1/penalties', 'POST', { seconds: -20, reason: 'Held up' }]]))
  })
  it('a penalty with no seconds or no reason is not sent', () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByText(/enter a non-zero seconds value/)).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('+30'), { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByText(/a reason is required/)).toBeTruthy()
    expect(calls).toEqual([])
  })
  it('removing a penalty DELETEs that one', async () => {
    open()
    fireEvent.click(screen.getAllByTitle('Remove penalty')[1])
    await waitFor(() => expect(calls).toEqual([['/api/registrations/r1/penalties/p2', 'DELETE', null]]))
  })
  it('a board refresh with the same times keeps what is being typed', () => {
    const { rerender } = open()
    fireEvent.change(screen.getByPlaceholderText('+30'), { target: { value: '45' } })
    rerender(<RaceAdjustModal open registration={{ ...REG, penalties: [] }} teamName="Low Tides" onClose={onClose} onChanged={onChanged} />)
    expect(screen.getByPlaceholderText('+30').value).toBe('45')
  })
})
