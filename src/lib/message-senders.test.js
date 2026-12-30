import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn() }))
const { withSenderNames } = await import('./message-senders.js')

const ME = '5c000000-0000-4000-8000-000000000001'
const COLLEAGUE = '5c000000-0000-4000-8000-000000000002'
const REMOVED = '5c000000-0000-4000-8000-000000000003'
const out = (extra) => ({ direction: 'outbound', source: 'api', sent_by: null, ...extra })
let db
beforeEach(() => {
  db = createFakeDb({ tables: { profiles: [
    { id: ME, full_name: 'Alex Example', deleted_at: null },
    { id: COLLEAGUE, full_name: 'Sam Example', deleted_at: null },
    { id: REMOVED, full_name: 'Gone Example', deleted_at: '2026-01-01T00:00:00Z' },
  ] } })
})
const names = async (rows) => (await withSenderNames(db, rows, ME)).map((m) => m.sender_name)

describe('withSenderNames', () => {
  it('says You for the reader and names a colleague', async () => {
    expect(await names([out({ sent_by: ME }), out({ sent_by: COLLEAGUE })])).toEqual(['You', 'Sam'])
  })
  it('names nobody for a customer, Mia, an automatic message or a removed profile', async () => {
    expect(await names([
      { direction: 'inbound', sent_by: null }, out({ source: 'agent', sent_by: COLLEAGUE }), out(), out({ sent_by: REMOVED }),
    ])).toEqual([null, null, null, null])
  })
  it('reads no profile when nobody else wrote', async () => {
    await names([out({ sent_by: ME }), out()])
    expect(db.calls.map((c) => c.table)).not.toContain('profiles')
  })
  it('a failed read still gives the messages', async () => {
    db.errors.profiles = { select: { message: 'boom' } }
    expect(await names([out({ sent_by: ME }), out({ sent_by: COLLEAGUE })])).toEqual(['You', null])
  })
})
