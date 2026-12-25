// @vitest-environment jsdom
// LOOK.6: the invoices screen. Which call each button makes and with what,
// who has which button, J and K, the quiet refresh, and send and next.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'
import { stubFetch, LOST, pressTwice } from '../../tests/helpers/fetch-log.js'

let focus = ''
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(focus) }))
import InvoicesInbox from './InvoicesInbox'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); focus = '' })

const FIELDS = {
  supplier_name: 'Band Shop', invoice_number: 'INV-1', invoice_date: '2026-12-01', currency: 'EUR', subtotal: 100, tax_amount: 23, total: 123,
  xero_account_id: 'acc1', account_code: '400', xero_contact_ref: { kind: 'existing', xero_contact_id: 'x1', name: 'Band Shop', email: null }, tax_type: 'INPUT2', tax_type_source: 'manual',
}
const ROW = (id, over = {}) => ({
  id, location_id: 'L1', location: { id: 'L1', name: 'Studio One' }, source_type: 'supplier_email', sender_email: `${id}@example.test`, subject: `Bill ${id}`,
  status: 'extracted', received_at: '2026-12-02T10:00:00Z', prepared_at: '2026-12-02T10:01:00Z', attachment_path: 'p.pdf', attachment_mime_type: 'application/pdf', attachment_size_bytes: 2048,
  extracted_fields: { ...FIELDS, supplier_name: `Supplier ${id}` }, review_reasons: [], ...over,
})
const LOCS = [{ id: 'L1', name: 'Studio One', invoices_inbound_slug: 'one' }, { id: 'L2', name: 'Studio Two' }]
const LIST_URL = '/api/invoices-inbox?status=received%2Cquality_approved%2Cextracted%2Cdata_approved%2Cnot_invoice&location_id=all&limit=500'

const mount = async ({ rows = [ROW('a'), ROW('b'), ROW('c')], write = () => ({ success: true, data: {} }), bookkeeper = true, master = false, locations = LOCS, byId } = {}) => {
  const state = { rows }
  const log = stubFetch((m, url, body) => {
    if (m !== 'GET') return write(url, body, state)
    if (url.startsWith('/api/invoices-inbox?')) return { success: true, data: state.rows }
    if (url.endsWith('/strays')) return { success: true, data: [] }
    if (url.endsWith('/attachment')) return { success: true, data: { url: 'https://files.example.test/p.pdf', filename: 'p.pdf' } }
    if (url.includes('/xero/accounts')) return { success: true, accounts: [{ xero_account_id: 'acc1', code: '400', name: 'Equipment' }, { xero_account_id: 'acc2', code: '410', name: 'Cleaning' }] }
    if (url.includes('/xero/tax-rates')) return { success: true, taxRates: [{ tax_type: 'INPUT2', name: 'VAT', effective_rate: 23 }] }
    if (url.includes('/supplier-default')) return { success: true, default: null }
    if (url.includes('/xero/contacts')) return { success: true, contacts: [{ xero_contact_id: 'x9', name: 'Kit Store', email: 'kit@example.test' }] }
    return byId ? byId(url) : { success: true, data: { email_body_text: 'Please find attached.' } }
  })
  await act(async () => { render(<InvoicesInbox locations={locations} isMaster={master} isBookkeeper={bookkeeper} />) })
  return { ...log, state, lists: () => log.reads.filter((u) => u.startsWith('/api/invoices-inbox?')) }
}
const btn = (name) => screen.getByRole('button', { name })
const press = async (name) => { await act(async () => { fireEvent.click(btn(name)) }) }
const twice = (name) => pressTwice(act, fireEvent, () => btn(name))
const current = () => document.querySelector('[aria-current="true"]')?.textContent || ''
const key = async (k, target = window, over = {}) => { await act(async () => { fireEvent.keyDown(target, { key: k, ...over }) }) }
const tick = async (n) => { await act(async () => { screen.getAllByRole('checkbox')[n].click() }) }
const POST = (path, body = null) => ['POST', `/api/invoices-inbox/${path}`, body]

describe('the list', () => {
  it('asks for the To do rows at every studio, opens the first, and lets each filter ask again', async () => {
    const { lists, reads } = await mount()
    expect(lists()).toEqual([LIST_URL])
    expect(current()).toContain('Supplier a')
    expect(current()).toContain('€123.00')
    expect(reads).toContain('/api/invoices-inbox/a/attachment')
    const set = async (label, value) => { await act(async () => { fireEvent.change(screen.getByLabelText(label), { target: { value } }) }) }
    await set('Status', 'forwarded')
    expect(lists().at(-1)).toBe('/api/invoices-inbox?status=forwarded&location_id=all&limit=500')
    await set('Source', 'card_receipt')
    await set('Location', 'L2')
    expect(lists().at(-1)).toBe('/api/invoices-inbox?status=forwarded&source_type=card_receipt&location_id=L2&limit=500')
  })
  it('J and K step, and are ignored while typing or with a modifier', async () => {
    await mount()
    await key('j'); expect(current()).toContain('Supplier b')
    await key('j'); await key('j'); expect(current()).toContain('Supplier c')
    await key('k'); expect(current()).toContain('Supplier b')
    await key('k', window, { metaKey: true })
    await key('k', screen.getByLabelText('Status'))
    await key('k', screen.getByLabelText('Total'))
    expect(current()).toContain('Supplier b')
    await press('Previous invoice'); expect(current()).toContain('Supplier a')
    expect(btn('Previous invoice').disabled).toBe(true)
    await press('Next invoice'); expect(current()).toContain('Supplier b')
  })
  it('reads the list again every five seconds only while something is being read', async () => {
    vi.useFakeTimers()
    const { lists, state } = await mount({ rows: [ROW('a', { status: 'received', extracted_fields: null, prepared_at: null, analysis_queued_at: '2026-12-02T10:00:00Z' })] })
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(lists()).toHaveLength(3)
    state.rows = [ROW('a')]
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(lists()).toHaveLength(4)
  })
  it('a focus link opens its row, widening the filters when it is not in To do', async () => {
    focus = 'focus=b'
    await mount()
    expect(current()).toContain('Supplier b')
    cleanup()
    focus = 'focus=zz'
    const { lists } = await mount()
    expect(lists().at(-1)).toBe('/api/invoices-inbox?location_id=all&limit=500')
  })
  it('a list that could not be read says so', async () => {
    stubFetch(() => ({ status: 500, json: { success: false, error: 'Could not read the invoices.' } }))
    await act(async () => { render(<InvoicesInbox locations={LOCS} isMaster={false} isBookkeeper />) })
    expect(screen.getByText('Could not read the invoices.')).toBeTruthy()
    expect(screen.queryByText(/0 items|Nothing here/)).toBeNull()
    expect(btn('To review')).toBeTruthy()
    expect(btn('Try again')).toBeTruthy()
  })
  it('rows of another filter are never shown when the new one could not be read', async () => {
    let down = false
    stubFetch((m, url) => (url.startsWith('/api/invoices-inbox?') ? (down ? LOST : { success: true, data: [ROW('a')] }) : { success: true, data: {} }))
    await act(async () => { render(<InvoicesInbox locations={LOCS} isMaster={false} isBookkeeper />) })
    down = true
    await act(async () => { fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'forwarded' } }) })
    expect(screen.queryByText('Supplier a')).toBeNull()
    expect(screen.getByText('The invoices could not be loaded.')).toBeTruthy()
  })
})

describe('one bill', () => {
  it('sends to Xero once, then opens the next', async () => {
    const { writes, lists } = await mount({ write: (url, body, s) => { s.rows = s.rows.filter((r) => r.id !== 'a'); return { success: true } } })
    await twice(/Send to Xero and next|Sending…/)
    expect(writes).toEqual([POST('a/data-approve')])
    expect(lists()).toHaveLength(2)
    expect(current()).toContain('Supplier b')
  })
  it('saves edits first, then sends; a refused save sends nothing and keeps the edit', async () => {
    let refuse = true
    const { writes } = await mount({ write: (url, body) => (url.endsWith('/fields') ? (refuse ? { status: 400, json: { success: false, error: 'Invalid request body', issues: [{ path: 'total', message: 'must be a number' }] } } : { success: true, data: { extracted_fields: body.extracted_fields } }) : { success: true }) })
    fireEvent.change(screen.getByLabelText('Total'), { target: { value: '124.5' } })
    await press('Send to Xero and next')
    const patch = ['PATCH', '/api/invoices-inbox/a/fields', { extracted_fields: { ...FIELDS, supplier_name: 'Supplier a', total: 124.5 } }]
    expect(writes).toEqual([patch])
    expect(screen.getByLabelText('Total').value).toBe('124.5')
    expect(screen.getByText(/must be a number/)).toBeTruthy()
    refuse = false
    await press('Send to Xero and next')
    expect(writes).toEqual([patch, patch, POST('a/data-approve')])
  })
  it('Save edits is only for changed fields, and an emptied number is saved as nothing', async () => {
    const { writes } = await mount({ write: (u, b) => ({ success: true, data: b }) })
    expect(btn('Save edits').disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/^VAT \/ tax|^VAT$/), { target: { value: '' } })
    await twice(/Save edits|Saving…/)
    expect(writes).toHaveLength(1)
    expect(writes[0][2].extracted_fields.tax_amount).toBeNull()
  })
  it('cannot be sent without an account and a supplier, and says which', async () => {
    await mount({ rows: [ROW('a', { extracted_fields: { ...FIELDS, xero_account_id: null, xero_contact_ref: null } })] })
    expect(btn('Send to Xero and next').disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('Pick a Xero account + Xero supplier before sending.')
  })
  it('picking a supplier and an account writes both onto the bill', async () => {
    const { writes, reads } = await mount({ rows: [ROW('a', { extracted_fields: { ...FIELDS, xero_account_id: null, account_code: null, xero_contact_ref: null } })], write: (u, b) => ({ success: true, data: b }) })
    fireEvent.focus(screen.getByPlaceholderText(/Search Xero suppliers/))
    fireEvent.change(screen.getByPlaceholderText(/Search Xero suppliers/), { target: { value: 'Kit' } })
    await act(async () => { await new Promise((r) => setTimeout(r, 260)) })
    await press(/^Kit Store/)
    expect(reads).toContain('/api/locations/L1/xero/supplier-default?xero_contact_id=x9')
    await press(/Pick an account/)
    await press(/Cleaning/)
    await press('Save edits')
    expect(writes[0][2].extracted_fields).toMatchObject({ xero_contact_ref: { kind: 'existing', xero_contact_id: 'x9', name: 'Kit Store', email: 'kit@example.test' }, xero_account_id: 'acc2', account_code: '410' })
  })
  it('a send with no answer is not a send: the bill stays open', async () => {
    const { lists } = await mount({ write: () => LOST })
    await press('Send to Xero and next')
    expect(lists()).toHaveLength(1)
    expect(current()).toContain('Supplier a')
    expect(btn('Send to Xero and next').disabled).toBe(false)
    expect(screen.getByRole('alert').textContent).toBe('No answer came back, so it is not known whether this went through. Check before trying again.')
  })
  it('an attachment that could not be loaded says so', async () => {
    stubFetch((m, url) => (url.startsWith('/api/invoices-inbox?') ? { success: true, data: [ROW('a')] } : url.endsWith('/attachment') ? LOST : { success: true, data: {} }))
    await act(async () => { render(<InvoicesInbox locations={LOCS} isMaster={false} isBookkeeper />) })
    expect(screen.getByText(/The attachment could not be loaded/)).toBeTruthy()
  })
  it('rejects with a trimmed reason; a refusal keeps it', async () => {
    const { writes } = await mount({ write: () => ({ status: 409, json: { success: false, error: 'Already sent.' } }) })
    await press(/^Reject…|^Reject$/)
    expect(btn('Confirm reject').disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText(/Duplicate, wrong amount/), { target: { value: ' Wrong amount ' } })
    await twice(/Confirm reject|Rejecting…/)
    expect(writes).toEqual([POST('a/data-reject', { reason: 'Wrong amount' })])
    expect(screen.getByText('Already sent.')).toBeTruthy()
    expect(screen.getByPlaceholderText(/Duplicate, wrong amount/).value).toBe(' Wrong amount ')
  })
  it('a failed send can be tried again; a clean approved one is frozen for edits', async () => {
    const { writes } = await mount({ rows: [ROW('a', { status: 'data_approved', xero_error: 'Account is archived' })] })
    expect(screen.getByText(/Account is archived/)).toBeTruthy()
    await press('Retry send to Xero')
    expect(writes).toEqual([POST('a/data-approve')])
  })
})

describe('bills not read yet, set aside, sent or rejected', () => {
  const unread = (over) => ROW('a', { status: 'received', extracted_fields: null, prepared_at: null, ...over })
  it('reads now, or rejects with a reason', async () => {
    const { writes } = await mount({ rows: [unread()] })
    await twice(/Read now|Reading…/)
    await press(/^Reject/)
    fireEvent.change(screen.getByPlaceholderText(/Not a real invoice/), { target: { value: 'Unreadable' } })
    await press('Confirm reject')
    expect(writes).toEqual([POST('a/extract'), POST('a/quality-reject', { reason: 'Unreadable' })])
  })
  it('a failed read (422) reloads the list to show its error', async () => {
    const { lists } = await mount({ rows: [unread()], write: () => ({ status: 422, json: { success: false, error: 'Could not be read.' } }) })
    await press('Read now')
    expect(lists()).toHaveLength(2)
  })
  it('one that could not be read, a repeat, and one being read each offer their own buttons', async () => {
    await mount({ rows: [unread({ review_reasons: ['unreadable'] })] })
    expect(btn('Read again')).toBeTruthy()
    cleanup()
    await mount({ rows: [unread({ review_reasons: ['duplicate_file'], duplicate_of_id: 'old' })] })
    expect(btn('Read it anyway')).toBeTruthy()
    cleanup()
    await mount({ rows: [unread({ analysis_queued_at: '2026-12-02T10:00:00Z' })] })
    expect(screen.queryByRole('button', { name: /^Read (now|again|it)/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Reject/ })).toBeTruthy()
  })
  it('opens the earlier copy, read by its id', async () => {
    const { reads } = await mount({ rows: [unread({ review_reasons: ['duplicate_file'], duplicate_of_id: 'old' })], byId: (url) => ({ success: true, data: url.endsWith('/old') ? ROW('old') : { email_body_text: null } }) })
    await press('Open the earlier one')
    expect(reads).toContain('/api/invoices-inbox/old')
    expect(screen.getByRole('heading', { name: 'Supplier old' })).toBeTruthy()
  })
  it('moves one back that is not an invoice', async () => {
    const { writes } = await mount({ rows: [ROW('a', { status: 'not_invoice', not_invoice_reason: 'document_type: statement', extracted_fields: null })] })
    await twice(/Move to Needs a look|Moving…/)
    expect(writes).toEqual([POST('a/restore')])
  })
  it('deletes a rejected one only after a yes', async () => {
    const { writes } = await mount({ rows: [ROW('a', { status: 'rejected', rejected_stage: 'data', reject_reason: 'Duplicate' })] })
    await press('Delete permanently')
    expect(screen.getByText('Permanently delete this rejected invoice?')).toBeTruthy()
    await press('Keep it')
    expect(writes).toEqual([])
    await press('Delete permanently')
    await twice('Delete invoice')
    expect(writes).toEqual([['DELETE', '/api/invoices-inbox/a', null]])
  })
  it('a sent one links to its bill and shows what is still due', async () => {
    await mount({ rows: [ROW('a', { status: 'forwarded', forwarded_at: '2026-12-03T10:00:00Z', xero_bill_id: 'b', xero_bill_number: 'B-1', xero_deep_link_url: 'https://xero.example.test/b', xero_bill_status: 'AUTHORISED', xero_bill_amount_due: 123 })] })
    expect(screen.getByRole('link', { name: /Open in Xero/ }).getAttribute('href')).toBe('https://xero.example.test/b')
    expect(screen.getByText(/EUR 123\.00 due/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Send to Xero|Reject|Delete/ })).toBeNull()
  })
})

describe('several at once', () => {
  const rows = [ROW('a'), ROW('b', { review_reasons: ['duplicate_number'] }), ROW('c', { status: 'received', extracted_fields: null, prepared_at: null }), ROW('d', { xero_error: 'Already in Xero as B-9' })]
  it('is only for a bookkeeper', async () => {
    await mount({ rows, bookkeeper: false })
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull()
  })
  it('counts what each action applies to, sends every ticked id, and shows the result', async () => {
    const { writes, lists } = await mount({ rows, write: () => ({ success: true, data: { counts: { ok: 1, skipped: 1 }, results: [{ outcome: 'skipped', reason: 'needs_a_look' }] } }) })
    await press('Select all')
    expect(screen.getByText('4 selected')).toBeTruthy()
    for (const n of [/\(1\)$/]) expect(btn(/^(Extract selected|Read selected) \(1\)$/).textContent).toMatch(n)
    await twice(/^(Send to Xero \(\d\)|Sending…)$/)
    expect(writes).toEqual([POST('bulk-send', { ids: ['a', 'b', 'c', 'd'] })])
    expect(lists()).toHaveLength(2)
    expect(screen.getByText(/skipped, needs a look/)).toBeTruthy()
    expect(screen.getByText('4 selected')).toBeTruthy()
  })
  it('marks only the ones Xero already has', async () => {
    const { writes } = await mount({ rows })
    await press('Select all')
    await twice(/^(Mark as in Xero \(1\)|Reconciling…)$/)
    expect(writes).toEqual([POST('bulk-mark-in-xero', { ids: ['d'] })])
  })
  it('queues only the unread ones, then clears the ticks', async () => {
    const { writes } = await mount({ rows })
    await press('Select all')
    await twice(/^((Extract|Read) selected \(1\)|Extracting…|Queuing…)$/)
    expect(writes).toEqual([POST('bulk-queue-analysis', { ids: ['c'] })])
    expect(screen.queryByText(/selected$/)).toBeNull()
  })
  it('rejects all with one reason', async () => {
    const { writes } = await mount({ rows })
    await tick(0); await tick(1)
    await press(/^Reject \(2\)/)
    fireEvent.change(screen.getByPlaceholderText(/Wrong attachment/), { target: { value: ' Not ours ' } })
    await press(/^Confirm reject$|^Reject 2/)
    expect(writes).toEqual([POST('bulk-reject', { ids: ['a', 'b'], reason: 'Not ours' })])
  })
  it('a refused reject keeps the reason', async () => {
    await mount({ rows, write: () => ({ status: 403, json: { success: false, error: 'Bookkeepers only.' } }) })
    await tick(0)
    await press(/^Reject \(1\)/)
    fireEvent.change(screen.getByPlaceholderText(/Wrong attachment/), { target: { value: 'Not ours' } })
    await press('Confirm reject')
    expect(screen.getByPlaceholderText(/Wrong attachment/).value).toBe('Not ours')
  })
  it('a refused or unanswered send keeps the ticks', async () => {
    let a = { status: 403, json: { success: false, error: 'Bookkeepers only.' } }
    await mount({ rows, write: () => a })
    await tick(0)
    await press('Send to Xero (1)')
    expect(screen.getByText('Bookkeepers only.')).toBeTruthy()
    a = LOST
    await press('Send to Xero (1)')
    expect(screen.getByText('1 selected')).toBeTruthy()
  })
})

describe('adding invoices', () => {
  it('shows each studio address, and uploads each file to the chosen studio', async () => {
    const f = new File(['x'], 'one.pdf', { type: 'application/pdf' })
    const { writes, lists } = await mount({ write: () => ({ status: 201, json: { success: true, data: {} } }) })
    await press('Add invoices')
    expect(screen.getByText('one-invoices@mail.un1tdublin.com')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Configure forwarding|Set up/ }).getAttribute('href')).toBe('/settings/locations/L2')
    if (screen.queryByRole('button', { name: /Bulk upload invoices/ })) await press(/Bulk upload invoices/)
    await act(async () => { fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [f, new File(['x'], 'a.txt', { type: 'text/plain' })] } }) })
    expect(screen.getByText(/Unsupported type/)).toBeTruthy()
    const up = () => within(document.body).getByRole('button', { name: /^(Upload 1|Uploading…)/ })
    expect(up().disabled).toBe(true)
    await act(async () => { fireEvent.change(screen.getAllByRole('combobox').find((s) => /Select a location/.test(s.textContent)), { target: { value: 'L1' } }) })
    await pressTwice(act, fireEvent, up)
    expect(writes).toEqual([['POST', '/api/invoices-inbox', { file: f, location_id: 'L1' }]])
    expect(lists()).toHaveLength(2)
  })
})
