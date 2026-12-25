// @vitest-environment jsdom
//
// What the WhatsApp templates list sends: Delete, the group box, Refresh.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react'
import { stubFetch, LOST } from '../../tests/helpers/fetch-log.js'

vi.mock('@/lib/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel }
  return { createBrowserClient: () => ({ channel: () => channel, removeChannel: () => {} }) }
})

import WhatsappTemplatesList from './WhatsappTemplatesList.jsx'

const T = [
  { id: 't1', name: 'promo_x', status: 'REJECTED', category: 'MARKETING', language: 'en', display_group: null, rejection_reason: 'INVALID_FORMAT' },
  { id: 't2', name: 'first_visit', status: 'APPROVED', category: 'UTILITY', language: 'en', display_group: 'Bookings', quality_rating: 'GREEN' },
]
const LIST = '/api/whatsapp/templates?location_id=loc-1'
let write
let read
let log
beforeEach(() => {
  write = () => ({ success: true })
  read = () => ({ success: true, templates: T })
  log = stubFetch((method, url, body) => (method === 'GET' ? read(url) : write(method, url, body)))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const open = async () => { render(<WhatsappTemplatesList locationId="loc-1" canManage />); await screen.findByText('promo_x') }
const box = (i = 0) => screen.getAllByPlaceholderText(/Group/)[i]

describe('WhatsappTemplatesList: what it sends', () => {
  it('opening is one read, never a refresh from Meta', async () => {
    await open()
    expect(log.reads).toEqual([LIST])
    expect(log.writes).toEqual([])
  })

  it('Refresh from Meta: one read with sync, and a problem is said beside the old list', async () => {
    await open()
    read = () => ({ success: true, templates: T, sync_error: 'Meta did not answer' })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Refresh from Meta/ })) })
    expect(log.reads).toEqual([LIST, `${LIST}&sync=true`])
    expect(screen.getByText(/Meta did not answer/)).toBeTruthy()
    expect(screen.getByText('promo_x')).toBeTruthy()
  })

  it('Delete asks first: no sends nothing, yes sends one DELETE and drops the row', async () => {
    await open()
    let yes = false
    vi.stubGlobal('confirm', () => yes)
    const reply = async (name) => { const d = screen.queryByRole('dialog'); if (d) await act(async () => { fireEvent.click(within(d).getByRole('button', { name })) }) }
    const bin = () => screen.getAllByTitle('Delete template')[1]
    fireEvent.click(bin())
    await reply('Cancel')
    expect(log.writes).toEqual([])
    yes = true
    fireEvent.click(bin())
    await reply(/Delete/)
    await waitFor(() => expect(screen.queryByText('promo_x')).toBeNull())
    expect(log.writes).toEqual([['DELETE', '/api/whatsapp/templates/t1', null]])
    expect(screen.getByText('first_visit')).toBeTruthy()
  })

  it('a refused Delete says why and keeps the row', async () => {
    write = () => ({ status: 409, json: { success: false, error: 'Used by an automation' } })
    await open()
    vi.stubGlobal('confirm', () => true)
    fireEvent.click(screen.getAllByTitle('Delete template')[1])
    const d = screen.queryByRole('dialog')
    if (d) await act(async () => { fireEvent.click(within(d).getByRole('button', { name: /Delete/ })) })
    expect(await screen.findByText(/Not deleted.*Used by an automation/)).toBeTruthy()
    expect(screen.getByText('promo_x')).toBeTruthy()
  })

  it('the group saves when you leave the box, once, only if it changed; empty clears it', async () => {
    await open()
    // Grouped rows come first, so the box is found by its value.
    const grouped = screen.getByDisplayValue('Bookings')
    fireEvent.blur(grouped)
    fireEvent.change(grouped, { target: { value: 'Bookings ' } })
    fireEvent.blur(grouped)
    expect(log.writes).toEqual([])
    fireEvent.change(grouped, { target: { value: '' } })
    await act(async () => { fireEvent.blur(grouped) })
    expect(log.writes).toEqual([['PUT', '/api/whatsapp/templates/t2', { display_group: null }]])
    expect(log.reads).toEqual([LIST, LIST])
    expect(box()).toBeTruthy()
  })

  it('a group that did not save stays in its box and says so', async () => {
    write = () => ({ status: 500, json: { success: false, error: 'Down for a moment' } })
    await open()
    const grouped = screen.getByDisplayValue('Bookings')
    fireEvent.change(grouped, { target: { value: 'Leads' } })
    await act(async () => { fireEvent.blur(grouped) })
    expect(screen.getByRole('alert').textContent).toMatch(/first_visit.*not saved.*Down for a moment/)
    expect(screen.getByDisplayValue('Leads')).toBeTruthy()
    expect(log.writes).toHaveLength(1)
  })

  it.each([['a refusal', () => ({ status: 500, json: { success: false } })], ['a lost connection', () => LOST]])('%s on the first read is said, never "no templates"', async (_l, a) => {
    read = a
    render(<WhatsappTemplatesList locationId="loc-1" canManage />)
    expect(screen.queryByText(/No WhatsApp templates yet/)).toBeNull()
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be loaded/)
    expect(screen.queryByText(/No WhatsApp templates yet/)).toBeNull()
    read = () => ({ success: true, templates: T })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
    expect(screen.getByText('promo_x')).toBeTruthy()
  })

  it('says there are none only when the answer was none', async () => {
    read = () => ({ success: true, templates: [] })
    render(<WhatsappTemplatesList locationId="loc-1" canManage />)
    expect(await screen.findByText('No WhatsApp templates yet.')).toBeTruthy()
  })
})
