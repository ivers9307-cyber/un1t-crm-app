// @vitest-environment jsdom
// APPROVALSQ.1 — "Clear, don't notify" on the Mia request card.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import AgentRequestDecideCard from './AgentRequestDecideCard'

const base = { id: 'r1', kind: 'class_booking', contactName: 'Ann', subtitle: 'Wants a class', reviewUrl: '/x' }
const ok = { success: true, request: { status: 'declined' }, executed: null, customer_notified: { sent: false, channel: null, reason: 'cleared' }, planned_end_date: null }

afterEach(cleanup)
beforeEach(() => {
  globalThis.fetch = vi.fn(async () => ({ status: 200, json: async () => ok }))
})

describe('AgentRequestDecideCard clear', () => {
  it("a waiting card offers Approve, Decline and tell them, Clear, don't notify", () => {
    render(<AgentRequestDecideCard item={base} />)
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Decline and tell them' })).toBeTruthy()
    expect(screen.getByRole('button', { name: "Clear, don't notify" })).toBeTruthy()
  })

  it("a failed card offers Fixed it, retry and Clear, don't notify, and no Decline and tell them", () => {
    render(<AgentRequestDecideCard item={{ ...base, failed: true, details: {} }} />)
    expect(screen.getByRole('button', { name: 'Fixed it, retry' })).toBeTruthy()
    expect(screen.getByRole('button', { name: "Clear, don't notify" })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Decline and tell them' })).toBeNull()
  })

  it('the confirm warns on a waiting class booking and not on a pause', () => {
    const { unmount } = render(<AgentRequestDecideCard item={base} />)
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    expect(screen.getByText('Mia told this customer the team would confirm. Clearing sends them nothing.')).toBeTruthy()
    unmount()
    render(<AgentRequestDecideCard item={{ ...base, kind: 'pause' }} />)
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    expect(screen.queryByText(/Clearing sends them nothing/)).toBeNull()
  })

  it('confirming sends a silent decline and shows the cleared line', async () => {
    render(<AgentRequestDecideCard item={base} />)
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    fireEvent.change(screen.getByPlaceholderText('Note (optional)'), { target: { value: 'dup' } })
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    expect(await screen.findByText('Cleared. The customer was not told.')).toBeTruthy()
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ status: 'declined', silent: true, decision_note: 'dup' })
  })

  it('a double click on confirm sends one request', async () => {
    render(<AgentRequestDecideCard item={base} />)
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    const confirm = screen.getByRole('button', { name: "Clear, don't notify" })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    await screen.findByText('Cleared. The customer was not told.')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('calls onDecided once', async () => {
    const onDecided = vi.fn()
    render(<AgentRequestDecideCard item={base} onDecided={onDecided} />)
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    await waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1))
    expect(onDecided).toHaveBeenCalledWith('r1', ok.request)
  })
})

describe('AgentRequestDecideCard chips and bodies', () => {
  const cancel = { ...base, kind: 'cancellation', details: { requested_end_date: '2026-12-01' } }

  it('clearing a cancellation card sends no end_date', async () => {
    render(<AgentRequestDecideCard item={cancel} />)
    expect(screen.getByLabelText('Membership ends')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    expect(screen.queryByLabelText('Membership ends')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    await screen.findByText('Cleared. The customer was not told.')
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ status: 'declined', silent: true, decision_note: null })
  })

  it("a cancellation card's kind chip is red and the Mia chip keeps text-mia", () => {
    const { container } = render(<AgentRequestDecideCard item={cancel} />)
    const chips = [...container.querySelectorAll('span[class*="bg-tone"]')]
    expect(chips.some((c) => /text-tone-rose-ink/.test(c.className))).toBe(true)
    expect(chips.some((c) => c.textContent.includes('Mia') && /text-mia/.test(c.className))).toBe(true)
  })

  it('Decline and tell them, then Confirm, sends no silent key', async () => {
    render(<AgentRequestDecideCard item={base} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decline and tell them' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm decline' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect('silent' in JSON.parse(fetch.mock.calls[0][1].body)).toBe(false)
  })
  it('shows a select checkbox only when selectable, and it toggles', () => {
    const onToggle = vi.fn()
    const { unmount } = render(<AgentRequestDecideCard item={base} />)
    expect(screen.queryByRole('checkbox')).toBeNull()
    unmount()
    render(<AgentRequestDecideCard item={base} selectable selected={false} onToggle={onToggle} />)
    const box = screen.getByRole('checkbox')
    expect(box.checked).toBe(false)
    fireEvent.click(box)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('a selected card shows its checkbox ticked', () => {
    render(<AgentRequestDecideCard item={base} selectable selected onToggle={() => {}} />)
    expect(screen.getByRole('checkbox').checked).toBe(true)
  })

  it('a card that already has an outcome shows no checkbox', async () => {
    render(<AgentRequestDecideCard item={base} selectable selected={false} onToggle={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    await screen.findByText('Cleared. The customer was not told.')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})

describe('AgentRequestDecideCard separate notes (APPROVALSQ.3)', () => {
  const body = (i = 0) => JSON.parse(fetch.mock.calls[i][1].body)

  it('a note typed in decline does not appear in clear', () => {
    render(<AgentRequestDecideCard item={base} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decline and tell them' }))
    fireEvent.change(screen.getByPlaceholderText('Note (optional)'), { target: { value: 'for decline' } })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    expect(screen.getByPlaceholderText('Note (optional)').value).toBe('')
  })

  it('a note typed in clear does not appear in decline', () => {
    render(<AgentRequestDecideCard item={base} />)
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    fireEvent.change(screen.getByPlaceholderText('Note (optional)'), { target: { value: 'for clear' } })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: 'Decline and tell them' }))
    expect(screen.getByPlaceholderText('Note (optional)').value).toBe('')
  })

  it('each PATCH carries only its own note', async () => {
    const { unmount } = render(<AgentRequestDecideCard item={base} />)
    fireEvent.click(screen.getByRole('button', { name: 'Decline and tell them' }))
    fireEvent.change(screen.getByPlaceholderText('Note (optional)'), { target: { value: 'declinenote' } })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    fireEvent.change(screen.getByPlaceholderText('Note (optional)'), { target: { value: 'clearnote' } })
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    await screen.findByText('Cleared. The customer was not told.')
    expect(body().decision_note).toBe('clearnote')
    unmount()

    fetch.mockClear()
    render(<AgentRequestDecideCard item={base} />)
    fireEvent.click(screen.getByRole('button', { name: "Clear, don't notify" }))
    fireEvent.change(screen.getByPlaceholderText('Note (optional)'), { target: { value: 'clearnote' } })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: 'Decline and tell them' }))
    fireEvent.change(screen.getByPlaceholderText('Note (optional)'), { target: { value: 'declinenote' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm decline' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    expect(body().decision_note).toMatch(/declinenote$/)
    expect(body().decision_note).not.toContain('clearnote')
  })

  it('the main line is normal size and colour', () => {
    render(<AgentRequestDecideCard item={base} />)
    const line = screen.getByText('Wants a class')
    expect(line.className).toContain('text-sm')
    expect(line.className).toContain('text-un1t-text')
    expect(line.className).not.toContain('text-un1t-subtle')
  })
})

