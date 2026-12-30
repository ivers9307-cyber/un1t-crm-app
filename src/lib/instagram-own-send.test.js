// IGECHO.1 — a message the CRM sends comes back from Meta as an echo, and the
// two saves race. Whichever lands first, there is one row and it names the
// real sender.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { recordOwnInstagramSend, isOwnInstagramSend } from './instagram-own-send'

const LOC = 'b0000000-0000-4000-8000-000000000001'
const LOC2 = 'b0000000-0000-4000-8000-000000000002'
const CONV = 'c0000000-0000-4000-8000-000000000001'
const row = (over = {}) => ({
  conversation_id: CONV, contact_id: null, location_id: LOC, ig_message_id: 'mid-1',
  direction: 'outbound', message_type: 'text', body: 'hello there', status: 'sent',
  source: 'operator', sent_at: '2026-12-28T20:21:39.000Z', ...over,
})
const stored = (over = {}) => ({ id: 'd0000000-0000-4000-8000-000000000001', created_at: new Date().toISOString(), ...row(over) })
// The fake database has no partial unique index, so the refusal is scripted.
const DUPLICATE = { instagram_messages: { insert: { code: '23505', message: 'duplicate key value violates unique constraint "idx_ig_msg_mid"' } } }

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('recordOwnInstagramSend', () => {
  it('saves the message when the echo has not arrived', async () => {
    const db = createFakeDb({ tables: { instagram_messages: [] } })
    expect((await recordOwnInstagramSend(db, row())).error).toBeNull()
    expect(db.tables.instagram_messages).toHaveLength(1)
  })

  for (const source of ['operator', 'agent']) {
    it(`takes over the echo's row when it was saved first (${source})`, async () => {
      const db = createFakeDb({ tables: { instagram_messages: [stored({ source: 'instagram_app' })] }, errors: DUPLICATE })
      expect((await recordOwnInstagramSend(db, row({ source }))).error).toBeNull()
      const rows = db.tables.instagram_messages
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ source, body: 'hello there', ig_message_id: 'mid-1' })
    })
  }

  it('reports the refusal when the row holding the id is not an echo', async () => {
    const db = createFakeDb({ tables: { instagram_messages: [stored({ source: null, direction: 'inbound' })] }, errors: DUPLICATE })
    expect((await recordOwnInstagramSend(db, row())).error?.code).toBe('23505')
    expect(db.tables.instagram_messages[0]).toMatchObject({ direction: 'inbound', source: null })
  })

  it('reports any other failure as it is', async () => {
    const db = createFakeDb({ tables: { instagram_messages: [] }, errors: { instagram_messages: { insert: { code: '42501', message: 'denied' } } } })
    expect((await recordOwnInstagramSend(db, row())).error?.message).toBe('denied')
  })
})

describe('isOwnInstagramSend', () => {
  const ask = (db, over = {}, waitMs = 0) => isOwnInstagramSend(db, { locationId: LOC, messageId: 'mid-1', text: 'hello there', ...over }, { waitMs })

  it('knows a message already saved', async () => {
    expect(await ask(createFakeDb({ tables: { instagram_messages: [stored()] } }))).toBe(true)
  })

  it('waits for a save that is still on its way', async () => {
    const db = createFakeDb({ tables: { instagram_messages: [] } })
    vi.useFakeTimers()
    try {
      const answer = ask(db, {}, 3000)
      await vi.advanceTimersByTimeAsync(700)
      await db.from('instagram_messages').insert(row({ source: 'agent' }))
      await vi.advanceTimersByTimeAsync(3000)
      expect(await answer).toBe(true)
    } finally { vi.useRealTimers() }
  })

  it('says no for a reply typed in the Instagram app', async () => {
    expect(await ask(createFakeDb({ tables: { instagram_messages: [] } }))).toBe(false)
  })

  const partOne = 'A first sentence. '.repeat(45).trim()
  const long = `${partOne} ${'And the rest of it. '.repeat(20).trim()}`
  it('knows an earlier part of a long message, which is saved whole under its last part', async () => {
    const db = createFakeDb({ tables: { instagram_messages: [stored({ ig_message_id: 'mid-last', body: long, source: 'agent' })] } })
    expect(await ask(db, { messageId: 'mid-first', text: partOne })).toBe(true)
  })

  it('never takes a short app reply, another studio, an old message or an app row for a part', async () => {
    const at = (over) => createFakeDb({ tables: { instagram_messages: [stored({ ig_message_id: 'mid-last', body: long, source: 'agent', ...over })] } })
    expect(await ask(at(), { messageId: 'x', text: 'A first sentence.' })).toBe(false)
    expect(await ask(at({ location_id: LOC2 }), { messageId: 'x', text: partOne })).toBe(false)
    expect(await ask(at({ created_at: '2026-01-01T00:00:00.000Z' }), { messageId: 'x', text: partOne })).toBe(false)
    expect(await ask(at({ source: 'instagram_app' }), { messageId: 'x', text: partOne })).toBe(false)
  })
})
