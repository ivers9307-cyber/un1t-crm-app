// @vitest-environment jsdom
//
// LOOK.7: what the car pages send, and how often. Written against the screens
// as they were before the redesign, so the new layout has to send exactly the
// same: these buttons issue invoices, take deposits and email BCA.
import { Suspense, lazy } from 'react'
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

const refresh = vi.fn()
const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push }), usePathname: () => '/cars/active' }))
vi.mock('next/dynamic', () => ({
  default: (load) => { const C = lazy(load); return function Part(p) { return <Suspense fallback={null}><C {...p} /></Suspense> } },
}))
vi.mock('@/lib/car-document-upload-client', () => ({ uploadCarDocument: vi.fn() }))
vi.mock('@/lib/use-viewer-zone', () => ({ useViewerZone: () => null }))

import CarDetail from './CarDetail'
import AddCarButton from './AddCarButton'
import CarsList from './CarsList'

const ID = 'ca000000-0000-4000-8000-000000000001'
const BASE = {
  id: ID, location_id: 'l1', status: 'new', make: 'Tesla', model: 'Model 3', vehicle_year: 2022,
  uk_reg: 'AB12 CDE', irish_reg: null, vin: null, uk_purchase_price_ex_vat: 20000, uk_vat: 4000,
  irish_sale_price_ex_vat: 30000, irish_sale_price_inc_vat: 36900, fx_gbp_to_eur: 1.2, car_documents: [],
}
const DOCS = ['nct_invoice', 'irish_customs', 'bca_invoice', 'transporter', 'ferry_invoice']
  .map((t) => ({ id: `d-${t}`, doc_type: t, filename: `${t}.pdf`, xero_bill_id: 'b', xero_sent_at: '2026-12-01T10:00:00Z' }))
const PENDING = { ...BASE, status: 'pending', buyer_name: 'Pat Example', buyer_email: 'pat@example.test' }
const READY = { ...PENDING, xero_invoice_id: 'x1', xero_invoice_number: 'INV-1', xero_invoice_amount: 30000, uk_vat_refund_received: true, car_documents: DOCS }
const BCA = {
  config: { documents: [{ slug: 'doc_1', label: 'V5C' }, { slug: 'doc_2', label: 'Export proof' }], send_from: 'cars@example.test', send_to: 'bca@example.test', cc: null },
  staged: { doc_1: { filename: 'v5c.pdf' }, doc_2: { filename: 'proof.pdf' } }, submissions: [],
}
const NOTE = { id: 'n1', kind: 'manual', content: 'Two keys', created_at: '2026-12-01T10:00:00Z', profiles: { full_name: 'Robin Example' } }

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
let calls, reads, serve
beforeEach(() => {
  calls = []; reads = []
  vi.clearAllMocks()
  serve = () => null
  global.fetch = vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    const u = String(url)
    if (method === 'GET') reads.push(u)
    else calls.push([method, u, init.body instanceof FormData ? [...init.body.entries()].map(([k, v]) => [k, v.name]) : init.body ? JSON.parse(init.body) : null])
    const own = serve(method, u)
    if (own) return own
    if (u.endsWith('/notes')) return reply({ success: true, notes: [NOTE], note: { ...NOTE, id: 'n2' } })
    if (u.endsWith('/bca')) return reply({ success: true, data: BCA })
    if (u.endsWith('/issue-deposit-link')) return reply({ success: true, link: 'https://pay.example.test/deposit/tok2', amount: 750, sent_via: [] })
    if (u.endsWith('/cancel-deposit')) return reply({ success: true, data: { car: { deposit_status: 'cancelled' } } })
    if (/xero-invoice/.test(u)) return reply({ success: true, invoice: { invoiceId: 'x2', invoiceNumber: 'INV-2', amount: 30000 } })
    if (u.endsWith('/bca/submit')) return reply({ success: true, data: { postmark_message_id: 'm', attachment_name: 'pack.pdf', attachment_size_bytes: 2048 } })
    return reply({ success: true, data: { ...PENDING, id: ID } })
  })
  vi.spyOn(window, 'confirm').mockImplementation(() => { throw new Error('a browser pop-up was used') })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete global.fetch })

const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 5)) })
const press = async (name) => { fireEvent.click(screen.getByRole('button', { name })); await settle() }
/** Presses a button that asks first, then answers. */
async function ask(name, yes = true) {

  await press(name)
  const dialog = screen.queryByRole('dialog')
  if (!dialog) return
  const [cancel, confirm] = within(dialog).getAllByRole('button')
  fireEvent.click(yes ? confirm : cancel)
  await settle()
}
// The cards under the fields load on their own, so they are waited for once here.
beforeAll(async () => { await Promise.all([import('./XeroCard'), import('./DocumentsCard'), import('./DepositCard'), import('./NotesCard'), import('./BcaSubmitCard')]) })
const show = async (car, props = {}) => { const v = render(<CarDetail car={car} liveFxRate={1.2} {...props} />); await settle(); return v }
/** Opens a field by its label, types, leaves it. */
async function edit(label, value) {
  fireEvent.click(screen.getByRole('button', { name: (n) => n.startsWith(label) }))
  const box = document.activeElement
  expect(['INPUT', 'TEXTAREA']).toContain(box.tagName)
  fireEvent.change(box, { target: { value } })
  fireEvent.blur(box)
  await settle()
}
const car = (path = '') => `/api/cars/${ID}${path}`

describe('opening a car', () => {
  it.each([['new', BASE], ['pending', PENDING], ['completed', { ...READY, status: 'completed', completed_at: '2026-12-02T10:00:00Z' }]])('%s: sends nothing but reads', async (_s, c) => {
    await show(c, { bcaEnabled: true })
    expect(calls).toEqual([])
    expect([...reads].sort()).toEqual(c.status === 'new' ? [car('/notes')] : [car('/bca'), car('/notes')])
  })
  it('does not ask about BCA at a studio without it', async () => {
    await show(PENDING)
    expect(reads).toEqual([car('/notes')])
  })
})

describe('fields', () => {
  it.each([
    ['UK reg', ' ZZ99 ZZZ ', { uk_reg: ' ZZ99 ZZZ ' }], ['Irish reg', '261-D-1', { irish_reg: '261-D-1' }], ['VIN', 'V1', { vin: 'V1' }],
    ['Make', '', { make: null }], ['Model', 'Model Y', { model: 'Model Y' }], ['Year', '2023', { vehicle_year: 2023 }],
    ['UK ex-VAT', '21000.5', { uk_purchase_price_ex_vat: 21000.5 }], ['UK VAT (£)', '', { uk_vat: null }],
    ['IE ex-VAT', '31000', { irish_sale_price_ex_vat: 31000, irish_sale_price_inc_vat: 38130 }],
    ['Sale price', '24600', { irish_sale_price_inc_vat: 24600, irish_sale_price_ex_vat: 20000 }],
    ['UK transporter', '300', { uk_transporter_cost: 300 }], ['Ferry', '200', { ferry_cost: 200 }],
    ['Import customs', '100', { import_customs_cost: 100 }], ['NCT', '55', { nct_cost: 55 }], ['Commission payout', '500', { additional_costs: 500 }],
  ])('%s', async (label, value, body) => {
    await show(BASE)
    await edit(label, value)
    expect(calls).toEqual([['PATCH', car(), body]])
  })
  it.each([
    ['Name', 'Sam Sample', { buyer_name: 'Sam Sample' }], ['Email', 'sam@example.test', { buyer_email: 'sam@example.test' }],
    ['Phone', '', null], ['Address', 'One\nTwo', { buyer_address: 'One\nTwo' }],
  ])('buyer %s', async (label, value, body) => {
    await show(PENDING)
    await edit(label, value)
    expect(calls).toEqual(body ? [['PATCH', car(), body]] : [])
  })
  it('a completed car has nothing to edit', async () => {
    await show({ ...READY, status: 'completed' })
    const field = screen.queryByRole('button', { name: (n) => n.startsWith('UK reg') })
    if (field) expect(field.disabled).toBe(true)
  })
})

describe('moving a car on', () => {
  it('to pending', async () => {
    await show(BASE); await press(/Move to Pending/i)
    expect(calls).toEqual([['POST', car('/promote'), { to: 'pending' }]])
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('to completed, only when nothing is outstanding', async () => {
    await show(PENDING)
    expect(screen.queryByRole('button', { name: /Mark completed/ })).toBeNull()
    cleanup()
    await show(READY); await press(/Mark completed/)
    expect(calls).toEqual([['POST', car('/promote'), { to: 'completed' }]])
  })
  it('BCA holds a car back until the pack is sent', async () => {
    await show(READY, { bcaEnabled: true })
    expect(screen.queryByRole('button', { name: /Mark completed/ })).toBeNull()
  })
  it('reopens', async () => {
    await show({ ...READY, status: 'completed' }); await press(/Reopen/)
    expect(calls).toEqual([['POST', car('/promote'), { to: 'pending' }]])
  })
  it('deletes only on a yes', async () => {
    await show(BASE); await ask(/^Delete( car)?$/, false)
    expect(calls).toEqual([])
    await ask(/^Delete( car)?$/)
    expect(calls).toEqual([['DELETE', car(), null]])
    expect(push).toHaveBeenCalledWith('/cars/active')
  })
})

describe('money', () => {
  it('issues the invoice once', async () => {
    await show(PENDING); await press(/Issue invoice/)
    expect(calls).toEqual([['POST', car('/issue-xero-invoice'), null]])
  })
  it('will not issue one with the buyer missing', async () => {
    await show({ ...PENDING, buyer_email: '' })
    expect(screen.getByRole('button', { name: /Issue invoice/ }).disabled).toBe(true)
  })
  it('voids and reissues only on a yes, and only after a price change', async () => {
    await show(READY)
    expect(screen.queryByRole('button', { name: /reissue/ })).toBeNull()
    cleanup(); calls.length = 0
    await show({ ...READY, xero_invoice_amount: 29000 })
    await ask(/reissue/, false)
    expect(calls).toEqual([])
    await ask(/reissue/)
    expect(calls).toEqual([['POST', car('/void-xero-invoice?reissue=true'), null]])
  })
  it('the UK VAT refund', async () => {
    await show(PENDING)
    const old = document.querySelector('button.w-10.h-5')
    fireEvent.click(old || screen.getByRole('switch')); await settle()
    expect(calls).toEqual([['PATCH', car(), { uk_vat_refund_received: true }]])
  })
  it('makes a deposit link for the amount typed', async () => {
    await show(PENDING)
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '750' } })
    await press(/Create deposit link/)
    expect(calls).toEqual([['POST', car('/issue-deposit-link'), { amount: 750 }]])
    expect(screen.getByLabelText('Deposit link').value).toBe('https://pay.example.test/deposit/tok2')
  })
  it('cancels a deposit only after a second press', async () => {
    await show({ ...PENDING, deposit_status: 'sent', deposit_token: 'tok', deposit_amount: 500 })
    await press(/Cancel deposit request/)
    expect(calls).toEqual([])
    const dialog = screen.queryByRole('dialog')
    if (dialog) { fireEvent.click(within(dialog).getAllByRole('button')[1]); await settle() } else await press(/Yes, cancel/)
    expect(calls).toEqual([['POST', car('/cancel-deposit'), null]])
  })
  it('a paid deposit offers no new link', async () => {
    await show({ ...PENDING, deposit_status: 'paid', deposit_paid_amount: 500, deposit_token: 'tok' })
    expect(screen.queryByRole('button', { name: /deposit link/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Cancel deposit/ })).toBeNull()
  })
})

describe('the BCA pack', () => {
  it('is sent only on a yes', async () => {
    await show(PENDING, { bcaEnabled: true })
    await ask(/^Submit to BCA/, false)
    expect(calls).toEqual([])
    await ask(/^Submit to BCA/)
    expect(calls).toEqual([['POST', car('/bca/submit'), null]])
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('cannot be sent with a document missing', async () => {
    serve = (m, u) => (u.endsWith('/bca') ? reply({ success: true, data: { ...BCA, staged: { doc_1: BCA.staged.doc_1 } } }) : null)
    await show(PENDING, { bcaEnabled: true })
    expect(screen.getByRole('button', { name: /^Submit to BCA/ }).disabled).toBe(true)
  })
  it('puts a file in its own slot, and removes one only on a yes', async () => {
    const { container } = await show(PENDING, { bcaEnabled: true })
    const inputs = [...container.querySelectorAll('input[type=file][accept="application/pdf,image/jpeg,image/png,image/webp"]')]
    expect(inputs).toHaveLength(2)
    fireEvent.change(inputs[1], { target: { files: [new File(['x'], 'new.pdf', { type: 'application/pdf' })] } }); await settle()
    expect(calls).toEqual([['POST', car('/bca/uploads/doc_2'), [['file', 'new.pdf']]]])
    calls.length = 0
    const remove = () => screen.queryAllByTitle('Remove')[0] || screen.getByRole('button', { name: /^Remove V5C/ })
    for (const yes of [false, true]) {
      fireEvent.click(remove()); await settle()
      const dialog = screen.queryByRole('dialog')
      if (dialog) { fireEvent.click(within(dialog).getAllByRole('button')[yes ? 1 : 0]); await settle() }
      expect(calls).toEqual(yes ? [['DELETE', car('/bca/uploads/doc_1'), null]] : [])
    }
  })
})

describe('notes and documents', () => {
  it('adds a note, trimmed', async () => {
    await show(BASE)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Scratch on door ' } })
    await press(/Add note/)
    expect(calls).toEqual([['POST', car('/notes'), { content: 'Scratch on door' }]])
  })
  it('deletes a note only on a yes', async () => {
    await show(BASE)
    await ask(/Delete note/, false)
    expect(calls).toEqual([])
    await ask(/Delete note/)
    expect(calls).toEqual([['DELETE', car('/notes/n1'), null]])
  })
})

describe('the list and a new car', () => {
  it('reads the studio and statuses it is given', async () => {
    serve = () => reply({ success: true, data: [BASE, PENDING] })
    render(<CarsList statuses={['new', 'pending']} locationId="l1" />); await settle()
    expect(reads).toEqual(['/api/cars?status=new%2Cpending&location_id=l1'])
    expect(calls).toEqual([])
  })
  it('sends the same new car', async () => {
    serve = (m) => (m === 'POST' ? reply({ success: true, data: { id: ID } }) : null)
    render(<AddCarButton locationId="l1" liveFxRate={1.2} />)
    await press(/Add car/)
    const box = (label) => {
      const l = [...document.querySelectorAll('label')].find((x) => x.textContent.startsWith(label))
      if (!l) return screen.getByLabelText(label)
      return (l.htmlFor && document.getElementById(l.htmlFor)) || l.parentElement.querySelector('input,textarea')
    }
    for (const [label, value] of [['UK registration', 'AB12 CDE'], ['Model', 'Model 3'], ['Year', '2022'], ['Price ex-VAT', '20000'], ['UK VAT', '4000'], ['IE ex-VAT', '30000'], ['Ferry', '200'], ['Notes', 'Two keys']]) fireEvent.change(box(label), { target: { value } })
    expect(box('Sale price').value).toBe('36900')
    fireEvent.submit(document.querySelector('form')); await settle()
    expect(calls).toEqual([['POST', '/api/cars', {
      uk_reg: 'AB12 CDE', irish_reg: '', vin: '', make: 'Tesla', model: 'Model 3', vehicle_year: 2022, uk_purchase_price_ex_vat: 20000, uk_vat: 4000,
      irish_sale_price_inc_vat: 36900, irish_sale_price_ex_vat: 30000, uk_transporter_cost: null, ferry_cost: 200, import_customs_cost: null, nct_cost: null,
      additional_costs: 500, notes: 'Two keys', location_id: 'l1',
    }]])
    expect(push).toHaveBeenCalledWith(`/cars/${ID}`)
  })
})
