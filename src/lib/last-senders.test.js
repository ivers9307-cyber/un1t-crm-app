import { describe, it, expect, vi } from 'vitest'
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
import { logWarn } from '@/lib/log'
import { attachLastSenders } from './last-senders'

// Records each call; `answers` gives each table's rows.
function fakeDb(answers) {
  const calls = []
  const db = { from: (table) => {
    const q = {}
    for (const m of ['select', 'in', 'eq', 'order', 'limit', 'is', 'not', 'neq', 'or']) {
      q[m] = (...args) => { calls.push([table, m, ...args]); return q }
    }
    q.then = (ok, no) => Promise.resolve(answers[table]).then(ok, no)
    return q
  } }
  return { db, calls }
}
const ours = (id) => ({ id, last_message_direction: 'outbound' })

describe('attachLastSenders', () => {
  it('names the reader, a colleague and Mia; no person recorded is the studio', async () => {
    const msg = (id, m) => ({ id, whatsapp_messages: [{ direction: 'outbound', source: 'manual', sent_by: null, ...m }] })
    const { db, calls } = fakeDb({
      whatsapp_conversations: { data: [msg('a', { sent_by: 'me' }), msg('b', { sent_by: 'p2' }), msg('c', { source: 'agent' }), msg('d', {})] },
      profiles: { data: [{ id: 'p2', full_name: 'Test Colleague' }] },
    })
    const rows = [ours('a'), ours('b'), ours('c'), ours('d'), { id: 'e', last_message_direction: 'inbound' }]
    await attachLastSenders(db, 'wa', rows, 'me')
    expect(rows.map((r) => r.last_sender)).toEqual(['You', 'Test', 'Mia', 'Studio', undefined])
    // One message per chat, and the customer's own rows are never read.
    expect(calls).toContainEqual(['whatsapp_conversations', 'in', 'id', ['a', 'b', 'c', 'd']])
    expect(calls).toContainEqual(['whatsapp_conversations', 'limit', 1, { referencedTable: 'whatsapp_messages' }])
  })
  it('Instagram records no sender: Mia or the studio', async () => {
    const { db } = fakeDb({ instagram_conversations: { data: [
      { id: 'a', instagram_messages: [{ direction: 'outbound', source: 'agent' }] },
      { id: 'b', instagram_messages: [{ direction: 'outbound', source: 'manual' }] },
    ] } })
    const rows = [ours('a'), ours('b')]
    await attachLastSenders(db, 'ig', rows, 'me')
    expect(rows.map((r) => r.last_sender)).toEqual(['Mia', 'Studio'])
  })
  it('a failed read leaves the rows without names and is logged', async () => {
    const { db } = fakeDb({ whatsapp_conversations: { error: { message: 'down' } } })
    const rows = [ours('a')]
    await attachLastSenders(db, 'wa', rows, 'me')
    expect(rows).toEqual([ours('a')])
    expect(logWarn).toHaveBeenCalled()
  })
})
