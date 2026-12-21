// OPENSOON.1 — "tell me when booking opens": asking is one row and nothing
// else (no contact, no consent, no email); the round sends each notice once,
// claims a row before it writes to anyone, sends nothing for an event that
// was unpublished or whose opening was moved later, and stops at its cap.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb, eqOf } from './event-waitlist.test-helpers'

vi.mock('./postmark', async (importOriginal) => ({ isTransientSendError: (await importOriginal()).isTransientSendError, sendTransactionalEmail: vi.fn(async () => ({})) }))
vi.mock('./tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://gym.example.test') }))
vi.mock('./event-comms-location', async (importOriginal) => ({ ...(await importOriginal()), resolveEventCommsLocation: vi.fn(async () => ({ id: 'L1' })) }))
vi.mock('./event-email', async (importOriginal) => ({ ...(await importOriginal()), resolveEventBrand: vi.fn(async () => 'Example Studio') }))
vi.mock('./transactional-consent', () => ({ checkTransactionalConsent: vi.fn(async () => ({ allowed: true, reason: null })) }))
vi.mock('./race-contact-linking', () => ({ findContactInOrg: vi.fn(async () => null), findOrCreateRaceContact: vi.fn() }))
vi.mock('./log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

const { sendTransactionalEmail } = await import('./postmark')
const { resolveCustomerBaseUrl } = await import('./tenant-host')
const { resolveEventBrand } = await import('./event-email')
const { logError } = await import('./log')
const { checkTransactionalConsent } = await import('./transactional-consent')
const { findContactInOrg, findOrCreateRaceContact } = await import('./race-contact-linking')
const {
  requestOpenNotice, runOpenNotices, buildOpenNoticeEmail, openNoticeVerdict, openNoticeEligibility, countOpenNotices,
  retryDueAt, classifySendError, purgeOpenNotices,
  STALE_CLAIM_MS, RETRY_BASE_MS, RETRY_MAX_MS, RETENTION_DAYS,
} = await import('./event-open-notices')

const NOW = Date.parse('2026-07-01T09:05:00Z')
const EVENT = {
  id: 'e1', name: 'Mobility <Workshop>', slug: 'mob', kind: 'workshop', race_date: '2026-07-18', active: true, status: 'published',
  location_id: 'L1', host_id: null, sending_location_id: null,
  registration_opens_at: '2026-07-01T09:00:00Z', registration_closes_at: null,
  venue_name: 'The Hall', accent_hex: null, hero_image_url: null,
  locations: { id: 'L1', name: 'Example Studio', is_host_anchor: false, organization_id: 'o1', timezone: 'Europe/Dublin' },
  waves: [{ id: 'w1', capacity: 10, start_time: '10:00:00' }],
}
const row = (id, patch = {}) => ({ id, race_event_id: 'e1', location_id: 'L1', email: `${id}@example.test`, status: 'waiting', attempts: 0, claimed_at: null, notified_at: null, created_at: '2026-06-20T10:00:00Z', ...patch })

// A small stateful stand-in for the tables the round touches. `regs` are the
// event's live registrations (the sold-out read); a row may carry `race_date`
// (its event's day) for the purge's joined filter.
function roundDb({ rows, events = [], eventReads = [], regs = [], regsError = null }) {
  const state = { rows: rows.map((r) => ({ ...r })), reads: 0 }
  const db = fakeDb((q) => {
    if (q.table === 'race_events') {
      const ids = q.ops.find((o) => o[0] === 'in')?.[2] || []
      const source = eventReads.length ? (eventReads[Math.min(state.reads, eventReads.length - 1)]) : events
      state.reads += 1
      return { data: source.filter((e) => ids.includes(e.id)), error: null }
    }
    if (q.table === 'race_registrations') return regsError ? { data: null, error: regsError } : { data: regs, error: null }
    if (q.table !== 'event_open_notices') return { data: null, error: null }
    const col = (r, name) => (name === 'race.race_date' ? r.race_date : r[name])
    const match = (r) => q.ops.every((o) => {
      if (o[0] === 'eq') return col(r, o[1]) === o[2]
      if (o[0] === 'lt') return col(r, o[1]) != null && col(r, o[1]) < o[2]
      if (o[0] === 'in') return o[2].includes(col(r, o[1]))
      if (o[0] === 'is') return (col(r, o[1]) ?? null) === o[2]
      return true
    })
    if (q.action === 'update') {
      const hit = state.rows.filter(match)
      for (const r of hit) Object.assign(r, q.payload)
      return { data: hit.map((r) => ({ id: r.id })), error: null }
    }
    if (q.action === 'delete') {
      const hit = state.rows.filter(match)
      state.rows = state.rows.filter((r) => !hit.includes(r))
      return { data: hit.map((r) => ({ id: r.id })), error: null }
    }
    const limit = q.ops.find((o) => o[0] === 'limit')?.[1]
    const out = state.rows.filter(match).map((r) => ({ ...r }))
    return { data: limit ? out.slice(0, limit) : out, error: null }
  })
  db.state = state
  return db
}
const rowOf = (db, id) => db.state.rows.find((r) => r.id === id)
const statusOf = (db, id) => rowOf(db, id)?.status
const mailError = (errorCode, httpStatus) => Object.assign(new Error('refused'), { errorCode, httpStatus })

beforeEach(() => {
  vi.clearAllMocks()
  sendTransactionalEmail.mockResolvedValue({})
  checkTransactionalConsent.mockResolvedValue({ allowed: true, reason: null })
  findContactInOrg.mockResolvedValue(null)
  resolveCustomerBaseUrl.mockResolvedValue('https://gym.example.test')
  resolveEventBrand.mockResolvedValue('Example Studio')
})

describe('openNoticeVerdict / openNoticeEligibility', () => {
  it('sends only for a published, active event whose window is open', () => {
    expect(openNoticeVerdict(EVENT, NOW)).toBe('send')
    expect(openNoticeVerdict({ ...EVENT, registration_opens_at: '2026-07-02T09:00:00Z' }, NOW)).toBe('hold')
    expect(openNoticeVerdict({ ...EVENT, status: 'draft' }, NOW)).toBe('hold')
    expect(openNoticeVerdict({ ...EVENT, active: false }, NOW)).toBe('hold')
    expect(openNoticeVerdict(null, NOW)).toBe('hold')
  })
  it('an opening time that was removed means booking is open now', () => {
    expect(openNoticeVerdict({ ...EVENT, registration_opens_at: null }, NOW)).toBe('send')
  })
  it('expires when the event day has passed or booking has shut', () => {
    expect(openNoticeVerdict(EVENT, Date.parse('2026-07-19T12:00:00Z'))).toBe('expire')
    expect(openNoticeVerdict({ ...EVENT, registration_closes_at: '2026-07-01T09:01:00Z' }, NOW)).toBe('expire')
  })
  it('the form is offered only before the window opens', () => {
    const before = Date.parse('2026-06-30T09:00:00Z')
    expect(openNoticeEligibility(EVENT, before)).toBe('ok')
    expect(openNoticeEligibility(EVENT, NOW)).toBe('open')
    expect(openNoticeEligibility({ ...EVENT, status: 'draft' }, before)).toBe('not_public')
    expect(openNoticeEligibility(EVENT, Date.parse('2026-07-19T12:00:00Z'))).toBe('past')
  })
})

describe('requestOpenNotice', () => {
  it('adds one row with the lower-cased address and nothing else: a typed name is never stored', async () => {
    const db = fakeDb((q) => (q.action === 'insert' ? { data: { id: 'n1' }, error: null } : { data: null, error: null }))
    const out = await requestOpenNotice(db, { race: EVENT, email: '  Ann@Example.TEST ', name: ' Ann Example ' })
    expect(out).toEqual({ row: { id: 'n1' }, created: true, again: false })
    const insert = db.queries.find((q) => q.action === 'insert')
    expect(insert.table).toBe('event_open_notices')
    expect(insert.payload).toEqual({ race_event_id: 'e1', location_id: 'L1', email: 'ann@example.test' })
  })

  it('writes no contact, no consent and sends no email', async () => {
    const db = fakeDb((q) => (q.action === 'insert' ? { data: { id: 'n1' }, error: null } : { data: null, error: null }))
    await requestOpenNotice(db, { race: EVENT, email: 'ann@example.test' })
    expect([...new Set(db.queries.map((q) => q.table))]).toEqual(['event_open_notices'])
    expect(findOrCreateRaceContact).not.toHaveBeenCalled()
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(JSON.stringify(db.queries.map((q) => q.payload))).not.toMatch(/consent|marketing/)
  })

  it('asking twice is the same answer and changes nothing', async () => {
    const db = fakeDb((q) => (q.action === 'select' ? { data: { id: 'n1', status: 'waiting' }, error: null } : { data: null, error: null }))
    const out = await requestOpenNotice(db, { race: EVENT, email: 'ann@example.test', name: 'Someone Else' })
    expect(out).toEqual({ row: { id: 'n1' }, created: false, again: false })
    expect(db.queries.some((q) => q.action !== 'select')).toBe(false)
  })

  it('a double submit that loses the unique key is the existing row', async () => {
    let reads = 0
    const db = fakeDb((q) => {
      if (q.action === 'insert') return { data: null, error: { code: '23505' } }
      reads += 1
      return { data: reads === 1 ? null : { id: 'n1', status: 'waiting' }, error: null }
    })
    expect(await requestOpenNotice(db, { race: EVENT, email: 'ann@example.test' })).toEqual({ row: { id: 'n1' }, created: false, again: false })
  })

  it('asking again after the notice went waits again, only from that ended state', async () => {
    const db = fakeDb((q) => (q.action === 'select' ? { data: { id: 'n1', status: 'sent' }, error: null } : { data: null, error: null }))
    const out = await requestOpenNotice(db, { race: EVENT, email: 'ann@example.test' })
    expect(out.again).toBe(true)
    const update = db.queries.find((q) => q.action === 'update')
    expect(update.payload).toMatchObject({ status: 'waiting', attempts: 0, notified_at: null })
    expect(eqOf(update, 'status')).toBe('sent')
  })

  it('refuses without an address or an event', async () => {
    const db = fakeDb(() => ({ data: null, error: null }))
    expect(await requestOpenNotice(db, { race: EVENT, email: '   ' })).toEqual({ error: 'invalid' })
    expect(await requestOpenNotice(db, { race: null, email: 'ann@example.test' })).toEqual({ error: 'invalid' })
    expect(db.queries).toHaveLength(0)
  })
})

describe('buildOpenNoticeEmail', () => {
  const ctx = { eventName: 'Mobility <Workshop>', dateLabel: 'Saturday 18 July 2026', locationName: 'The Hall', firstName: 'Mallory', name: 'Mallory', eventUrl: 'https://gym.example.test/event/mob', brand: 'Example Studio' }
  it('is short: the event, its day, and the event page as a button and as text', () => {
    const { subject, htmlBody } = buildOpenNoticeEmail(ctx, EVENT)
    expect(subject).toBe('Booking is open for Mobility <Workshop>')
    expect(htmlBody).toContain('Booking is open.')
    expect(htmlBody).toContain('Saturday 18 July 2026')
    expect(htmlBody).toContain('href="https://gym.example.test/event/mob"')
    expect(htmlBody).toContain('Or open this link: https://gym.example.test/event/mob')
  })
  it('prints nothing a visitor typed, and escapes the event name', () => {
    const { subject, htmlBody } = buildOpenNoticeEmail(ctx, EVENT)
    expect(subject + htmlBody).not.toContain('Mallory')
    expect(htmlBody).toContain('Mobility &lt;Workshop&gt;')
    expect(htmlBody).not.toContain('<Workshop>')
  })
})

describe('retryDueAt / classifySendError', () => {
  const failedAt = '2026-07-01T09:00:00.000Z'
  const t = Date.parse(failedAt)
  it('a row never tried is due at once; a failed one waits 10 min doubling, 6 h at most', () => {
    expect(retryDueAt({ attempts: 0, claimed_at: null })).toBe(0)
    expect(retryDueAt({ attempts: 1, claimed_at: failedAt })).toBe(t + 2 * RETRY_BASE_MS)
    expect(retryDueAt({ attempts: 3, claimed_at: failedAt })).toBe(t + 8 * RETRY_BASE_MS)
    expect(retryDueAt({ attempts: 9, claimed_at: failedAt })).toBe(t + RETRY_MAX_MS)
    expect(retryDueAt({ attempts: 500, claimed_at: failedAt })).toBe(t + RETRY_MAX_MS)
    expect(retryDueAt({ attempts: 2, claimed_at: null })).toBe(0)
  })
  it('tells a refusal of this address from a passing failure from our own fault', () => {
    expect(classifySendError(mailError(406, 422))).toBe('permanent')
    expect(classifySendError(mailError(300, 422))).toBe('permanent')
    expect(classifySendError(mailError(429, 429))).toBe('transient')
    expect(classifySendError(mailError(null, 503))).toBe('transient')
    expect(classifySendError(Object.assign(new Error('slow'), { timedOut: true }))).toBe('transient')
    expect(classifySendError(new TypeError('fetch failed'))).toBe('transient')
    // No sender signature, a bad token, a bug: not this row's fault.
    expect(classifySendError(mailError(400, 422))).toBe('ours')
    expect(classifySendError(mailError(10, 401))).toBe('ours')
    expect(classifySendError(new Error('NEXT_PUBLIC_APP_URL is not set'))).toBe('ours')
  })
})

describe('runOpenNotices', () => {
  it('tells everyone waiting once, with a link on the tenant host', async () => {
    const db = roundDb({ rows: [row('a'), row('b')], events: [EVENT] })
    const counts = await runOpenNotices(db, { now: NOW })
    expect(counts).toMatchObject({ events: 1, sent: 2, held: 0 })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(2)
    const sent = sendTransactionalEmail.mock.calls[0][0]
    expect(sent.to).toBe('a@example.test')
    expect(sent.tag).toBe('event-open-notice')
    expect(sent.htmlBody).toContain('https://gym.example.test/event/mob')
    expect(statusOf(db, 'a')).toBe('sent')
    expect(db.state.rows[0].notified_at).toBeTruthy()
  })

  it('a second run sends nothing more', async () => {
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    await runOpenNotices(db, { now: NOW })
    const again = await runOpenNotices(db, { now: NOW + 600_000 })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
    expect(again.sent).toBe(0)
  })

  it('claims a row before sending: a row another run already took is not sent', async () => {
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    // The other run wins the row between this run's list read and its claim.
    const from = db.from.bind(db)
    db.from = (table) => {
      const b = from(table)
      const update = b.update
      b.update = (payload) => {
        if (payload.status === 'sending') db.state.rows[0].status = 'sending'
        return update(payload)
      }
      return b
    }
    const counts = await runOpenNotices(db, { now: NOW })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(counts.sent).toBe(0)
  })

  it('the claim is one update filtered on waiting, and the end stamp on sending', async () => {
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    await runOpenNotices(db, { now: NOW })
    const updates = db.queries.filter((q) => q.table === 'event_open_notices' && q.action === 'update')
    const claim = updates.find((q) => q.payload.status === 'sending')
    expect(eqOf(claim, 'status')).toBe('waiting')
    expect(eqOf(claim, 'id')).toBe('a')
    const end = updates.find((q) => q.payload.status === 'sent')
    expect(eqOf(end, 'status')).toBe('sending')
    expect(db.queries.indexOf(claim)).toBeLessThan(db.queries.indexOf(end))
  })

  it('sends nothing while the opening is still ahead, and leaves the rows waiting', async () => {
    const db = roundDb({ rows: [row('a')], events: [{ ...EVENT, registration_opens_at: '2026-07-03T09:00:00Z' }] })
    const counts = await runOpenNotices(db, { now: NOW })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(counts.held).toBe(1)
    expect(statusOf(db, 'a')).toBe('waiting')
  })

  it.each([
    ['unpublished', { status: 'draft' }],
    ['switched off', { active: false }],
  ])('sends nothing for an event that was %s', async (_label, patch) => {
    const db = roundDb({ rows: [row('a')], events: [{ ...EVENT, ...patch }] })
    await runOpenNotices(db, { now: NOW })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(statusOf(db, 'a')).toBe('waiting')
  })

  it('sends nothing for an event that is gone', async () => {
    const db = roundDb({ rows: [row('a')], events: [] })
    expect((await runOpenNotices(db, { now: NOW })).held).toBe(1)
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('reads the event again before sending: an opening moved later in the meantime sends nothing', async () => {
    const moved = { ...EVENT, registration_opens_at: '2026-07-05T09:00:00Z' }
    const db = roundDb({ rows: [row('a')], eventReads: [[EVENT], [moved]] })
    const counts = await runOpenNotices(db, { now: NOW })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(counts).toMatchObject({ sent: 0, held: 1 })
    expect(statusOf(db, 'a')).toBe('waiting')
    expect(db.queries.some((q) => q.action === 'update' && q.payload.status === 'sending')).toBe(false)
  })

  it('expires the rows of an event whose booking has shut or whose day has passed', async () => {
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    const counts = await runOpenNotices(db, { now: Date.parse('2026-07-19T12:00:00Z') })
    expect(counts.expired).toBe(1)
    expect(statusOf(db, 'a')).toBe('expired')
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('stops at its cap and leaves the rest waiting for the next run', async () => {
    const db = roundDb({ rows: [row('a'), row('b'), row('c')], events: [EVENT] })
    const counts = await runOpenNotices(db, { now: NOW, max: 2 })
    expect(counts).toMatchObject({ sent: 2, deferred: 1 })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(2)
    expect(statusOf(db, 'c')).toBe('waiting')
  })

  it('a send that failed for a passing reason is never the end: it waits, then is tried again until it goes', async () => {
    sendTransactionalEmail.mockRejectedValue(mailError(null, 503))
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    let t = NOW
    for (let i = 1; i <= 8; i += 1) {
      const out = await runOpenNotices(db, { now: t })
      expect(out.retry).toBe(1)
      expect(rowOf(db, 'a')).toMatchObject({ status: 'waiting', attempts: i, claimed_at: new Date(t).toISOString() })
      // Not due yet: the tick ten minutes on sends nothing.
      const early = await runOpenNotices(db, { now: t + 600_000 })
      expect(early).toMatchObject({ retry: 0, sent: 0, backing_off: 1 })
      t = retryDueAt(rowOf(db, 'a'))
    }
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(8)
    expect(statusOf(db, 'a')).toBe('waiting')
    // The outage ends: the notice goes.
    sendTransactionalEmail.mockResolvedValue({})
    expect((await runOpenNotices(db, { now: t })).sent).toBe(1)
    expect(statusOf(db, 'a')).toBe('sent')
  })

  it('a waiting row stops being tried only when its event is over', async () => {
    sendTransactionalEmail.mockRejectedValue(mailError(null, 503))
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    await runOpenNotices(db, { now: NOW })
    const out = await runOpenNotices(db, { now: Date.parse('2026-07-19T12:00:00Z') })
    expect(out.expired).toBe(1)
    expect(statusOf(db, 'a')).toBe('expired')
  })

  it('an address the provider refused for good is skipped with the code, and not retried', async () => {
    sendTransactionalEmail.mockRejectedValue(mailError(406, 422))
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    expect(await runOpenNotices(db, { now: NOW })).toMatchObject({ skipped: 1, retry: 0 })
    expect(rowOf(db, 'a')).toMatchObject({ status: 'skipped', outcome: 'mail_refused_406', attempts: 0 })
    await runOpenNotices(db, { now: NOW + 86_400_000 })
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
  })

  it('a refusal that is our own fault costs no row an attempt and stops the run for that event only', async () => {
    const other = { ...EVENT, id: 'e2', slug: 'other' }
    sendTransactionalEmail.mockImplementation(async ({ htmlBody }) => { if (htmlBody.includes('/event/mob')) throw mailError(400, 422); return {} })
    const db = roundDb({ rows: [row('a'), row('b'), row('c', { race_event_id: 'e2' })], events: [EVENT, other] })
    const out = await runOpenNotices(db, { now: NOW })
    expect(out).toMatchObject({ sent: 1, retry: 0, blocked: 2 })
    expect(rowOf(db, 'a')).toMatchObject({ status: 'waiting', attempts: 0, claimed_at: null })
    expect(rowOf(db, 'b')).toMatchObject({ status: 'waiting', attempts: 0, claimed_at: null })
    expect(statusOf(db, 'c')).toBe('sent')
    // b was never claimed nor mailed.
    expect(sendTransactionalEmail.mock.calls.filter((c) => c[0].to === 'b@example.test')).toHaveLength(0)
    expect(logError).toHaveBeenCalled()
  })

  it.each([
    ['the event page address', () => resolveCustomerBaseUrl.mockRejectedValue(new Error('read failed'))],
    ['the brand', () => resolveEventBrand.mockRejectedValue(new Error('read failed'))],
  ])('when %s cannot be read nobody is claimed or mailed, and no attempt is counted', async (_label, arrange) => {
    arrange()
    const db = roundDb({ rows: [row('a'), row('b')], events: [EVENT] })
    const out = await runOpenNotices(db, { now: NOW })
    expect(out).toMatchObject({ sent: 0, retry: 0, blocked: 2 })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(db.queries.some((q) => q.action === 'update' && q.payload.status === 'sending')).toBe(false)
    expect(rowOf(db, 'a')).toMatchObject({ status: 'waiting', attempts: 0 })
  })

  it('resolves the event page address and the brand once per event, however many rows', async () => {
    const db = roundDb({ rows: [row('a'), row('b'), row('c'), row('d')], events: [EVENT] })
    expect((await runOpenNotices(db, { now: NOW })).sent).toBe(4)
    expect(resolveCustomerBaseUrl).toHaveBeenCalledTimes(1)
    expect(resolveEventBrand).toHaveBeenCalledTimes(1)
  })

  it('rows never tried go before rows that failed, whatever their age', async () => {
    const failedAt = new Date(NOW - 3 * 3600_000).toISOString()
    const db = roundDb({ rows: [
      row('old-failed', { attempts: 2, claimed_at: failedAt, created_at: '2026-06-01T10:00:00Z' }),
      row('new-1', { created_at: '2026-06-25T10:00:00Z' }),
      row('new-2', { created_at: '2026-06-26T10:00:00Z' }),
    ], events: [EVENT] })
    const out = await runOpenNotices(db, { now: NOW, max: 2 })
    expect(sendTransactionalEmail.mock.calls.map((c) => c[0].to)).toEqual(['new-1@example.test', 'new-2@example.test'])
    expect(out.deferred).toBe(1)
    expect(statusOf(db, 'old-failed')).toBe('waiting')
  })

  it('stops claiming when its time is up and leaves the rest waiting', async () => {
    let t = 0
    const clock = () => t
    sendTransactionalEmail.mockImplementation(async () => { t += 50_000; return {} })
    const db = roundDb({ rows: [row('a'), row('b'), row('c'), row('d')], events: [EVENT] })
    const out = await runOpenNotices(db, { now: NOW, clock, deadlineMs: 100_000 })
    expect(out).toMatchObject({ sent: 2, deferred: 2 })
    expect(statusOf(db, 'c')).toBe('waiting')
    expect(rowOf(db, 'c').attempts).toBe(0)
  })

  it('a send that hangs is cut off, and the row is tried again later', async () => {
    sendTransactionalEmail.mockImplementation(() => new Promise(() => {}))
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    const out = await runOpenNotices(db, { now: NOW, sendTimeoutMs: 20 })
    expect(out.retry).toBe(1)
    expect(rowOf(db, 'a')).toMatchObject({ status: 'waiting', attempts: 1, outcome: 'timeout' })
  })

  it('does not say "booking is open" for an event already full: skipped as sold_out, nobody mailed', async () => {
    const full = { ...EVENT, waves: [{ id: 'w1', capacity: 1, start_time: '10:00:00' }] }
    const db = roundDb({ rows: [row('a'), row('b')], events: [full], regs: [{ id: 'r1', wave_id: 'w1', status: 'confirmed', registered_at: '2026-07-01T09:01:00Z', team: null }] })
    const out = await runOpenNotices(db, { now: NOW })
    expect(out).toMatchObject({ sent: 0, skipped: 2 })
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(rowOf(db, 'a')).toMatchObject({ status: 'skipped', outcome: 'sold_out' })
  })

  it('room that cannot be read is unknown, and unknown sends', async () => {
    const db = roundDb({ rows: [row('a')], events: [EVENT], regsError: { message: 'boom' } })
    expect((await runOpenNotices(db, { now: NOW })).sent).toBe(1)
  })

  it('with no table (code live before migration 921) it does nothing and says so', async () => {
    const db = fakeDb(() => ({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.event_open_notices'" } }))
    const out = await runOpenNotices(db, { now: NOW })
    expect(out).toMatchObject({ table_missing: true, sent: 0 })
    expect(db.queries).toHaveLength(1)
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
  })

  it('does not write to an address the organisation may not write to, and does not retry it', async () => {
    findContactInOrg.mockResolvedValue('c1')
    checkTransactionalConsent.mockResolvedValue({ allowed: false, reason: 'email_bounced' })
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    const counts = await runOpenNotices(db, { now: NOW })
    expect(counts.skipped).toBe(1)
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(statusOf(db, 'a')).toBe('skipped')
    expect(checkTransactionalConsent).toHaveBeenCalledWith(expect.objectContaining({ contactId: 'c1', channel: 'email' }))
  })

  it('looks the address up in the event\'s organisation and never creates a contact', async () => {
    const db = roundDb({ rows: [row('a')], events: [EVENT] })
    await runOpenNotices(db, { now: NOW })
    expect(findContactInOrg).toHaveBeenCalledWith(db, 'L1', 'a@example.test')
    expect(findOrCreateRaceContact).not.toHaveBeenCalled()
    expect(db.queries.some((q) => q.table === 'contacts')).toBe(false)
  })

  it('releases a claim left by a run that died, and only an old one', async () => {
    const old = new Date(NOW - STALE_CLAIM_MS - 60_000).toISOString()
    const recent = new Date(NOW - 60_000).toISOString()
    const db = roundDb({ rows: [row('a', { status: 'sending', claimed_at: old, attempts: 1 }), row('b', { status: 'sending', claimed_at: recent, attempts: 1 })], events: [EVENT] })
    const counts = await runOpenNotices(db, { now: NOW })
    expect(counts.recovered).toBe(1)
    expect(statusOf(db, 'a')).toBe('sent')
    expect(statusOf(db, 'b')).toBe('sending')
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
  })

  it('throws when the list cannot be read (the cron route reports it beside the offers)', async () => {
    const db = fakeDb((q) => (q.action === 'select' ? { data: null, error: { message: 'boom' } } : { data: [], error: null }))
    await expect(runOpenNotices(db, { now: NOW })).rejects.toThrow(/event_open_notices read failed/)
  })
})

describe('purgeOpenNotices (retention)', () => {
  const DAY = 86_400_000
  const long = new Date(NOW - (RETENTION_DAYS + 2) * DAY).toISOString()
  const recent = new Date(NOW - 2 * DAY).toISOString()
  it('deletes every row of an event 30 days after its date, and an ended row of an undated event 30 days after it ended', async () => {
    const db = roundDb({ rows: [
      row('old-sent', { status: 'sent', race_date: '2026-05-20', updated_at: recent }),
      row('old-waiting', { race_date: '2026-05-20', updated_at: recent }),
      row('just-past', { status: 'sent', race_date: '2026-06-10', updated_at: long }),
      row('upcoming', { status: 'sent', race_date: '2026-07-18', updated_at: long }),
      row('undated-ended', { status: 'expired', race_date: null, updated_at: long }),
      row('undated-fresh', { status: 'sent', race_date: null, updated_at: recent }),
      row('undated-waiting', { race_date: null, updated_at: long }),
    ] })
    expect(await purgeOpenNotices(db, { now: NOW })).toBe(3)
    expect(db.state.rows.map((r) => r.id).sort()).toEqual(['just-past', 'undated-fresh', 'undated-waiting', 'upcoming'])
  })
  it('is bounded per run, and a failure deletes nothing and never throws', async () => {
    const db = roundDb({ rows: ['a', 'b', 'c'].map((id) => row(id, { status: 'sent', race_date: '2026-05-01' })) })
    expect(await purgeOpenNotices(db, { now: NOW, max: 2 })).toBe(2)
    expect(db.state.rows).toHaveLength(1)
    const bad = fakeDb(() => ({ data: null, error: { message: 'boom' } }))
    expect(await purgeOpenNotices(bad, { now: NOW })).toBe(0)
  })
  it('runs inside the round', async () => {
    const db = roundDb({ rows: [row('gone', { status: 'sent', race_date: '2026-05-01' }), row('a')], events: [EVENT] })
    expect(await runOpenNotices(db, { now: NOW })).toMatchObject({ purged: 1, sent: 1 })
  })
})

describe('countOpenNotices', () => {
  it('counts the rows still to be told at the event\'s own studio; null when unreadable', async () => {
    const db = fakeDb(() => ({ count: 4, error: null }))
    expect(await countOpenNotices(db, { id: 'e1', location_id: 'L1' })).toBe(4)
    const q = db.queries[0]
    expect(eqOf(q, 'race_event_id')).toBe('e1')
    expect(eqOf(q, 'location_id')).toBe('L1')
    const bad = fakeDb(() => ({ count: null, error: { message: 'no table' } }))
    expect(await countOpenNotices(bad, { id: 'e1', location_id: 'L1' })).toBeNull()
  })
})
