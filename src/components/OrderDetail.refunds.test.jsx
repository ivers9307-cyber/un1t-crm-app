// @vitest-environment jsdom
// REFUNDCANCEL.1 — the order page says what each refund did to the booking.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
import { RefundBookingHistory } from './OrderDetail.jsx'

afterEach(cleanup)
const when = (iso) => `at ${iso.slice(0, 10)}`
const R = (over) => ({ id: 'r', amount_cents: 1000, currency: 'EUR', status: 'completed', created_at: '2026-12-01T10:00:00Z', booking_outcome: 'kept', booking_error: null, actor_type: 'staff', actor_label: null, ...over })

describe('RefundBookingHistory', () => {
  it('lists each completed refund with its amount, when, and what happened to the booking', () => {
    render(<RefundBookingHistory when={when} refunds={[R({ id: 'a', booking_outcome: 'cancelled', amount_cents: 3000 }), R({ id: 'b' })]} />)
    expect(screen.getByText(/€30\.00/).textContent).toContain('at 2026-12-01')
    expect(screen.getByText('Refunded and booking cancelled.')).toBeTruthy()
    expect(screen.getByText('Refunded. Booking kept.')).toBeTruthy()
  })
  it('names a host who refunded', () => {
    render(<RefundBookingHistory when={when} refunds={[R({ actor_type: 'host', actor_label: 'Run Club' })]} />)
    expect(screen.getByText(/by host Run Club/)).toBeTruthy()
  })
  it('a failed cancel shows the warning and the reason', () => {
    render(<RefundBookingHistory when={when} refunds={[R({ booking_outcome: 'failed', booking_error: 'has_placed_solos' })]} />)
    expect(screen.getByText('Refunded, but the booking could not be cancelled: cancel it by hand.')).toBeTruthy()
    expect(screen.getByText(/has_placed_solos/)).toBeTruthy()
  })
  it('a refund with nothing to say about the booking still lists the money', () => {
    render(<RefundBookingHistory when={when} refunds={[R({ booking_outcome: 'not_upcoming' })]} />)
    expect(screen.getByText(/€10\.00/)).toBeTruthy()
    expect(screen.queryByText(/booking/i)).toBeNull()
  })
  it('renders nothing with no completed refunds', () => {
    const { container } = render(<RefundBookingHistory when={when} refunds={[R({ status: 'failed' })]} />)
    expect(container.textContent).toBe('')
  })
})
