// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

import CouldNotAnswer, { noteDraftFor } from './CouldNotAnswer'

// Made-up questions and ids only.
const ITEMS = [
  { reason: 'is there parking at the studio', channel: 'whatsapp', conversation_id: 'conv-1', created_at: '2026-12-07T10:00:00Z' },
  { reason: 'do you have showers', channel: 'instagram', conversation_id: 'conv-2', created_at: '2026-12-06T10:00:00Z' },
]
const LIST = { days: 7, count: 2, items: ITEMS }
const KINDS = [
  { category: 'knowledge_gap', label: 'Not in her knowledge', count: 2 },
  { category: 'account', label: 'Membership, payment or account', count: 5 },
  { category: 'booking', label: 'Booking she could not finish', count: 0 },
]
const reply = (body) => ({ json: async () => body })

beforeEach(() => { push.mockReset() })
afterEach(() => { cleanup(); delete global.fetch })

describe('noteDraftFor', () => {
  it('is switched off, has no answer, and carries the question as its title', () => {
    expect(noteDraftFor('is there parking at the studio'))
      .toEqual({ category: 'faq', title: 'is there parking at the studio', content: '', enabled: false })
  })
  it('cuts a long line to the title limit and never sends an empty title', () => {
    expect(noteDraftFor('x'.repeat(300)).title).toHaveLength(200)
    expect(noteDraftFor('   ').title).toBe('New entry')
    expect(noteDraftFor(null).title).toBe('New entry')
  })
})

describe('CouldNotAnswer', () => {
  it('lists the questions, each linked to its own inbox thread', () => {
    render(<CouldNotAnswer list={LIST} categories={KINDS} />)
    expect(screen.getByText('is there parking at the studio')).toBeTruthy()
    expect(screen.getByText('do you have showers')).toBeTruthy()
    const links = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(links).toEqual(['/communications/inbox?c=conv-1', '/communications/inbox?c=conv-2&ch=ig'])
    expect(screen.getByText(/last 7 days, 2 questions/)).toBeTruthy()
  })

  it('shows only the kinds that happened', () => {
    render(<CouldNotAnswer list={LIST} categories={KINDS} />)
    expect(screen.getByText('Not in her knowledge')).toBeTruthy()
    expect(screen.getByText('Membership, payment or account')).toBeTruthy()
    expect(screen.queryByText('Booking she could not finish')).toBeNull()
  })

  it('Write a note creates a switched-off entry and opens it in Knowledge', async () => {
    global.fetch = vi.fn(async () => reply({ success: true, entry: { id: 'k-9' } }))
    render(<CouldNotAnswer list={LIST} categories={KINDS} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Write a note' })[0])
    await waitFor(() => expect(push).toHaveBeenCalledWith('/settings/customer-agent?section=knowledge&note=k-9'))
    const [url, init] = global.fetch.mock.calls[0]
    expect(url).toBe('/api/agent/knowledge')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ category: 'faq', title: 'is there parking at the studio', content: '', enabled: false })
  })

  it('a refused create says so and goes nowhere', async () => {
    global.fetch = vi.fn(async () => reply({ success: false, error: 'Forbidden' }))
    render(<CouldNotAnswer list={LIST} categories={KINDS} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Write a note' })[1])
    expect((await screen.findByRole('alert')).textContent).toBe('Forbidden')
    expect(push).not.toHaveBeenCalled()
  })

  it('a failed request says so and goes nowhere', async () => {
    global.fetch = vi.fn(async () => { throw new Error('offline') })
    render(<CouldNotAnswer list={LIST} categories={KINDS} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Write a note' })[0])
    expect((await screen.findByRole('alert')).textContent).toBe('Could not start the note.')
    expect(push).not.toHaveBeenCalled()
  })

  it('an empty week says so, with no button', () => {
    render(<CouldNotAnswer list={{ days: 7, count: 0, items: [] }} categories={[]} />)
    expect(screen.getByText(/Nothing in the last 7 days/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Write a note' })).toBeNull()
    expect(screen.queryByText('Handoffs by kind')).toBeNull()
  })

  it('says when the list is cut', () => {
    render(<CouldNotAnswer list={{ days: 7, count: 60, items: ITEMS }} categories={[]} />)
    expect(screen.getByText('Showing the newest 2 of 60.')).toBeTruthy()
  })

  it('a list that could not be read is not drawn as an empty one', () => {
    const { container } = render(<CouldNotAnswer list={null} categories={null} />)
    expect(container.innerHTML).toBe('')
  })
})
