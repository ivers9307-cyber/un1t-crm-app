// @vitest-environment jsdom
// INBOXFOLLOW.1, MSGLIST.1 — the list's four tabs, newest first with the older
// chats under their own heading, one label a row, the studio's follow-up config
// from the list response, and the one-minute tick that moves threads between
// tabs. Fictional names only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, within, act } from '@testing-library/react'

vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({
    channel: () => { const ch = { on: () => ch, subscribe: () => ch }; return ch },
    removeChannel: () => {},
  }),
}))
vi.mock('@/components/CommandCentre', () => ({ default: () => <div /> }))
vi.mock('@/components/WAInbox', () => ({ default: () => <div /> }))
vi.mock('@/components/IGInbox', () => ({ default: () => <div /> }))

import UnifiedInbox from './UnifiedInbox.jsx'

const NOW = Date.parse('2026-11-25T12:00:00Z') // a Wednesday
const H = 3600_000
const ago = (ms) => new Date(NOW - ms).toISOString()
const ahead = (ms) => new Date(NOW + ms).toISOString()
const ME = 'u-me'

const waiting = (id, name, hours, extra = {}) => ({
  id, contacts: { name }, last_message_at: ago(hours * H), last_message_direction: 'inbound',
  customer_waiting_since: ago(hours * H), last_message_preview: `${name} preview`, window_expires_at: ahead(10 * H), ...extra,
})

let WA
let IG
let FOLLOWUP

beforeEach(() => {
  FOLLOWUP = { quietHours: 48, nudgeEnabled: false }
  WA = [
    // Bea wrote 30 hours ago: too long ago for an ordinary reply.
    waiting('w1', 'Cara Newest', 1),
    waiting('w2', 'Bea Older', 30, { window_expires_at: ago(6 * H) }),
    { id: 'w3', contacts: { name: 'Dan Mia' }, last_message_at: ago(2 * H), last_message_direction: 'outbound', handoff_requested_at: ago(2 * H), last_message_preview: 'Mia: a person will help', window_expires_at: ahead(2 * H) },
    { id: 'w4', contacts: { name: 'Eve Coach' }, last_message_at: ago(5 * H), last_message_direction: 'outbound', staff_owned_since: ago(5 * H), staff_waiting_since: ago(5 * H), last_message_preview: 'see you Friday', last_sender: 'Sam', window_expires_at: ahead(5 * H), assigned_to: ME },
    { id: 'w5', contacts: { name: 'Fay Snoozed' }, last_message_at: ago(6 * H), last_message_direction: 'inbound', customer_waiting_since: ago(6 * H), snoozed_until: '2026-11-27T09:00:00Z', snooze_note: 'Away until Friday', last_message_preview: 'Can I move my class?' },
    { id: 'w6', contacts: { name: 'Gus Approval' }, last_message_at: ago(8 * H), last_message_direction: 'outbound', pending_approval: true, last_message_preview: 'Pending pack', window_expires_at: ago(H) },
  ]
  IG = [{ id: 'i1', ig_username: 'ivy.gram', last_message_at: ago(3 * H), last_message_direction: 'inbound', customer_waiting_since: ago(3 * H), last_message_preview: 'hello?' }]
  vi.stubGlobal('fetch', vi.fn(async (url) => ({
    ok: true,
    status: 200,
    json: async () => {
      // A search (?q=) answers only the matching threads, as the real routes do.
      const q = new URL(String(url), 'http://localhost').searchParams.get('q')
      const only = (rows) => (q ? rows.filter(r => JSON.stringify(r).toLowerCase().includes(q.toLowerCase())) : rows)
      return String(url).includes('instagram')
        ? { success: true, conversations: only(IG) }
        : { success: true, conversations: only(WA), followup: FOLLOWUP }
    },
  })))
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(NOW)
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

async function renderInbox(props = {}) {
  render(<UnifiedInbox locationId="l1" userId={ME} timezone="Europe/Dublin" {...props} />)
  await act(async () => {}) // flush the first list read
}

const names = () => screen.getAllByRole('button')
  .map(b => b.textContent)
  .filter(t => /Cara|Bea|Dan|Eve|Fay|Gus|ivy/.test(t))
const chip = (label) => screen.getByRole('button', { name: new RegExp(`^${label}`) })

const firstNames = () => names().map(n => /Cara|Bea|Dan|Eve|Fay|Gus|ivy/.exec(n)[0])
const labels = () => screen.queryAllByTestId('row-label').map(l => l.textContent)

describe('the tabs', () => {
  it('shows four tabs in order, with a count on Needs reply and Follow up only', async () => {
    // Hal's chat has been quiet past the 48 hours, so it is the one to follow up.
    WA.push({ id: 'w7', contacts: { name: 'Hal Quiet' }, last_message_at: ago(60 * H), last_message_direction: 'outbound', staff_owned_since: ago(60 * H), staff_waiting_since: ago(60 * H), last_message_preview: 'any luck?', last_sender: 'You' })
    await renderInbox()
    const group = screen.getByRole('group', { name: 'Filter by queue' })
    const tabs = within(group).getAllByRole('button')
    expect(tabs.map(t => t.textContent)).toEqual(['Needs reply 5', 'Follow up 1', 'Waiting', 'All'])
    expect(tabs[0].getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(chip('Follow up'))
    expect(screen.getByText('Hal Quiet')).toBeTruthy()
    expect(names()).toHaveLength(0)
    expect(labels()).toEqual(['Quiet 2 days'])
  })

  it('Needs reply is newest first, with the chats past 24 hours under Older', async () => {
    await renderInbox()
    // Gus has a request to approve, but his window has closed, so he is with the older ones.
    expect(firstNames()).toEqual(['Cara', 'Dan', 'ivy', 'Gus', 'Bea'])
    const older = screen.getByRole('heading', { name: 'Older' })
    const after = (name) => !!(older.compareDocumentPosition(screen.getByText(name)) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(['@ivy.gram', 'Gus Approval', 'Bea Older'].map(after)).toEqual([false, true, true])
    expect(screen.getByText('More than 24 hours since they wrote. WhatsApp only lets you send a template.')).toBeTruthy()
  })

  it('has no Older heading on the other tabs, or when nothing is older', async () => {
    await renderInbox()
    fireEvent.click(chip('All'))
    expect(firstNames()).toEqual(['Cara', 'Dan', 'ivy', 'Eve', 'Fay', 'Gus', 'Bea'])
    expect(screen.queryByRole('heading', { name: 'Older' })).toBeNull()
    cleanup()
    WA = [WA[0]]
    await renderInbox()
    expect(screen.queryByRole('heading', { name: 'Older' })).toBeNull()
  })

  it('the owner filter narrows every tab', async () => {
    await renderInbox()
    fireEvent.click(chip('Waiting'))
    expect(firstNames().sort()).toEqual(['Eve', 'Fay'])
    const group = screen.getByRole('group', { name: 'Filter by owner' })
    fireEvent.click(within(group).getByRole('button', { name: 'Mine' }))
    expect(names()).toHaveLength(1)
    expect(names()[0]).toContain('Eve Coach')
  })
})

describe('rows', () => {
  it('each row has at most one label; an older chat has none unless a person is needed', async () => {
    await renderInbox()
    // Cara, Dan, then (older) Gus. Instagram has no reply window, so ivy has none.
    expect(labels()).toEqual(['10h left to reply', 'Mia needs help', 'Request to approve'])
  })

  it('always shows the last message, with who wrote it when it was us', async () => {
    await renderInbox()
    fireEvent.click(chip('Waiting'))
    expect(labels()).toEqual(['Snoozed until Fri 09:00 · Away until Friday'])
    expect(screen.getAllByTestId('row-preview').map(p => p.textContent)).toEqual(['Sam: see you Friday', 'Can I move my class?'])
  })

  it('Done shows on rows that ask something of a person, and not on a waiting row', async () => {
    await renderInbox()
    expect(screen.getAllByTitle('Done: no reply needed')).toHaveLength(3)
    expect(screen.getAllByTitle('Done: hand back to Mia')).toHaveLength(1)
    fireEvent.click(chip('Waiting'))
    expect(screen.queryAllByTitle(/^Done/)).toHaveLength(0)
  })

  it('pressing Done resolves that chat and takes it off the tab', async () => {
    await renderInbox()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done: no reply needed (Cara Newest)' })) })
    const call = fetch.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(call[0]).toBe('/api/whatsapp/conversations/w1')
    expect(JSON.parse(call[1].body)).toEqual({ resolved: true })
    expect(screen.queryByText('Cara Newest')).toBeNull()
  })
})

describe('search and config', () => {
  it('search ignores the tabs', async () => {
    await renderInbox()
    fireEvent.change(screen.getByPlaceholderText('Search people & messages'), { target: { value: 'Eve' } })
    await act(async () => { vi.advanceTimersByTime(400) })
    expect(names()).toHaveLength(1)
    expect(names()[0]).toContain('Eve Coach')
  })

  it('uses the studio\'s quiet window from the list response', async () => {
    // Replied 10 h ago: inside a 48 h window it waits; a 4 h window brings it back.
    WA = [{ id: 'w4', contacts: { name: 'Eve Coach' }, last_message_at: ago(10 * H), last_message_direction: 'outbound', staff_owned_since: ago(10 * H), staff_waiting_since: ago(10 * H), last_message_preview: 'Coach: see you Friday' }]
    IG = []
    await renderInbox()
    fireEvent.click(chip('Follow up'))
    expect(screen.queryByText('Eve Coach')).toBeNull()
    cleanup()
    FOLLOWUP = { quietHours: 4, nudgeEnabled: false }
    await renderInbox()
    fireEvent.click(chip('Follow up'))
    expect(screen.getByText('Eve Coach')).toBeTruthy()
    expect(labels()).toEqual(['Quiet 10h'])
  })
})

describe('the one-minute tick', () => {
  it('moves a thread from Waiting to Follow up when its quiet window ends, with no reload', async () => {
    // Quiet for 47 h 40 m of a 48 h window: it comes back in 20 minutes.
    WA = [{ id: 'w4', contacts: { name: 'Eve Coach' }, last_message_at: ago(47 * H + 40 * 60_000), last_message_direction: 'outbound', staff_owned_since: ago(48 * H), staff_waiting_since: ago(47 * H + 40 * 60_000), last_message_preview: 'Coach: see you Friday' }]
    IG = []
    await renderInbox()
    fireEvent.click(chip('Follow up'))
    expect(screen.queryByText('Eve Coach')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(21 * 60_000) })
    expect(screen.getByText('Eve Coach')).toBeTruthy()
    expect(chip('Follow up').textContent).toBe('Follow up 1')
    fireEvent.click(chip('Waiting'))
    expect(screen.queryByText('Eve Coach')).toBeNull()
  })
})
