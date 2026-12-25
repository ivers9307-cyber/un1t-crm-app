// @vitest-environment jsdom
// LOOK.6: what the Orders list and one order send, once per press.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'
import { stubFetch, LOST, pressTwice } from '../../tests/helpers/fetch-log.js'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
import OrdersTable, { OrderRow } from './OrdersTable.jsx'
import OrderDetail from './OrderDetail.jsx'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); push.mockReset() })

const ROW = {
  id: 'o1', status: 'pending', payment_provider: 'revolut', source_type: 'offer_purchase', amount_cents: 4050, refunded_amount_cents: 0,
  currency: 'EUR', contact_name: 'Sam Demo', contact_email: 'sam@example.test', created_at: '2026-12-01T10:00:00Z', timezone: 'Europe/Dublin', metadata: {},
}
const press = async (name, root = screen) => { await act(async () => { fireEvent.click(root.getByRole('button', { name })) }) }
const twice = (name) => pressTwice(act, fireEvent, () => screen.getByRole('button', { name }))
const row = async (over, answer) => {
  const log = stubFetch(answer)
  const onChanged = vi.fn()
  await act(async () => { render(<table><tbody><OrderRow row={{ ...ROW, ...over }} onChanged={onChanged} /></tbody></table>) })
  return { ...log, onChanged }
}
const PAID = { status: 'completed' }
const openRefund = async (over = PAID, answer = () => ({ success: true, data: {} })) => {
  const r = await row(over, answer)
  await press(/Refund/)
  return r
}
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('clearing a pending order from its row', () => {
  it('asks first, sends an empty body once, and tells the list', async () => {
    const { writes, onChanged } = await row({}, () => ({ success: true }))
    await press(/Cancel/)
    expect(screen.getByText('Clear this pending order?')).toBeTruthy()
    expect(writes).toEqual([])
    await press('Keep')
    expect(writes).toEqual([])
    await press(/Cancel/)
    await twice(/Confirm|Clear order/)
    expect(writes).toEqual([['POST', '/api/orders/o1/cancel', {}]])
    expect(onChanged).toHaveBeenCalledTimes(1)
  })
  it('a refusal is shown and nothing is told to the list', async () => {
    const { onChanged } = await row({}, () => ({ status: 409, json: { success: false, error: 'Already paid.' } }))
    await press(/Cancel/)
    await press(/Confirm|Clear order/)
    expect(screen.getByText('Already paid.')).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
  })
  it('only a pending order has it; only a completed one can be refunded, whoever took the money', async () => {
    await row({ status: 'failed' }, () => ({}))
    expect(screen.queryByRole('button', { name: /Cancel|Refund/ })).toBeNull()
    cleanup()
    await row({ ...PAID, payment_provider: 'cash' }, () => ({}))
    expect(screen.queryByRole('button', { name: /Cancel|Refund/ })).toBeNull()
  })
})

describe('refunding from the row', () => {
  it('offers what is left after earlier refunds, and a full refund carries no amount', async () => {
    const { writes } = await openRefund({ ...PAID, refunded_amount_cents: 1050 })
    expect(screen.getByLabelText('Refund amount').value).toBe('30.00')
    type('Refund reason', '  Wrong size  ')
    await twice('Refund €30.00')
    expect(writes).toEqual([['POST', '/api/orders/o1/refund', { reason: 'Wrong size', request_id: expect.stringMatching(/^[0-9a-f-]{36}$/) }]])
  })
  it('a part refund is sent in cents', async () => {
    const { writes } = await openRefund()
    type('Refund amount', '10.15')
    type('Refund reason', 'Part')
    await press('Refund €10.15')
    expect(writes).toEqual([['POST', '/api/orders/o1/refund', { amount_cents: 1015, reason: 'Part', request_id: expect.any(String) }]])
  })
  it.each([['0', 'x', 'Enter a positive amount.'], ['40.51', 'x', 'Cannot refund more than what is left (€40.50).'], ['40.50', ' ', 'Give a reason for the refund.']])('refuses %s with reason "%s"', async (amount, reason, text) => {
    const { writes } = await openRefund()
    type('Refund amount', amount)
    type('Refund reason', reason)
    await press(/^Refund €/)
    expect(screen.getByText(text)).toBeTruthy()
    expect(writes).toEqual([])
  })
  it('Cancel sends nothing', async () => {
    const { writes } = await openRefund()
    await press('Cancel')
    expect(screen.queryByLabelText('Refund amount')).toBeNull()
    expect(writes).toEqual([])
  })
  it('a un1t.online sale files a card, and the row says so', async () => {
    const { writes, onChanged } = await openRefund({ ...PAID, payment_provider: 'un1t_online' }, () => ({ success: true, data: { refund_card_id: 'k' } }))
    type('Refund reason', 'Moved away')
    await press('File card')
    expect(writes).toEqual([['POST', '/api/orders/o1/refund', { reason: 'Moved away', request_id: expect.any(String) }]])
    expect(screen.getByText('Refund card filed. Refund it in un1t.online, then approve the card.')).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
  })
  it('a refusal keeps the amount and the reason', async () => {
    await openRefund(PAID, () => ({ status: 422, json: { success: false, error: 'Refused by the bank.' } }))
    type('Refund amount', '5')
    type('Refund reason', 'Part')
    await press(/^Refund €/)
    expect(screen.getByText('Refused by the bank.')).toBeTruthy()
    expect(screen.getByLabelText('Refund amount').value).toBe('5')
    expect(screen.getByLabelText('Refund reason').value).toBe('Part')
  })
  it('no answer: the words stay and a second try carries the same request id', async () => {
    const { writes, onChanged } = await openRefund(PAID, () => LOST)
    type('Refund reason', 'Lost')
    await press(/^Refund €/)
    await press(/^Refund €/)
    expect(writes).toHaveLength(2)
    expect(writes[1][2]).toEqual(writes[0][2])
    expect(onChanged).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Refund reason').value).toBe('Lost')
    expect(screen.getByText(/it is not known whether this went through/)).toBeTruthy()
    expect(screen.queryByText(/failed/i)).toBeNull()
  })
})

describe('the list', () => {
  const page = { success: true, data: [{ ...ROW, status: 'completed' }], counts: { completed: 60, pending: 2 }, total: 60, limit: 50 }
  it('asks for completed orders, then for each choice, starting again at page one', async () => {
    const { reads } = stubFetch(() => page)
    await act(async () => { render(<OrdersTable />) })
    expect(reads).toEqual(['/api/orders?status=completed&page=1&limit=50'])
    await press('Next')
    expect(reads.at(-1)).toBe('/api/orders?status=completed&page=2&limit=50')
    await press(/^Pending/)
    expect(reads.at(-1)).toBe('/api/orders?status=pending&page=1&limit=50')
    await act(async () => { fireEvent.change(screen.getByRole('combobox'), { target: { value: 'donation' } }) })
    expect(reads.at(-1)).toBe('/api/orders?status=pending&page=1&limit=50&source_type=donation')
    await press('Clear')
    await press(/Refresh/)
    expect(reads.at(-1)).toBe('/api/orders?status=pending&page=1&limit=50')
  })
  it('a list that did not load shows no count and no rows, and can be asked for again', async () => {
    let answer = page
    const { reads } = stubFetch(() => answer)
    await act(async () => { render(<OrdersTable />) })
    answer = LOST
    await press(/^Pending/)
    expect(screen.getByRole('alert').textContent).toMatch(/could not be loaded/)
    expect(screen.queryByText('Sam Demo')).toBeNull()
    expect(screen.queryByText('No orders here')).toBeNull()
    expect(screen.getByRole('button', { name: /^Pending/ }).textContent).toBe('Pending')
    answer = page
    await press('Try again')
    expect(reads).toHaveLength(3)
    expect(screen.getAllByText('Sam Demo').length).toBeGreaterThan(0)
  })
  it('a row opens the order; its buttons do not', async () => {
    stubFetch(() => page)
    await act(async () => { render(<OrdersTable />) })
    const table = screen.getAllByRole('table')[0]
    await press(/Refund/, within(table))
    expect(push).not.toHaveBeenCalled()
    await press('Cancel', within(screen.getByRole('dialog')))
    fireEvent.click(within(table).getByText('Sam Demo'))
    expect(push).toHaveBeenCalledWith('/orders/o1')
  })
})

describe('one order', () => {
  const chainRow = (id, status) => ({ id, status, amount_cents: 4050, currency: 'EUR', created_at: '2026-12-01T10:00:00Z' })
  const DATA = { order: { ...ROW }, timezone: 'Europe/Dublin', retry_chain: [chainRow('o1', 'pending'), chainRow('o2', 'pending'), chainRow('o3', 'failed')], events: [], source: {}, refunds: [] }
  const mount = async (write) => {
    const log = stubFetch((m) => (m === 'GET' ? { success: true, data: DATA } : write()))
    await act(async () => { render(<OrderDetail orderId="o1" />) })
    return log
  }
  it('clears this order after a yes, once, and reads it again', async () => {
    const { writes, reads } = await mount(() => ({ success: true }))
    await press('Cancel pending order')
    await press('Keep')
    expect(writes).toEqual([])
    await press('Cancel pending order')
    await twice(/Confirm|Clear order/)
    expect(writes).toEqual([['POST', '/api/orders/o1/cancel', {}]])
    expect(reads).toEqual(['/api/orders/o1', '/api/orders/o1'])
  })
  it('a pending attempt in the chain is cancelled only after a yes', async () => {
    const { writes } = await mount(() => ({ success: true }))
    const attempts = screen.getAllByTitle('Cancel this pending order')
    expect(attempts).toHaveLength(2)
    await act(async () => { fireEvent.click(attempts[1]) })
    expect(screen.getByRole('dialog').textContent).toMatch(/€40\.50.*It moves to the Cancelled tab/)
    await press('Keep')
    expect(writes).toEqual([])
    await act(async () => { fireEvent.click(attempts[1]) })
    await press('Clear order')
    expect(writes).toEqual([['POST', '/api/orders/o2/cancel', {}]])
  })
  it('a refused chain cancel says why', async () => {
    await mount(() => ({ status: 409, json: { success: false, error: 'Already paid.' } }))
    await act(async () => { fireEvent.click(screen.getAllByTitle('Cancel this pending order')[1]) })
    await press('Clear order')
    expect(screen.getByText('Already paid.')).toBeTruthy()
  })
})
