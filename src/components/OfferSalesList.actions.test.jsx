// @vitest-environment jsdom
// LOOK.6: what the offer sales queue and the stock limits send.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { stubFetch, LOST, pressTwice } from '../../tests/helpers/fetch-log.js'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }), useSearchParams: () => new URLSearchParams() }))
vi.mock('@/lib/use-viewer-zone', () => ({ useViewerZone: () => null }))
import OfferSalesList from './OfferSalesList'
import OfferStockPanel from './OfferStockPanel'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockReset() })
const SALE = { id: 'p1', buyer_name: 'Sam Demo', buyer_email: 'sam@example.test', amount_cents: 49700, paid_at: '2026-11-27T10:00:00Z', offer: { name: '3 Month Membership', bonus_headline: '+2 weeks' } }
const list = async (answer, props = { pending: [SALE], fulfilled: [] }) => {
  const log = stubFetch(answer)
  await act(async () => { render(<OfferSalesList {...props} timezone="Europe/Dublin" />) })
  return log
}
const twice = (name) => pressTwice(act, fireEvent, () => screen.getByRole('button', { name }))

describe('offer sales', () => {
  it.each([[true, 'Marked fulfilled. Confirmation emailed to the buyer.'], [false, /did not send/]])('marks fulfilled once with no body (emailed: %s)', async (emailed, text) => {
    const { writes } = await list(() => ({ success: true, data: { emailed } }))
    await twice(/Mark fulfilled/)
    expect(writes).toEqual([['POST', '/api/offer-purchases/p1/fulfil', null]])
    expect(screen.getByText(text)).toBeTruthy()
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('a refusal is shown and the list is not refreshed', async () => {
    await list(() => ({ status: 409, json: { success: false, error: 'Already fulfilled.' } }))
    await twice(/Mark fulfilled/)
    expect(screen.getByText('Already fulfilled.')).toBeTruthy()
    expect(refresh).not.toHaveBeenCalled()
  })
  it('sends a confirmation again, from either list', async () => {
    const { writes } = await list(() => ({ success: true, data: { to: 'sam@example.test' } }), { pending: [], fulfilled: [{ ...SALE, fulfilled_at: '2026-11-28T10:00:00Z' }] })
    await twice(/Send confirmation/)
    expect(writes).toEqual([['POST', '/api/offer-purchases/p1/send-confirmation', null]])
    expect(screen.getByText('Confirmation sent to sam@example.test.')).toBeTruthy()
  })
})

describe('stock limits', () => {
  const mount = async (answer) => {
    const log = stubFetch(answer)
    await act(async () => { render(<OfferStockPanel offers={[{ id: 'f1', name: 'Ten pack', limit: 20, sold: 12, held: 2 }]} />) })
    return log
  }
  const set = (v) => fireEvent.change(screen.getByLabelText(/Limit/), { target: { value: v } })
  it('shows the count, and saves a number or no limit', async () => {
    const { writes } = await mount(() => ({ success: true }))
    expect(screen.getByText('12 sold · 2 in checkout · 6 left')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(true)
    set('25'); await twice('Save')
    set(''); await twice('Save')
    expect(writes).toEqual([['PATCH', '/api/offer-stock/f1', { stock_limit: 25 }], ['PATCH', '/api/offer-stock/f1', { stock_limit: null }]])
  })
  it('refuses 0 without asking, and keeps the number on a refusal', async () => {
    const { writes } = await mount(() => ({ status: 500, json: { success: false, error: 'Not saved.' } }))
    set('0'); await twice('Save')
    expect(writes).toEqual([])
    set('30'); await twice('Save')
    expect(screen.getByRole('alert').textContent).toContain('Not saved.')
    expect(screen.getByLabelText(/Limit/).value).toBe('30')
  })
  it('no answer is not "Saved"', async () => {
    await mount(() => LOST)
    set('30'); await twice('Save')
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByText('Saved.')).toBeNull()
  })
})
