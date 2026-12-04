// An account is answerable only for mail that arrived while its studio held
// the address. Adding an account must not hand its studio mail that was
// dead-lettered BEFORE the account existed: those rows stay with no studio
// (a master can still see and replay them).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))

import { restampOrphanInboundDeadLetters } from './webhook-dead-letter-restamp.js'
import { mailboxesRegisteredBy } from './email-mailboxes.js'

const L_ONE = 'a0000000-0000-0000-0000-000000000001'
const L_TWO = 'b0000000-0000-0000-0000-000000000002'
const MB_ONE = 'c0000000-0000-0000-0000-0000000000a1'
const MB_TWO = 'c0000000-0000-0000-0000-0000000000b1'

const REGISTERED = '2026-11-10T09:00:00.000Z'
const BEFORE = '2026-11-01T09:00:00.000Z'
const AFTER = '2026-11-20T09:00:00.000Z'

const mailbox = (over = {}) => ({
  id: MB_TWO, location_id: L_TWO, address: 'billing@studio.example.test', label: 'Billing',
  is_default: false, active: true, created_at: REGISTERED, updated_at: REGISTERED, ...over,
})
const orphan = (id, receivedAt, to = 'billing@studio.example.test', over = {}) => ({
  id, provider: 'postmark_inbound', event_type: 'no_matching_mailbox', status: 'pending',
  location_id: null, attempts: 0, received_at: receivedAt,
  payload: { ToFull: [{ Email: to, Name: '' }], OriginalRecipient: to, Subject: 'dummy', TextBody: 'dummy' },
  ...over,
})
const stampOf = (db, id) => db.tables.webhook_dead_letter.find((r) => r.id === id).location_id

beforeEach(() => vi.clearAllMocks())

describe('restampOrphanInboundDeadLetters: the account must have existed when the mail arrived', () => {
  it('leaves a row that arrived before the account was added with no studio', async () => {
    const db = createFakeDb({ tables: {
      email_mailboxes: [mailbox()],
      webhook_dead_letter: [orphan(1, BEFORE)],
    } })
    const out = await restampOrphanInboundDeadLetters(db, { reason: 'mailbox_created', mailboxId: MB_TWO })
    expect(out).toMatchObject({ ok: true, scanned: 1, stamped: 0 })
    expect(stampOf(db, 1)).toBeNull()
  })

  it('still stamps a row that arrived after the account was added (a reactivated account)', async () => {
    const db = createFakeDb({ tables: {
      email_mailboxes: [mailbox()],
      webhook_dead_letter: [orphan(1, BEFORE), orphan(2, AFTER)],
    } })
    const out = await restampOrphanInboundDeadLetters(db, { reason: 'mailbox_reactivated', mailboxId: MB_TWO })
    expect(out).toMatchObject({ ok: true, scanned: 2, stamped: 1 })
    expect(stampOf(db, 1)).toBeNull()
    expect(stampOf(db, 2)).toBe(L_TWO)
  })

  it('judges each row by its own arrival time, across studios', async () => {
    const db = createFakeDb({ tables: {
      email_mailboxes: [
        mailbox(),
        mailbox({ id: MB_ONE, location_id: L_ONE, address: 'hello@studio.example.test', created_at: BEFORE }),
      ],
      webhook_dead_letter: [
        orphan(1, AFTER, 'hello@studio.example.test'),
        orphan(2, BEFORE, 'billing@studio.example.test'),
        orphan(3, AFTER, 'billing@studio.example.test'),
      ],
    } })
    await restampOrphanInboundDeadLetters(db)
    expect(stampOf(db, 1)).toBe(L_ONE)
    expect(stampOf(db, 2)).toBeNull()
    expect(stampOf(db, 3)).toBe(L_TWO)
  })
})

describe('mailboxesRegisteredBy', () => {
  const early = mailbox({ id: MB_ONE, created_at: BEFORE })
  const late = mailbox({ id: MB_TWO, created_at: REGISTERED })

  it('keeps only accounts added at or before the given time', () => {
    expect(mailboxesRegisteredBy([early, late], BEFORE)).toEqual([early])
    expect(mailboxesRegisteredBy([early, late], REGISTERED)).toEqual([early, late])
    expect(mailboxesRegisteredBy([early, late], '2026-10-01T00:00:00.000Z')).toEqual([])
  })

  it('a time that cannot be read keeps nothing (never a guess)', () => {
    expect(mailboxesRegisteredBy([early, late], null)).toEqual([])
    expect(mailboxesRegisteredBy([early, late], 'not a time')).toEqual([])
    expect(mailboxesRegisteredBy([mailbox({ created_at: null }), mailbox({ created_at: 'nope' })], AFTER)).toEqual([])
    expect(mailboxesRegisteredBy(null, AFTER)).toEqual([])
  })
})
