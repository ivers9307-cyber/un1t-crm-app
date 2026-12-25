// @vitest-environment jsdom
//
// LOOK.5: what each expense claim button sends, who has which button, and how
// a receipt is opened.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'
import ExpensesManager from './ExpensesManager.jsx'

const LOCATIONS = [{ id: 'loc1', name: 'Studio One' }, { id: 'loc2', name: 'Studio Two' }]
const CLAIM = {
  id: 'c1', profile_id: 'me', status: 'draft', period_start: '2026-11-01', total_amount: 84.5, total_vat_amount: 12.3, item_count: 2,
  profile: { full_name: 'Sam Demo' }, location: { name: 'Studio One', timezone: 'Europe/Dublin' },
}
const ITEMS = [{ id: 'i1', expense_date: '2026-11-04', category: 'travel', vendor: 'City Taxis', description: 'To the supplier', amount: 84.5, vat_amount: 12.3, receipt_path: 'x.pdf' }]

async function setUp({ claim = {}, isFte = true, isApprover = false, write = () => ({ success: true, data: { id: 'c1' } }) } = {}) {
  const sent = []
  const row = { ...CLAIM, ...claim }
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    if (opts.method) {
      sent.push([opts.method, url, opts.body instanceof FormData ? Object.fromEntries(opts.body.entries()) : opts.body ? JSON.parse(opts.body) : null])
      return { ok: true, status: 200, json: async () => write(url) }
    }
    if (url.endsWith('/receipt')) return { ok: true, json: async () => ({ success: true, url: 'https://files.example.test/r.pdf' }) }
    if (url.startsWith('/api/expenses?')) return { ok: true, json: async () => ({ success: true, data: [row] }) }
    return { ok: true, json: async () => ({ success: true, data: { ...row, items: ITEMS } }) }
  }))
  await act(async () => { render(<ExpensesManager userId="me" isFte={isFte} isApprover={isApprover} locations={LOCATIONS} />) })
  return sent
}
const open = async () => { await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /November 2026/ })) }) }
const press = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('my own claim', () => {
  it('shows the total and VAT, and submits a draft', async () => {
    const sent = await setUp()
    await open()
    expect(screen.getAllByText('€84.50').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/€12\.30/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /^(Approve|Decline|Revoke)$/ })).toBeNull()
    await press(/Submit for approval/)
    expect(sent).toEqual([['POST', '/api/expenses/c1/submit', null]])
  })

  it('removes an item only after a yes', async () => {
    const sent = await setUp()
    await open()
    await press('Remove City Taxis, €84.50')
    await press('Keep it')
    expect(sent).toEqual([])
    await press('Remove City Taxis, €84.50')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remove item' })) })
    expect(sent).toEqual([['DELETE', '/api/expenses/c1/items/i1', null]])
  })

  it('adds an item with its receipt', async () => {
    const sent = await setUp()
    await open()
    await press(/Add item/)
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-20' } })
    fireEvent.change(screen.getByLabelText('Amount (€)'), { target: { value: '10.40' } })
    fireEvent.change(screen.getByLabelText('Vendor (optional)'), { target: { value: 'Paper Place' } })
    fireEvent.change(screen.getByLabelText('Receipt (PDF/image)'), { target: { files: [new File(['x'], 'r.png', { type: 'image/png' })] } })
    await press(/Add item/)
    const [method, url, body] = sent[0]
    expect([method, url]).toEqual(['POST', '/api/expenses/c1/items'])
    expect(body).toMatchObject({ expense_date: '2026-11-20', category: 'travel', amount: '10.40', vat_amount: '0', vendor: 'Paper Place' })
    expect(body.receipt.name).toBe('r.png')
    expect(body).not.toHaveProperty('description')
  })

  it('a refused item keeps what was typed', async () => {
    await setUp({ write: () => ({ success: false, error: 'That receipt is too large' }) })
    await open()
    await press(/Add item/)
    fireEvent.change(screen.getByLabelText('Amount (€)'), { target: { value: '10' } })
    await press(/Add item/)
    expect(screen.getByText('That receipt is too large')).toBeTruthy()
    expect(screen.getByLabelText('Amount (€)').value).toBe('10')
  })

  it('a waiting claim can be revoked, not edited or decided', async () => {
    const sent = await setUp({ claim: { status: 'submitted' }, isApprover: true })
    await open()
    expect(screen.queryByRole('button', { name: /^(Approve|Decline)$|Add item/ })).toBeNull()
    await press(/^Revoke/)
    expect(sent).toEqual([['POST', '/api/expenses/c1/revoke', null]])
  })

  it('starts a claim for a month and studio', async () => {
    const sent = await setUp()
    await press(/New claim/)
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2026-10' } })
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'loc2' } })
    await press('Create draft')
    expect(sent).toEqual([['POST', '/api/expenses', { month: '2026-10', location_id: 'loc2', notes: null }]])
  })
})

describe('someone else’s claim', () => {
  const theirs = { claim: { profile_id: 'other', status: 'submitted' }, isFte: false, isApprover: true }

  it('approves with one POST and no body', async () => {
    const sent = await setUp(theirs)
    await open()
    await press('Approve')
    expect(sent).toEqual([['POST', '/api/expenses/c1/approve', null]])
  })

  it('declines with a trimmed reason, and not without one', async () => {
    const sent = await setUp(theirs)
    await open()
    await press('Decline')
    const send = () => screen.getByRole('button', { name: /^(Confirm|Send decline)$/ })
    expect(send().disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' No receipt ' } })
    await act(async () => { fireEvent.click(send()) })
    expect(sent).toEqual([['POST', '/api/expenses/c1/decline', { reason: 'No receipt' }]])
  })

  it('a refused decline says why and keeps the reason', async () => {
    await setUp({ ...theirs, write: () => ({ success: false, error: 'Already decided' }) })
    await open()
    await press('Decline')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'No receipt' } })
    await press('Send decline')
    expect(screen.getByRole('alert').textContent).toBe('Already decided')
    expect(screen.getByRole('textbox').value).toBe('No receipt')
  })

  it('Decline comes before Approve', async () => {
    await setUp(theirs)
    await open()
    const names = within(screen.getByRole('dialog')).getAllByRole('button').map((b) => b.textContent)
    expect(names.indexOf('Decline')).toBeLessThan(names.indexOf('Approve'))
  })

  it('opens the receipt in a new tab', async () => {
    await setUp(theirs)
    await open()
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    await press(/View receipt/)
    expect(opened).toHaveBeenCalledWith('https://files.example.test/r.pdf', '_blank', 'noopener')
  })
})

describe('when something does not load', () => {
  it('a failed list says so, never "No claims"', async () => {
    let fail = true
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: !fail, json: async () => (fail ? { success: false, error: 'Down for a moment' } : { success: true, data: [CLAIM] }) })))
    await act(async () => { render(<ExpensesManager userId="me" isFte isApprover={false} locations={LOCATIONS} />) })
    expect(screen.getByRole('alert').textContent).toContain('Down for a moment')
    expect(screen.queryByText('No claims in this view.')).toBeNull()
    fail = false
    await press('Try again')
    expect(screen.getByRole('button', { name: /November 2026/ })).toBeTruthy()
  })

  it('a failed claim says so and has no buttons to decide it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.startsWith('/api/expenses?')
      ? { ok: true, json: async () => ({ success: true, data: [{ ...CLAIM, profile_id: 'other', status: 'submitted' }] }) }
      : { ok: false, json: async () => ({ success: false, error: 'Could not load the claim' }) })))
    await act(async () => { render(<ExpensesManager userId="me" isFte={false} isApprover locations={LOCATIONS} />) })
    await open()
    expect(screen.getByRole('alert').textContent).toContain('Could not load the claim')
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })
})
