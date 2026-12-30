// @vitest-environment jsdom
// MSGLIST.1 — one chat in the Messages list. The words are tested with the
// shared rules (shared/inbox-row-text.test.js); this is how the row wears them.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'
import ChatRow, { initialsOf } from './ChatRow.jsx'

afterEach(cleanup)
const H = 3600_000
const NOW = Date.parse('2026-11-25T12:00:00Z')
const at = (ms) => new Date(NOW + ms).toISOString()
const BASE = { id: 'c1', _ch: 'wa', last_message_at: at(-H), last_message_direction: 'inbound', last_message_preview: 'is there space?', window_expires_at: at(22 * H + 60_000) }
const row = (conv = {}, props = {}) => render(
  <ChatRow conv={{ ...BASE, ...conv }} name="Pat Example" nowMs={NOW} cfg={{ quietHours: 48, nudgeEnabled: false }} zone="Europe/Dublin" userId="me" onOpen={() => {}} {...props} />
)

describe('initialsOf', () => {
  it.each([['Pat Example', 'PE'], ['@some.one', 'SO'], ['pat', 'P'], ['353870000001', ''], [null, '']])('%s is "%s"', (name, out) => {
    expect(initialsOf(name)).toBe(out)
  })
})

describe('ChatRow', () => {
  it('shows the channel, the time, the message, the unread count and one label', () => {
    row({ unread_count: 2 })
    expect(screen.getByText('WhatsApp')).toBeTruthy()
    expect(screen.getByText('11:00')).toBeTruthy()
    expect(screen.getByTestId('row-preview').textContent).toBe('is there space?')
    expect(screen.getByText('2')).toBeTruthy()
    expect(screen.getAllByTestId('row-label').map(l => l.textContent)).toEqual(['22h left to reply'])
  })

  it('names Instagram on an Instagram row', () => {
    row({ _ch: 'ig' })
    expect(screen.getByText('Instagram')).toBeTruthy()
  })

  it('tells the time on the studio\'s clock', () => {
    row({}, { zone: 'America/New_York' })
    expect(screen.getByText('06:00')).toBeTruthy()
  })

  it('a searched message takes the place of the last one', () => {
    row({}, { snippet: '…space on Friday…' })
    expect(screen.getByText('…space on Friday…')).toBeTruthy()
    expect(screen.queryByTestId('row-preview')).toBeNull()
  })

  it('Done is there only when asked for, and does not open the chat', () => {
    const onOpen = vi.fn()
    const onDone = vi.fn()
    row({}, { onOpen })
    expect(screen.queryByTitle('Done')).toBeNull()
    cleanup()
    row({}, { onOpen, onDone, doneLabel: 'Done' })
    fireEvent.click(screen.getByRole('button', { name: 'Done (Pat Example)' }))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })
})
