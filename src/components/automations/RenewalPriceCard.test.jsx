// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import RenewalPriceCard from './RenewalPriceCard'

const LOC = 'a0000000-0000-0000-0000-000000000001'
const props = { locationId: LOC, canEdit: true, memberships: [{ id: 'p1', title: 'First Month', now: '€99 a month', period: 'a month' }, { id: 'p2', title: 'Quarterly', now: '€500 every 3 months', period: 'every 3 months' }] }
let fetchMock
beforeEach(() => {
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ success: true }) }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const fill = () => {
  fireEvent.change(screen.getByLabelText('Membership'), { target: { value: 'p1' } })
  fireEvent.change(screen.getByLabelText('Renewal price in euro, row 1'), { target: { value: '219' } })
}
const toggle = () => screen.getByRole('button', { name: /Turn automation/ })

describe('RenewalPriceCard', () => {
  it('starts off, and switching on saves the membership and price', async () => {
    render(<RenewalPriceCard {...props} />)
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    fill()
    fireEvent.click(screen.getByLabelText('Buyers are told this price before they pay'))
    fireEvent.click(toggle())
    await screen.findByText('Saved ✓')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/automations/renewal_price')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ location_id: LOC, enabled: true, config: { buyers_told: true, rules: [{ product_id: 'p1', price_cents: 21900 }] } })
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
  })
  it('will not switch on without the tick, and says why', async () => {
    render(<RenewalPriceCard {...props} />)
    fill()
    fireEvent.click(toggle())
    expect((await screen.findByRole('alert')).textContent).toContain('Tick that buyers are told')
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('refuses a price it cannot read, a repeated membership and a missing one', async () => {
    render(<RenewalPriceCard {...props} initialRules={[{ product_id: 'p1', price_cents: 21950 }]} />)
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByLabelText('Renewal price in euro, row 1').value).toBe('219.50')
    fireEvent.click(screen.getByText('+ Add another membership'))
    fireEvent.change(screen.getByLabelText('Renewal price in euro, row 2'), { target: { value: '550' } })
    save()
    expect((await screen.findByRole('alert')).textContent).toContain('Choose a membership')
    fireEvent.change(screen.getAllByLabelText('Membership')[1], { target: { value: 'p1' } })
    save()
    expect((await screen.findByRole('alert')).textContent).toContain('only be listed once')
    fireEvent.change(screen.getByLabelText('Renewal price in euro, row 2'), { target: { value: 'abc' } })
    save()
    expect((await screen.findByRole('alert')).textContent).toContain('Enter a price')
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 2' }))
    save()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await screen.findByText('Saved ✓')
  })
  it('is read-only for someone below manager', () => {
    render(<RenewalPriceCard {...props} canEdit={false} />)
    expect(toggle().disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(true)
  })
  it('a save the server refuses leaves the switch as it was', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ success: false, error: 'unknown_membership' }) })
    render(<RenewalPriceCard {...props} initialEnabled initialBuyersTold initialRules={[{ product_id: 'p1', price_cents: 21900 }]} />)
    fireEvent.click(toggle())
    expect((await screen.findByRole('alert')).textContent).toContain('not sold at this studio')
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
  })
})
