// @vitest-environment jsdom
//
// CHARITY.10 — the staff donations list: totals tiles, the table, the CSV link,
// "Mark as refunded" only on paid rows (and only for managers), unconfirmed
// (awaiting_payment) rows with a Re-check, and the receipt column.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, waitFor, fireEvent, within } from '@testing-library/react'
import EventDonationsList, { mergeRows } from './EventDonationsList.jsx'

const PAYLOAD = {
  success: true,
  data: {
    currency: 'EUR',
    settings: { name: 'MS Ireland', match_multiplier: 2, include_entries: false },
    totals: { donations_cents: 2500, donations_matched_cents: 5000, entries_cents: 0, entries_matched_cents: 0, raised_cents: 5000, donation_count: 1 },
    donations: [
      { id: 'd1', paid_at: '2026-07-01T11:30:00Z', paid_at_label: '1 Jul 2026, 12:30', donor_name: 'Ava Byrne', donor_email: 'ava@example.com', amount_cents: 2500, match_multiplier: 2, matched_cents: 5000, currency: 'EUR', status: 'paid', message: 'Go team', receipt_email_status: 'sent', refunded_at: null, contact_id: 'c1' },
      { id: 'd2', paid_at: null, paid_at_label: null, donor_name: 'Ben Doyle', donor_email: 'ben@example.com', amount_cents: 1000, match_multiplier: null, matched_cents: 0, currency: 'EUR', status: 'awaiting_payment', message: null, receipt_email_status: null, refunded_at: null },
      { id: 'd3', paid_at: '2026-07-01T10:00:00Z', paid_at_label: '1 Jul 2026, 11:00', donor_name: 'Cara Lee', donor_email: 'cara@example.com', amount_cents: 1500, match_multiplier: 2, matched_cents: 0, currency: 'EUR', status: 'refunded', message: null, receipt_email_status: 'suppressed', refunded_at: '2026-07-02T09:00:00Z' },
      { id: 'd4', paid_at: null, paid_at_label: null, donor_name: 'Dan Kerr', donor_email: 'dan@example.com', amount_cents: 2000, match_multiplier: null, matched_cents: 0, currency: 'EUR', status: 'expired', message: null, receipt_email_status: 'failed', refunded_at: null },
    ],
  },
}

function stubFetch(handler) {
  const calls = []
  vi.stubGlobal('fetch', vi.fn((url, opts) => {
    calls.push({ url: String(url), opts })
    return Promise.resolve(handler(String(url), opts))
  }))
  return calls
}
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('EventDonationsList', () => {
  it('fetches the list, renders the totals and rows, and links the CSV export', async () => {
    const calls = stubFetch(() => json(PAYLOAD))
    const { container } = render(<EventDonationsList raceId="ev-1" canMarkRefunded />)
    await waitFor(() => expect(screen.getByText('Ava Byrne')).toBeTruthy())
    expect(calls[0].url).toBe('/api/events/ev-1/donations')
    expect(container.textContent).toContain('€25.00')
    expect(container.textContent).toContain('€50.00')
    expect(container.textContent).toContain('1 Jul 2026, 12:30')
    const csv = screen.getByText('Export CSV').closest('a')
    expect(csv.getAttribute('href')).toBe('/api/events/ev-1/donations?format=csv')
  })

  it('shows "Mark as refunded" only on paid rows', async () => {
    stubFetch(() => json(PAYLOAD))
    render(<EventDonationsList raceId="ev-1" canMarkRefunded />)
    await waitFor(() => expect(screen.getByText('Ava Byrne')).toBeTruthy())
    expect(screen.getAllByText('Mark as refunded')).toHaveLength(1)
  })

  it('hides the button from a caller who cannot mark refunds', async () => {
    stubFetch(() => json(PAYLOAD))
    render(<EventDonationsList raceId="ev-1" canMarkRefunded={false} />)
    await waitFor(() => expect(screen.getByText('Ava Byrne')).toBeTruthy())
    expect(screen.queryByText('Mark as refunded')).toBeNull()
  })

  it('confirms, POSTs the refund and reloads the list', async () => {
    const calls = stubFetch((url, opts) => (opts?.method === 'POST' ? json({ success: true, data: { changed: true } }) : json(PAYLOAD)))
    render(<EventDonationsList raceId="ev-1" canMarkRefunded />)
    await waitFor(() => expect(screen.getByText('Ava Byrne')).toBeTruthy())
    fireEvent.click(screen.getByText('Mark as refunded'))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('€25.00 from Ava Byrne. Refund the card in your payment provider first; this only records it.')
    expect(calls.filter((c) => c.opts?.method === 'POST')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as refunded' }))
    await waitFor(() => expect(calls.filter((c) => c.opts?.method === 'POST')).toHaveLength(1))
    expect(calls.find((c) => c.opts?.method === 'POST').url).toBe('/api/events/ev-1/donations/d1/refunded')
    await waitFor(() => expect(calls.filter((c) => !c.opts?.method)).toHaveLength(2))
  })

  it('labels an awaiting_payment row Unconfirmed, with a Re-check only on that row', async () => {
    stubFetch(() => json(PAYLOAD))
    render(<EventDonationsList raceId="ev-1" />)
    await waitFor(() => expect(screen.getByText('Ben Doyle')).toBeTruthy())
    const row = screen.getByText('Ben Doyle').closest('tr')
    expect(row.textContent).toContain('Unconfirmed')
    expect(screen.queryByText('Awaiting payment')).toBeNull()
    const buttons = screen.getAllByText('Re-check')
    expect(buttons).toHaveLength(1)
    expect(row.contains(buttons[0])).toBe(true)
  })

  it('also offers Re-check on a paid row whose receipt failed or never went, or with no linked contact; not on a settled one', async () => {
    const paid = PAYLOAD.data.donations[0]
    const rows = [
      paid, // receipt sent, contact linked: settled
      { ...paid, id: 'p2', donor_name: 'Eve Failed', receipt_email_status: 'failed' },
      { ...paid, id: 'p3', donor_name: 'Finn Unsent', receipt_email_status: null },
      { ...paid, id: 'p4', donor_name: 'Gia Unlinked', contact_id: null },
    ]
    const calls = stubFetch((url) => (url.startsWith('/api/public/') ? json({ success: true, data: { state: 'paid', paid: true } }) : json({ ...PAYLOAD, data: { ...PAYLOAD.data, donations: rows } })))
    render(<EventDonationsList raceId="ev-1" canMarkRefunded />)
    await waitFor(() => expect(screen.getByText('Eve Failed')).toBeTruthy())
    const recheckIn = (name) => Array.from(screen.getByText(name).closest('tr').querySelectorAll('button')).filter((b) => b.textContent === 'Re-check')
    expect(recheckIn('Ava Byrne')).toHaveLength(0)
    expect(recheckIn('Eve Failed')).toHaveLength(1)
    expect(recheckIn('Finn Unsent')).toHaveLength(1)
    expect(recheckIn('Gia Unlinked')).toHaveLength(1)
    // Mark as refunded still shows beside it for a manager.
    expect(screen.getByText('Eve Failed').closest('tr').textContent).toContain('Mark as refunded')
    fireEvent.click(recheckIn('Eve Failed')[0])
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/events/ev-1/donations')).toHaveLength(2))
    expect(calls.filter((c) => c.url === '/api/public/donations/p2')).toHaveLength(1)
  })

  it('Re-check asks the public status route (which re-checks the provider) and reloads the list', async () => {
    const calls = stubFetch((url) => (url.startsWith('/api/public/') ? json({ success: true, data: { state: 'paid', paid: true } }) : json(PAYLOAD)))
    render(<EventDonationsList raceId="ev-1" />)
    await waitFor(() => expect(screen.getByText('Ben Doyle')).toBeTruthy())
    fireEvent.click(screen.getByText('Re-check'))
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/events/ev-1/donations')).toHaveLength(2))
    expect(calls.filter((c) => c.url === '/api/public/donations/d2')).toHaveLength(1)
  })

  it('shows the receipt status per row: Sent, Suppressed, Failed, or a dash', async () => {
    stubFetch(() => json(PAYLOAD))
    render(<EventDonationsList raceId="ev-1" />)
    await waitFor(() => expect(screen.getByText('Ava Byrne')).toBeTruthy())
    expect(screen.getByText('Receipt')).toBeTruthy()
    const receiptCell = (name) => screen.getByText(name).closest('tr').querySelector('[data-col="receipt"]').textContent
    expect(receiptCell('Ava Byrne')).toBe('Sent')
    expect(receiptCell('Ben Doyle')).toBe('—')
    expect(receiptCell('Cara Lee')).toBe('Suppressed')
    expect(receiptCell('Dan Kerr')).toBe('Failed')
  })

  it('a list that could not be read says so, and never "No donations yet"', async () => {
    stubFetch(() => json({ success: false, error: 'Could not load donations' }, 500))
    render(<EventDonationsList raceId="ev-1" />)
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load donations')
    expect(screen.queryByText(/No donations yet/)).toBeNull()
  })

  it('does nothing when the confirm is declined', async () => {
    const calls = stubFetch(() => json(PAYLOAD))
    render(<EventDonationsList raceId="ev-1" canMarkRefunded />)
    await waitFor(() => expect(screen.getByText('Ava Byrne')).toBeTruthy())
    fireEvent.click(screen.getByText('Mark as refunded'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls.filter((c) => c.opts?.method === 'POST')).toHaveLength(0)
  })

  // RAFFLEDONATIONS.2 — raffle sales listed in the same table.
  const RAFFLE = [
    { id: 's1', sold_at: '2026-07-01T12:00:00Z', sold_at_label: '1 Jul 2026, 13:00', buyer_name: 'Sam Till', buyer_email: 'sam@example.com', quantity: 20, total_cents: 1000, tickets_label: '#003–#022', payment_method: 'card', channel: 'till', option_label: '20 for €10', email_status: 'sent' },
    { id: 's2', sold_at: '2026-07-01T10:30:00Z', sold_at_label: '1 Jul 2026, 11:30', buyer_name: 'Olive Web', buyer_email: 'olive@example.com', quantity: 1, total_cents: 100, tickets_label: '#023', payment_method: 'card', channel: 'online', option_label: null, email_status: null },
  ]

  it('lists raffle sales with a Raffle chip, tickets and method, no match and no actions', async () => {
    stubFetch(() => json({ ...PAYLOAD, data: { ...PAYLOAD.data, raffle_sales: RAFFLE } }))
    render(<EventDonationsList raceId="ev-1" canMarkRefunded />)
    await waitFor(() => expect(screen.getByText('Sam Till')).toBeTruthy())
    const row = screen.getByText('Sam Till').closest('tr')
    expect(row.textContent).toContain('Raffle')
    expect(row.textContent).toContain('€10.00')
    expect(row.textContent).toContain('20 tickets #003–#022 · card (20 for €10)')
    expect(row.textContent).toContain('1 Jul 2026, 13:00')
    expect(row.textContent).not.toContain('Paid')
    expect(row.querySelector('[data-col="receipt"]').textContent).toBe('Sent')
    expect(row.querySelector('button')).toBeNull()
    expect(screen.getByText('Olive Web').closest('tr').textContent).toContain('1 ticket #023 · online')
    // Only the paid donation still offers a refund.
    expect(screen.getAllByText('Mark as refunded')).toHaveLength(1)
  })

  it('orders donations and raffle sales together, newest first, untimed rows last', () => {
    const rows = mergeRows(PAYLOAD.data.donations, RAFFLE)
    expect(rows.map((r) => r.id)).toEqual(['raffle-s1', 'd1', 'raffle-s2', 'd3', 'd2', 'd4'])
  })
})
