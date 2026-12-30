// @vitest-environment jsdom
//
// LOOK.5: what submitting, approving, declining and revoking a contractor
// invoice sends, which buttons each viewer has, and the attached PDF's link.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'
import InvoicesManager from './InvoicesManager.jsx'

const APPROVER = { id: 'own', role: 'owner', employment_type: 'fte', activeLocation: { id: 'loc1', name: 'Studio One', timezone: 'Europe/Dublin' } }
const CONTRACTOR = { id: 'con', role: 'staff', employment_type: 'contractor', activeLocation: { id: 'loc1', name: 'Studio One', timezone: 'Europe/Dublin' } }
const INVOICE = {
  id: 'inv1', status: 'submitted', period_start: '2026-10-01', invoice_amount: 1250, invoice_number: 'INV-015',
  submitted_at: '2026-11-01T10:00:00Z', contractor: { full_name: 'Sam Demo' }, location: { name: 'Studio One' },
}
const COMPARISON = { primary: { source: 'live', scheduled_hours: 46, shift_count: 12, hourly_rate: 25, estimated_cost: 1150, comparison: { verdict: 'over', diff: 100, pct: 8.7, significant: true } }, current: null, snapshot_missing: false }

function setUp(user, { invoice = INVOICE, detail = {}, viewer = 'owner', write = () => ({ success: true }), pdf = { success: true, url: 'https://files.example.test/signed.pdf' } } = {}) {
  const sent = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    if (opts.method) {
      sent.push([opts.method, url, opts.body instanceof FormData ? Object.fromEntries(opts.body.entries()) : opts.body ? JSON.parse(opts.body) : null])
      const body = write(url)
      return { ok: body.success, status: body.success ? 200 : 409, json: async () => body }
    }
    if (url === '/api/invoices') return { ok: true, json: async () => ({ success: true, data: [invoice] }) }
    if (url.endsWith('/pdf')) return { ok: true, json: async () => pdf }
    return { ok: true, json: async () => ({ success: true, data: { ...invoice, viewer_role: viewer, ...detail } }) }
  }))
  render(<InvoicesManager user={user} />)
  return sent
}
const open = async (name) => {
  const row = await screen.findByRole('button', { name })
  await act(async () => { fireEvent.click(row) })
}
const press = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('an approver', () => {
  it('approves with one POST and no body', async () => {
    const sent = setUp(APPROVER, { detail: { review_comparison: COMPARISON } })
    await open(/Sam Demo/)
    expect(screen.getByText('€1150.00')).toBeTruthy()
    expect(screen.getByText(/€100\.00 over roster/)).toBeTruthy()
    await press(/^Approve /)
    expect(sent).toEqual([['POST', '/api/invoices/inv1/approve', null]])
  })

  it('declines with the trimmed reason, and not without one', async () => {
    const sent = setUp(APPROVER)
    await open(/Sam Demo/)
    await press('Decline')
    const box = screen.getByRole('textbox')
    expect(screen.getByRole('button', { name: /Send decline/ }).disabled).toBe(true)
    fireEvent.change(box, { target: { value: '  Hours do not match.  ' } })
    await press(/Send decline/)
    expect(sent).toEqual([['POST', '/api/invoices/inv1/decline', { reason: 'Hours do not match.' }]])
  })

  it('marks an invoice already paid only after a yes', async () => {
    const sent = setUp(APPROVER)
    await open(/Sam Demo/)
    await press('Already paid')
    expect(sent).toEqual([])
    await press('Yes, already paid')
    expect(sent).toEqual([['POST', '/api/invoices/inv1/already-paid', null]])
  })

  it('a mismatch is a flag only: Approve works and a rejection starts from an empty reason', async () => {
    setUp(APPROVER, { detail: { review_comparison: COMPARISON, rate_note: 'Works out at €27.17 an hour.' } })
    await open(/Sam Demo/)
    expect(screen.getByText('Works out at €27.17 an hour.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Approve & forward to Xero' }).disabled).toBe(false)
    await press('Decline')
    expect(screen.getByRole('textbox').value).toBe('')
  })

  it('a refused approval says why and can be pressed again', async () => {
    const sent = setUp(APPROVER, { write: () => ({ success: false, error: 'Could not read the roster' }) })
    await open(/Sam Demo/)
    await press(/^Approve /)
    expect(screen.getByText('Could not read the roster')).toBeTruthy()
    await press(/^Approve /)
    expect(sent).toHaveLength(2)
  })

  it('has no buttons on an invoice already decided', async () => {
    setUp(APPROVER, { invoice: { ...INVOICE, status: 'declined', decline_reason: 'Wrong month' } })
    await open(/^Declined/)
    await open(/Sam Demo/)
    expect(screen.queryByRole('button', { name: /Approve &|Approve and|^Decline$|Revoke this/ })).toBeNull()
  })

  it('links to the signed file', async () => {
    setUp(APPROVER)
    await open(/Sam Demo/)
    const link = screen.getByRole('link', { name: /Open in new tab/ })
    expect(link.getAttribute('href')).toBe('https://files.example.test/signed.pdf')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(screen.getByTitle('Invoice attachment').getAttribute('src')).toBe('https://files.example.test/signed.pdf')
  })
})

describe('a contractor', () => {
  it('submits the month, amount, reference, notes, studio and file', async () => {
    const sent = setUp(CONTRACTOR, { viewer: 'self' })
    await screen.findByRole('button', { name: /October 2026/ })
    const form = screen.getByRole('button', { name: /Submit invoice/ }).closest('form')
    const month = within(form).getByRole('combobox')
    fireEvent.change(within(form).getByRole('spinbutton'), { target: { value: '1250.50' } })
    const [ref, notes] = within(form).getAllByRole('textbox')
    fireEvent.change(ref, { target: { value: 'INV-9' } })
    fireEvent.change(notes, { target: { value: 'Open day' } })
    const file = new File(['x'], 'inv.pdf', { type: 'application/pdf' })
    fireEvent.change(document.getElementById('invoice-pdf-input'), { target: { files: [file] } })
    await act(async () => { fireEvent.submit(form) })
    expect(sent).toHaveLength(1)
    const [method, url, body] = sent[0]
    expect([method, url]).toEqual(['POST', '/api/invoices'])
    expect(Object.keys(body)).toEqual(['month', 'amount', 'invoice_number', 'notes', 'location_id', 'pdf'])
    expect(body).toMatchObject({ month: month.value, amount: '1250.50', invoice_number: 'INV-9', notes: 'Open day', location_id: 'loc1' })
    expect(body.pdf.name).toBe('inv.pdf')
  })

  it('a refused submit keeps what was typed', async () => {
    setUp(CONTRACTOR, { viewer: 'self', write: () => ({ success: false, error: 'You already sent one for this month' }) })
    await screen.findByRole('button', { name: /October 2026/ })
    const form = screen.getByRole('button', { name: /Submit invoice/ }).closest('form')
    fireEvent.change(within(form).getByRole('spinbutton'), { target: { value: '99' } })
    fireEvent.change(document.getElementById('invoice-pdf-input'), { target: { files: [new File(['x'], 'a.pdf')] } })
    await act(async () => { fireEvent.submit(form) })
    expect(screen.getByText('You already sent one for this month')).toBeTruthy()
    expect(within(form).getByRole('spinbutton').value).toBe('99')
  })

  it('revokes their own waiting invoice after saying yes, and sees no cost or decision', async () => {
    const sent = setUp(CONTRACTOR, { viewer: 'self', detail: { review_comparison: COMPARISON } })
    await open(/October 2026/)
    expect(screen.queryByText('€1150.00')).toBeNull()
    expect(screen.queryByRole('button', { name: /^(Approve|Decline)/ })).toBeNull()
    await press(/Revoke this submission/)
    expect(sent).toEqual([])
    await press('Yes, revoke')
    expect(sent).toEqual([['POST', '/api/invoices/inv1/revoke', null]])
  })
})

describe('when something does not load', () => {
  const answers = (over) => vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    const key = opts.method ? 'write' : url === '/api/invoices' ? 'list' : url.endsWith('/pdf') ? 'pdf' : 'detail'
    const body = over[key]?.() ?? { list: { success: true, data: [INVOICE] }, pdf: { success: true, url: 'x' }, detail: { success: true, data: { ...INVOICE, viewer_role: 'owner' } }, write: { success: true } }[key]
    return { ok: body.success, status: body.success ? 200 : 500, json: async () => body }
  }))
  const down = () => ({ success: false, error: 'Down for a moment' })

  it('a failed list says so, with no counts and no "No invoices"', async () => {
    let fail = true
    answers({ list: () => (fail ? down() : null) })
    render(<InvoicesManager user={APPROVER} />)
    expect((await screen.findByRole('alert')).textContent).toContain('Down for a moment')
    expect(screen.getByRole('button', { name: 'Awaiting review' })).toBeTruthy()
    expect(screen.queryByText(/No invoices/)).toBeNull()
    fail = false
    await press('Try again')
    expect(screen.getByRole('button', { name: 'Awaiting review · 1' })).toBeTruthy()
  })

  it('a failed invoice says so and has nothing to decide', async () => {
    answers({ detail: down })
    render(<InvoicesManager user={APPROVER} />)
    await open(/Sam Demo/)
    expect(screen.getByRole('alert').textContent).toContain('Down for a moment')
    expect(screen.queryByRole('button', { name: /^Approve /, hidden: true })).toBeNull()
  })

  it('a file that will not open says so; the decision is still there', async () => {
    answers({ pdf: down })
    render(<InvoicesManager user={APPROVER} />)
    await open(/Sam Demo/)
    expect(screen.getByText('The document could not be opened.')).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Open in new tab/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Approve / })).toBeTruthy()
  })

  it('an approval that went through never reads as failed because the read after it did', async () => {
    let approved = false
    answers({ write: () => { approved = true; return null }, detail: () => (approved ? down() : null) })
    render(<InvoicesManager user={APPROVER} />)
    await open(/Sam Demo/)
    await press(/^Approve /)
    expect(screen.getByRole('alert').textContent).toContain('The invoice did not load')
    expect(screen.queryByText('Approve failed')).toBeNull()
  })
})

it('a refused decline says why and keeps the reason; Decline comes before Approve', async () => {
  setUp(APPROVER, { write: () => ({ success: false, error: 'Already decided' }) })
  await open(/Sam Demo/)
  const names = within(screen.getByRole('dialog')).getAllByRole('button').map((b) => b.textContent)
  expect(names.indexOf('Decline')).toBeLessThan(names.findIndex((n) => n.startsWith('Approve')))
  await press('Decline')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Wrong hours' } })
  await press('Send decline')
  expect(screen.getByRole('alert').textContent).toBe('Already decided')
  expect(screen.getByRole('textbox').value).toBe('Wrong hours')
})
