// @vitest-environment jsdom
//
// NOTEAUTHOR.1 — the inbox panel's Notes block (Profile tab) shows the latest
// CRM note. When a person left it the block takes the same orange highlight as
// the contact Timeline; for any other note it stays exactly as it was. The
// bundle says which (`latestNote.leftByPerson`, stamped by the route from the
// one rule in src/lib/note-author.js); the component decides nothing.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ children, ...p }) => <a {...p}>{children}</a> }))
vi.mock('@/components/ContactMarketingPreferencesCard', () => ({ default: () => null }))
vi.mock('@/components/SequencePicker', () => ({ default: () => null }))
vi.mock('@/components/BookPanel', () => ({ default: () => null }))

import CommandCentre from './CommandCentre'

const TEXT = 'Rang back, booked in for Thursday.'
const WHEN = '2026-12-01T10:00:00.000Z'

const bundle = (latestNote) => ({
  success: true,
  contact: { id: 'c1', name: 'Alex Example', location_id: 'loc1', tags: [] },
  activities: [],
  event_types: [],
  latestNote,
  signals: {
    churnClass: 'active', churnLabel: null, churnTier: null,
    arrearsCents: 0, arrearsCount: 0, visits30: 0, lastAttendedAt: null,
  },
})

// The Notes block as the panel draws it: the card, its heading, the note's
// text and the time under it.
async function notesBlock(latestNote) {
  vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).endsWith('/command-centre')
    ? { ok: true, json: async () => bundle(latestNote) }
    : { ok: true, json: async () => ({ success: true, rows: [] }) })))
  render(<CommandCentre contactId="c1" locationId="loc1" />)
  const body = await screen.findByText(TEXT)
  const card = body.parentElement
  return { card, heading: card.firstElementChild, body, time: card.lastElementChild }
}
const classesOf = (el) => el.className.split(/\s+/).filter(Boolean)

// What the block looked like before the highlight existed.
const PLAIN_CARD = 'bg-un1t-surface border border-un1t-border rounded-lg p-2.5'
const PLAIN_HEADING = 'text-[10px] uppercase tracking-wide text-un1t-subtle mb-1'
const PLAIN_BODY = 'text-xs text-un1t-text line-clamp-3'
const PLAIN_TIME = 'text-[10px] text-un1t-muted mt-1'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('CommandCentre Notes block', () => {
  it('highlights the latest note when a person left it: an orange tint with an orange edge', async () => {
    const { card } = await notesBlock({ content: TEXT, created_at: WHEN, leftByPerson: true })
    const classes = classesOf(card)
    expect(classes).toContain('bg-orange-500/10')
    expect(classes).toContain('before:bg-orange-500')
    expect(classes).toContain('before:absolute')
    expect(classes).toContain('relative')
    expect(classes).not.toContain('bg-un1t-surface')
    // Still the same card: its border, corners and padding are kept.
    for (const kept of ['border', 'border-un1t-border', 'rounded-lg', 'p-2.5']) expect(classes).toContain(kept)
  })

  it('turns the heading orange and says in words that staff left the note', async () => {
    const { heading } = await notesBlock({ content: TEXT, created_at: WHEN, leftByPerson: true })
    expect(classesOf(heading)).toContain('text-orange-800')
    expect(heading.textContent).toBe('Notes left by staff')
    expect(heading.querySelector('.sr-only').textContent).toBe(' left by staff')
  })

  it('keeps the highlighted note easy to read: the text stays in the main colour', async () => {
    const { body } = await notesBlock({ content: TEXT, created_at: WHEN, leftByPerson: true })
    expect(body.className).toBe(PLAIN_BODY)
  })

  it.each([
    ['a note nobody is known to have left', { content: TEXT, created_at: WHEN, leftByPerson: false }],
    ['a bundle from before the stamp existed', { content: TEXT, created_at: WHEN }],
    ['a note that only names an author', { content: TEXT, created_at: WHEN, author: 'staff' }],
  ])('leaves the block exactly as it was for %s', async (_name, latestNote) => {
    const { card, heading, body, time } = await notesBlock(latestNote)
    expect(card.className).toBe(PLAIN_CARD)
    expect(heading.className).toBe(PLAIN_HEADING)
    expect(heading.textContent).toBe('Notes')
    expect(body.className).toBe(PLAIN_BODY)
    expect(time.className).toBe(PLAIN_TIME)
  })
})
