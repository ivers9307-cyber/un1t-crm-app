// @vitest-environment jsdom
// TRIALHAND.1 — the paid trial card says what to do, and can be closed as
// refunded. What it pins: Glofox's "once per person" refusal comes with its
// advice and without a pointless Retry; every paid card can be marked refunded,
// but only behind a second, deliberate press, and the card itself moves no
// money; and the card links to the order, where an owner refunds.
// STUCKTRIAL.1 — the card says which class to book by hand, and says it once.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import TrialPurchaseReviewCard from './TrialPurchaseReviewCard'
import { BOUGHT_ONCE_WHY, BOUGHT_ONCE_ADVICE } from '@/lib/trial-purchase-review'

const grant = {
  kind: 'grant', id: 't1', title: 'Ava Byrne', subtitle: 'The 14 Day Reset · €39.00 · 14 days', meta: 'UN1T Stillorgan',
  submittedAt: '2026-12-26T15:52:00Z', amount: 39, currency: 'EUR', why: 'Glofox refused the plan purchase. (NO_CREDITS)',
  email: 'ava@example.test', phone: '0850000000', contactId: 'c1', glofoxMemberId: 'gm-77', attempts: 1,
  mayHaveLanded: false, reasons: [], boughtOnce: false, advice: null, chosenClass: null, orderId: null, orderRefundedCents: null,
}
const once = { ...grant, why: BOUGHT_ONCE_WHY, boughtOnce: true, advice: BOUGHT_ONCE_ADVICE }
const help = { ...grant, kind: 'help', why: 'They asked for a call.', reasons: ['Past trial on record'] }

const REFUND_WARNING = 'Only confirm once the payment has been refunded to the buyer. This closes the card and their page will say the payment was refunded. The CRM moves no money and sends no email.'
const REFUND_DONE = 'Marked refunded. Their page now says the payment was refunded. No email was sent and the CRM moved no money.'

let fetchMock
const reply = (body, ok = true, status = 200) => fetchMock.mockResolvedValue({ ok, status, json: async () => body })
const buttons = () => screen.getAllByRole('button').map((b) => b.textContent.trim())
beforeEach(() => { fetchMock = vi.fn(); globalThis.fetch = fetchMock })
afterEach(cleanup)

describe('TrialPurchaseReviewCard — what to do', () => {
  it('a once-per-person refusal shows its advice and offers no Retry: the ways out are a grant by hand or a refund', () => {
    render(<TrialPurchaseReviewCard item={once} />)
    expect(screen.getByText(BOUGHT_ONCE_WHY)).toBeTruthy()
    expect(screen.getByText(BOUGHT_ONCE_ADVICE)).toBeTruthy()
    expect(buttons()).toEqual(['Mark granted, no confirmation email', 'Mark refunded', 'Mark granted in Glofox'])
    expect(screen.queryByText('Retry grant')).toBeNull()
  })

  it('any other paid card keeps Retry grant, gains Mark refunded, and shows no advice', () => {
    render(<TrialPurchaseReviewCard item={grant} />)
    expect(buttons()).toEqual(['Mark refunded', 'Mark granted, no confirmation email', 'Mark granted in Glofox', 'Retry grant'])
    expect(screen.queryByText(BOUGHT_ONCE_ADVICE)).toBeNull()
  })

  it('a help request (nobody paid) cannot be marked refunded', () => {
    render(<TrialPurchaseReviewCard item={{ ...help, advice: BOUGHT_ONCE_ADVICE, orderId: 'ord-1', orderRefundedCents: 3900 }} />)
    expect(buttons()).toEqual(['Mark handled'])
    expect(screen.queryByText(BOUGHT_ONCE_ADVICE)).toBeNull()
    expect(screen.queryByText('Open the order')).toBeNull()
    expect(document.body.textContent).not.toContain('refunded')
  })

  it('names the class once, as the list gives it, whatever else the item carries', () => {
    render(<TrialPurchaseReviewCard item={{ ...once, chosenClass: 'HIIT, Sun 27 Dec, 09:00', pickedClass: { name: 'HIIT', startsAt: '2026-12-27T09:00:00Z' } }} timezone="Europe/Dublin" />)
    expect(screen.getAllByText(/HIIT/)).toHaveLength(1)
    expect(screen.getByText('HIIT, Sun 27 Dec, 09:00')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Class they picked')
  })

  it('links to the order, and says so when the order already shows a refund', () => {
    render(<TrialPurchaseReviewCard item={{ ...once, orderId: 'ord-1' }} />)
    expect(screen.getByText('Open the order').closest('a').getAttribute('href')).toBe('/orders/ord-1')
    expect(document.body.textContent).not.toContain('The order shows')
    cleanup()
    render(<TrialPurchaseReviewCard item={{ ...once, orderId: 'ord-1', orderRefundedCents: 3900 }} />)
    expect(screen.getByText('The order shows €39.00 refunded. Mark it refunded to close this card.')).toBeTruthy()
    cleanup()
    render(<TrialPurchaseReviewCard item={once} />)
    expect(screen.queryByText('Open the order')).toBeNull()
  })
})

describe('TrialPurchaseReviewCard — Mark refunded', () => {
  it('asks first: the warning and Back / Confirm refunded replace the buttons, and nothing is sent', () => {
    render(<TrialPurchaseReviewCard item={once} />)
    fireEvent.click(screen.getByText('Mark refunded'))
    expect(screen.getByText(REFUND_WARNING)).toBeTruthy()
    expect(buttons()).toEqual(['Back', 'Confirm refunded'])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('Back returns to the buttons with nothing sent', () => {
    render(<TrialPurchaseReviewCard item={once} />)
    fireEvent.click(screen.getByText('Mark refunded'))
    fireEvent.click(screen.getByText('Back'))
    expect(screen.queryByText(REFUND_WARNING)).toBeNull()
    expect(buttons()).toEqual(['Mark granted, no confirmation email', 'Mark refunded', 'Mark granted in Glofox'])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('confirming posts { action: "refunded" } once, shows what happened and tells the queue', async () => {
    reply({ success: true, data: { status: 'refunded' } })
    const onDecided = vi.fn()
    render(<TrialPurchaseReviewCard item={once} onDecided={onDecided} />)
    fireEvent.click(screen.getByText('Mark refunded'))
    const confirm = screen.getByText('Confirm refunded')
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await waitFor(() => expect(screen.getByText(REFUND_DONE)).toBeTruthy())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/trial-purchases/t1/review')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ action: 'refunded' })
    expect(onDecided).toHaveBeenCalledTimes(1)
    // Decided: no buttons and no warning left on the card.
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByText(REFUND_WARNING)).toBeNull()
  })

  it('an item at another studio sends that studio with the request', async () => {
    reply({ success: true, data: { status: 'refunded' } })
    render(<TrialPurchaseReviewCard item={{ ...once, studioId: 'studio-2', studioName: 'Hatch Street' }} activeStudioId="studio-1" />)
    fireEvent.click(screen.getByText('Mark refunded'))
    fireEvent.click(screen.getByText('Confirm refunded'))
    await waitFor(() => expect(screen.getByText(REFUND_DONE)).toBeTruthy())
    expect(fetchMock.mock.calls[0][1].headers['x-active-location']).toBe('studio-2')
  })

  it('"already refunded" is said as that, never as granted', async () => {
    reply({ success: true, data: { already: true, status: 'refunded' } })
    render(<TrialPurchaseReviewCard item={once} />)
    fireEvent.click(screen.getByText('Mark refunded'))
    fireEvent.click(screen.getByText('Confirm refunded'))
    await waitFor(() => expect(screen.getByText('Already marked refunded.')).toBeTruthy())
    expect(document.body.textContent).not.toContain('Already granted')
  })

  it.each([
    ['already_granted', 'This purchase is already marked granted, so it cannot be marked refunded.'],
    ['in_progress', 'The processor is already working on this one. Refresh in a minute.'],
    ['write_failed', 'Could not mark it refunded (write_failed).'],
  ])('a refusal (%s) is said plainly and the card stays open, back on its buttons', async (code, text) => {
    reply({ success: false, error: code }, false, 409)
    const onDecided = vi.fn()
    render(<TrialPurchaseReviewCard item={once} onDecided={onDecided} />)
    fireEvent.click(screen.getByText('Mark refunded'))
    fireEvent.click(screen.getByText('Confirm refunded'))
    await waitFor(() => expect(screen.getByText(text)).toBeTruthy())
    expect(onDecided).not.toHaveBeenCalled()
    expect(buttons()).toEqual(['Mark granted, no confirmation email', 'Mark refunded', 'Mark granted in Glofox'])
  })

  it('a purchase someone else already marked refunded says so when another button is pressed', async () => {
    reply({ success: false, error: 'already_refunded' }, false, 409)
    render(<TrialPurchaseReviewCard item={grant} />)
    fireEvent.click(screen.getByText('Retry grant'))
    await waitFor(() => expect(screen.getByText('This purchase was already marked refunded.')).toBeTruthy())
  })

  it('every button is disabled while the request is in flight', async () => {
    let release
    fetchMock.mockReturnValue(new Promise((res) => { release = res }))
    render(<TrialPurchaseReviewCard item={once} />)
    fireEvent.click(screen.getByText('Mark refunded'))
    fireEvent.click(screen.getByText('Confirm refunded'))
    await waitFor(() => { for (const b of screen.getAllByRole('button')) expect(b.disabled).toBe(true) })
    release({ ok: true, status: 200, json: async () => ({ success: true, data: { status: 'refunded' } }) })
    await waitFor(() => expect(screen.getByText(REFUND_DONE)).toBeTruthy())
  })
})

// STUCKTRIAL.1 — the card says which class to book by hand.
const ITEM = { id: 'tp1', kind: 'grant', title: 'Ava Byrne', amount: 39, submittedAt: '2026-12-26T15:52:00Z', why: 'Glofox refused the plan purchase.', reasons: [], chosenClass: 'TETRA, Sun 27 Dec, 09:00' }

describe('TrialPurchaseReviewCard class line', () => {
  it('names the class and says marking granted does not book it', () => {
    render(<TrialPurchaseReviewCard item={ITEM} />)
    expect(screen.getByText('TETRA, Sun 27 Dec, 09:00')).toBeTruthy()
    expect(screen.getByText(/Mark granted does not book it/)).toBeTruthy()
  })
  it('a help card names the class without the granting note', () => {
    render(<TrialPurchaseReviewCard item={{ ...ITEM, kind: 'help' }} />)
    expect(screen.getByText('TETRA, Sun 27 Dec, 09:00')).toBeTruthy()
    expect(screen.queryByText(/Mark granted does not book it/)).toBeNull()
  })
  it('shows no class line when none was picked', () => {
    render(<TrialPurchaseReviewCard item={{ ...ITEM, chosenClass: null }} />)
    expect(screen.queryByText(/Wants to book/)).toBeNull()
  })
})
