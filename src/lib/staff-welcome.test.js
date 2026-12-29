// ONBOARD.3 — the welcome email and its record. Invented names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('./postmark.js', () => ({ sendEmail: vi.fn(async () => ({ messageId: 'm-1' })) }))
vi.mock('./app-url.js', () => ({ getAppUrl: () => 'https://crm.example.test' }))
vi.mock('./log.js', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { recordStaffWelcomeEvent, sendStaffWelcome, welcomeEmail } from './staff-welcome.js'
import { sendEmail } from './postmark.js'
import { logError } from './log.js'

const NOW = Date.parse('2027-03-01T09:00:00Z')
const person = { id: 'p1', full_name: 'Robin <b>Vale</b>', email: 'robin@example.test', role: 'staff', employment_type: 'fte' }
const link = { location_id: 'a', role: 'staff', position: 'coach' }
let db
const row = () => db.tables.staff_setups[0]
const send = (over = {}) => sendStaffWelcome({ db, person, link, start: '2027-03-08', replyTo: 'boss@example.test', nowMs: NOW, ...over })
beforeEach(() => {
  vi.clearAllMocks()
  db = createFakeDb({ tables: { locations: [{ id: 'a', name: 'North', timezone: 'Europe/Dublin' }], staff_setups: [] } })
})

describe('welcomeEmail', () => {
  const base = { fullName: 'Robin Vale', studioName: 'North', position: 'owner', startsOn: null, contract: false, url: 'https://x.test/login?welcome=1' }
  it('says only what is true: no first day, no contract line', () => {
    const { subject, htmlBody } = welcomeEmail(base)
    expect(subject).toBe('Welcome to North')
    expect(htmlBody).toContain('You are joining North as an owner.')
    expect(htmlBody).not.toMatch(/first day|contract/i)
  })
})

describe('sendStaffWelcome', () => {
  it('records before it sends, then the message id; the link carries no address and no secret', async () => {
    sendEmail.mockImplementationOnce(async () => { expect(row()).toMatchObject({ profile_id: 'p1', welcome_status: 'sending' }); return { messageId: 'm-1' } })
    expect(await send()).toEqual({ sent: true })
    expect(row()).toMatchObject({ welcome_status: 'sent', welcome_message_id: 'm-1', location_id: 'a' })
    const mail = sendEmail.mock.calls[0][0]
    expect(mail).toMatchObject({ to: 'robin@example.test', replyTo: 'boss@example.test', tag: 'staff-welcome', stream: 'outbound', metadata: { profile_id: 'p1' } })
    expect(mail.htmlBody).toContain('href="https://crm.example.test/login?welcome=1"')
    expect(mail.htmlBody).toMatch(/as a coach\. Your first day is Monday,? 8 March/)
    expect(mail.htmlBody).toContain('sign your contract')
    expect(mail.htmlBody).not.toContain('<b>')
    expect(mail.htmlBody).toContain('https://apps.apple.com/app/')
  })
  it('a start day that has passed is left out', async () => {
    await send({ start: '2027-02-01' })
    expect(sendEmail.mock.calls[0][0].htmlBody).not.toContain('first day')
  })
  it('somebody who already works here is asked, by a day, and told nothing changes', async () => {
    await send({ askedAt: '2027-03-01T09:00:00Z' })
    const { subject, htmlBody } = sendEmail.mock.calls[0][0]
    expect(subject).toBe('A few things to finish for North')
    expect(htmlBody).toMatch(/by Monday,? 15 March:/)
    expect(htmlBody).toContain('href="https://crm.example.test/setup"')
    expect(htmlBody).not.toMatch(/welcome|contract|<b>/i)
    await send({ askedAt: '2027-01-01T09:00:00Z' })
    expect(sendEmail.mock.calls[1][0].htmlBody).toContain('do a few things:')
  })
  it('a refused send is recorded and never throws', async () => {
    sendEmail.mockRejectedValueOnce(Object.assign(new Error('inactive recipient: robin@example.test'), { errorCode: 406 }))
    expect(await send()).toEqual({ sent: false })
    expect(JSON.stringify(logError.mock.calls)).toContain('406')
    expect(JSON.stringify(logError.mock.calls)).not.toContain('@')
    expect(row().welcome_status).toBe('not_sent')
  })
})

describe('recordStaffWelcomeEvent', () => {
  const event = (over = {}) => ({ RecordType: 'Bounce', Type: 'HardBounce', MessageID: 'm-1', Metadata: { profile_id: 'p1' }, ...over })
  beforeEach(async () => { await send() })
  it.each([
    ['a bounce', event(), 'bounced'],
    ['a delivery', event({ RecordType: 'Delivery' }), 'delivered'],
    ['a delay Postmark is still working on', event({ Type: 'Transient' }), 'sent'],
    ['a late bounce of an earlier email', event({ MessageID: 'm-0' }), 'sent'],
    ['an open', event({ RecordType: 'Open' }), 'sent'],
  ])('%s', async (_n, body, status) => {
    expect(await recordStaffWelcomeEvent(db, body)).toEqual({ ok: true })
    expect(row().welcome_status).toBe(status)
  })
  it('a bounce stands when a delivery arrives after it', async () => {
    await recordStaffWelcomeEvent(db, event())
    await recordStaffWelcomeEvent(db, event({ RecordType: 'Delivery' }))
    expect(row().welcome_status).toBe('bounced')
  })
  it('an event that beats the message id is tried again, not lost', async () => {
    row().welcome_status = 'sending'
    expect((await recordStaffWelcomeEvent(db, event())).ok).toBe(false)
  })
})
