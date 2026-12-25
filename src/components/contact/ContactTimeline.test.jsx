// @vitest-environment jsdom
//
// NOTEAUTHOR.1 — the orange highlight on the contact Timeline (the profile
// page and the pipeline drawer). A row is highlighted only when the timeline
// says a person left it: `leftByPerson`, stamped by mergeTimeline and
// aggregatePerson from the one rule in src/lib/note-author.js. The component
// reads that stamp and decides nothing itself, and every other row keeps the
// markup it had before.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import ContactTimeline from './ContactTimeline.jsx'
import { mergeTimeline } from '@/lib/contact-view'

afterEach(cleanup)

const STAFF = 'Rang back, booked in for Thursday.'
const MIA = '[Mia] Asked about evening classes.'
const SYSTEM = 'Donated to the charity day.'
const UNKNOWN = 'A note from before the author was recorded.'
const SKIPPED = 'Sequence step skipped: no phone number.'

const NOTES = [
  { id: 'n-staff', content: STAFF, author: 'staff', created_at: '2026-12-01T10:00:00.000Z' },
  { id: 'n-mia', content: MIA, author: 'mia', created_at: '2026-12-01T09:00:00.000Z' },
  { id: 'n-system', content: SYSTEM, author: 'system', created_at: '2026-12-01T08:00:00.000Z' },
  { id: 'n-unknown', content: UNKNOWN, author: null, created_at: '2026-12-01T07:00:00.000Z' },
]
const ACTIVITIES = [
  { id: 'a-skip', type: 'note', note: SKIPPED, source: 'crm', created_at: '2026-12-01T06:00:00.000Z' },
]

// The row a line of text sits in, and the pieces of it the highlight touches.
const rowOf = (text) => screen.getByText(text).closest('.p-4.flex.gap-3')
const classesOf = (el) => el.className.split(/\s+/).filter(Boolean)
const labelOf = (row) => row.querySelector('span[class*="first-letter:uppercase"]')
const bubbleOf = (row) => row.querySelector('.rounded-full')

// What an ordinary row looks like. Every row that is not a
// person's note must still be exactly this.
const PLAIN_ROW = 'p-4 flex gap-3'
const PLAIN_LABEL = 'shrink-0 first-letter:uppercase text-sm font-semibold text-un1t-subtle'
const PLAIN_BODY = 'text-sm mt-1 whitespace-pre-wrap break-words text-un1t-subtle'

describe('ContactTimeline — one contact', () => {
  const show = () => render(<ContactTimeline timeline={mergeTimeline(NOTES, ACTIVITIES)} />)

  it('highlights a note a person left: an orange tint with an orange edge', () => {
    show()
    const row = classesOf(rowOf(STAFF))
    expect(row).toContain('bg-orange-500/10')
    expect(row).toContain('before:bg-orange-500')
    expect(row).toContain('before:absolute')
    expect(row).toContain('relative')
  })

  it('keeps the highlighted note easy to read: the body in the main text colour', () => {
    show()
    const body = classesOf(screen.getByText(STAFF))
    expect(body).toContain('text-un1t-text')
    expect(body).not.toContain('text-un1t-subtle')
  })

  it('carries the orange into the label and the icon of the highlighted note', () => {
    show()
    const row = rowOf(STAFF)
    expect(classesOf(labelOf(row))).toContain('text-orange-800')
    expect(classesOf(bubbleOf(row))).toContain('bg-orange-500/20')
  })

  it('says in words, for a screen reader, that staff left the note', () => {
    show()
    expect(labelOf(rowOf(STAFF)).textContent).toBe('Note left by staff')
    expect(labelOf(rowOf(STAFF)).querySelector('.sr-only').textContent).toBe(' left by staff')
  })

  it.each([
    ["Mia's note", MIA],
    ['a note code wrote', SYSTEM],
    ['a note with no recorded author', UNKNOWN],
    ['an activity of the note type', SKIPPED],
  ])('leaves %s exactly as it was', (_name, text) => {
    show()
    const row = rowOf(text)
    expect(row.className).toBe(PLAIN_ROW)
    expect(labelOf(row).className).toBe(PLAIN_LABEL)
    expect(labelOf(row).textContent).toBe('Note')
    expect(classesOf(bubbleOf(row))).toContain('bg-tone-neutral')
    expect(screen.getByText(text).className).toBe(PLAIN_BODY)
  })

  it('reads the stamp and nothing else: a row that only names an author is not highlighted', () => {
    render(<ContactTimeline timeline={[
      { id: 'raw', type: 'note', activityType: 'note', date: '2026-12-01T10:00:00.000Z', content: STAFF, author: 'staff' },
    ]} />)
    expect(rowOf(STAFF).className).toBe(PLAIN_ROW)
  })
})

describe('ContactTimeline — a grouped person', () => {
  const A = 'c0000000-0000-4000-8000-00000000000a'
  const B = 'c0000000-0000-4000-8000-00000000000b'
  const item = (sourceContactId, body, leftByPerson, hour) => ({
    sourceContactId, type: 'note', title: null, body, source: null, leftByPerson,
    createdAt: `2026-12-01T${hour}:00:00.000Z`,
  })
  const PERSON = {
    accounts: [{ contactId: A, name: 'Alex Example' }, { contactId: B, name: 'Alex E.' }],
    timeline: [item(A, STAFF, true, '10'), item(B, MIA, false, '09'), item(B, UNKNOWN, false, '07')],
  }
  const show = () => render(<ContactTimeline person={PERSON} />)

  it('highlights a note a person left on the merged timeline too', () => {
    show()
    const row = rowOf(STAFF)
    expect(classesOf(row)).toContain('bg-orange-500/10')
    expect(classesOf(row)).toContain('before:bg-orange-500')
    expect(classesOf(labelOf(row))).toContain('text-orange-800')
    expect(classesOf(screen.getByText(STAFF))).toContain('text-un1t-text')
    expect(labelOf(row).textContent).toBe('note left by staff')
  })

  it.each([
    ["Mia's note", MIA],
    ['a note with no recorded author', UNKNOWN],
  ])('leaves %s exactly as it was', (_name, text) => {
    show()
    const row = rowOf(text)
    expect(row.className).toBe(PLAIN_ROW)
    expect(labelOf(row).className).toBe(PLAIN_LABEL)
    expect(labelOf(row).textContent).toBe('note')
    expect(screen.getByText(text).className).toBe(PLAIN_BODY)
  })
})
