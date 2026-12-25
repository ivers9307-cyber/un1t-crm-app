// @vitest-environment jsdom
//
// LOOK.4: the promo codes screen. Deleting asks first in a dialog, and a list
// that could not be read never claims there are no codes.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'
import PromoCodesManager from './PromoCodesManager.jsx'

const CODE = { id: 'c1', code: 'SUMMER25', discount_type: 'fixed', discount_value: 1000, max_redemptions: 5, redeemed_count: 2, member_only: true, active: true, event_id: 'e1', expires_at: null }

function stub(list) {
  const writes = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
    const method = opts?.method || 'GET'
    if (method !== 'GET') { writes.push([method, String(url), opts.body ? JSON.parse(opts.body) : null]); return { ok: true, json: async () => ({ success: true, data: { ...CODE, active: false } }) } }
    return list
  }))
  return writes
}
const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('PromoCodesManager', () => {
  it('shows what a code does, and counts the codes it read', async () => {
    stub(ok([CODE]))
    render(<PromoCodesManager events={[{ id: 'e1', name: 'Winter Relay' }]} />)
    const row = (await screen.findByText('SUMMER25')).closest('li')
    for (const t of ['€10.00 off', 'Active', 'Members only', 'Winter Relay', 'Used 2 of 5', 'Never expires']) expect(row.textContent).toContain(t)
    expect(screen.getByText('Codes (1)')).toBeTruthy()
  })

  it('deletes only after the dialog is confirmed', async () => {
    const writes = stub(ok([CODE]))
    render(<PromoCodesManager />)
    await screen.findByText('SUMMER25')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('dialog').textContent).toContain('Past redemptions keep their record.')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(writes).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete code' }))
    await waitFor(() => expect(screen.queryByText('SUMMER25')).toBeNull())
    expect(writes).toEqual([['DELETE', '/api/promo-codes/c1', null]])
  })

  it('Deactivate sends the opposite of what the code is', async () => {
    const writes = stub(ok([CODE]))
    render(<PromoCodesManager />)
    fireEvent.click(await screen.findByRole('button', { name: 'Deactivate' }))
    await screen.findByText('Inactive')
    expect(writes).toEqual([['PATCH', '/api/promo-codes/c1', { active: false }]])
  })

  it('a failed read says so, with no count and no "No promo codes yet"', async () => {
    stub({ ok: false, status: 500, json: async () => ({ success: false, error: 'Could not load codes.' }) })
    render(<PromoCodesManager />)
    expect((await screen.findByRole('alert')).textContent).toBe('Could not load codes.')
    expect(screen.queryByText('No promo codes yet')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Codes' })).toBeTruthy()
  })

  it('a new fixed code is sent in cents, with only the fields filled in', async () => {
    const writes = stub(ok([]))
    render(<PromoCodesManager />)
    await screen.findByText('No promo codes yet')
    fireEvent.change(screen.getByPlaceholderText('SUMMER25'), { target: { value: 'crew5' } })
    fireEvent.change(screen.getByLabelText('Discount type'), { target: { value: 'fixed' } })
    fireEvent.change(screen.getByLabelText(/^Discount \(€\)/), { target: { value: '5.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create code' }))
    await screen.findByText('Code created.')
    expect(writes).toEqual([['POST', '/api/promo-codes', { code: 'CREW5', discount_type: 'fixed', discount_value: 550 }]])
  })
})
