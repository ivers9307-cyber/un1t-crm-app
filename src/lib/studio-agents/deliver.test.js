// MCPAGENT.2 — sending a brief to its list (spec 2.5).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const recipientsMock = vi.hoisted(() => ({ qualifyingRecipients: vi.fn() }))
const logMock = vi.hoisted(() => ({ logError: vi.fn() }))
// MCPAGENT.4 — deliverBrief does not push. The cron sends the brief_ready push
// after it has stamped the run (run-agent-jobs/route.js); this stand-in is
// here only to prove deliverBrief never reaches it.
const pushMock = vi.hoisted(() => ({ pushBriefReady: vi.fn() }))
vi.mock('./recipients', () => recipientsMock)
vi.mock('./brief-push', () => pushMock)
vi.mock('@/lib/log', () => logMock)
// The real sender and branding reader are never reached: every test injects
// its own through `deps`. Mocked so importing deliver.js loads neither.
vi.mock('@/lib/postmark', () => ({ sendTransactionalEmail: vi.fn(async () => { throw new Error('the real sender must not be called in a test') }) }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'Default Brand', shortName: 'Default Brand', logoUrl: null })) }))

import { deliverBrief, BRIEF_EMAIL_TAG } from './deliver'
import { BRIEF_EMPTY_BODY } from './brief-email'
import { sendTransactionalEmail } from '@/lib/postmark'
import { getLocationBranding } from '@/lib/location-branding'

const STUDIO = '00000000-0000-4000-8000-000000000001'
const RUN = '00000000-0000-4000-8000-0000000000c1'
const JOB = '00000000-0000-4000-8000-0000000000b1'
const db = { marker: 'db' }
const studio = { id: STUDIO, name: 'Test Studio', organization_id: 'org', features: {} }

const doc = (over = {}) => ({
  kind: 'todays_classes',
  title: "Today's classes",
  local_date: '2026-12-02',
  studio_name: 'Test Studio',
  agent_name: 'Front desk agent',
  plain: false,
  empty: false,
  summary: 'Two classes are nearly full.',
  items: [{ id: 'a', title: '07:00 Strength', meta: ['12 of 14 booked'], advice: 'Offer the last two spaces.' }],
  ...over,
})
const emptyDoc = () => doc({ empty: true, summary: null, items: [] })

const people = [
  { id: 'p1', full_name: 'Ann', email: 'ann@example.com' },
  { id: 'p2', full_name: 'Bob', email: 'bob@example.com' },
  { id: 'p3', full_name: 'Cat', email: 'cat@example.com' },
]

function setup({ send = people, skipped = 0, sendImpl } = {}) {
  recipientsMock.qualifyingRecipients.mockResolvedValue({ send, skipped })
  const sent = vi.fn(sendImpl || (async () => ({ messageId: 'm' })))
  const branding = vi.fn(async () => ({ companyName: 'Test Brand', shortName: 'Test Brand', logoUrl: null }))
  return { sent, branding, deps: { send: sent, branding, origin: 'https://crm.example.test' } }
}

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.NEXT_PUBLIC_APP_URL
})

describe('deliverBrief', () => {
  it('emails each qualifying person the brief, once, with the studio and the tag', async () => {
    const { sent, branding, deps } = setup({ skipped: 2 })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB, send_when_empty: false }, studio, deps })

    expect(out).toEqual({ emailed: 3, skipped: 2, failed: 0, attempted: true })
    expect(recipientsMock.qualifyingRecipients).toHaveBeenCalledWith(db, { jobId: JOB, studio })
    expect(branding).toHaveBeenCalledTimes(1)
    expect(branding).toHaveBeenCalledWith(db, STUDIO)
    expect(sent.mock.calls.map(([a]) => a.to)).toEqual(['ann@example.com', 'bob@example.com', 'cat@example.com'])
    for (const [args] of sent.mock.calls) {
      expect(Object.keys(args).sort()).toEqual(['htmlBody', 'locationId', 'subject', 'tag', 'to'])
      expect(args.locationId).toBe(STUDIO)
      expect(args.tag).toBe('agent-brief')
      expect(args.tag).toBe(BRIEF_EMAIL_TAG)
      expect(args.subject).toBe("Today's classes: Test Studio, Wednesday 2 December")
      expect(args.htmlBody).toContain(`href="https://crm.example.test/briefs/${RUN}"`)
      expect(args.htmlBody).toContain('Test Brand')
      expect(args.htmlBody).toContain('07:00 Strength')
    }
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(getLocationBranding).not.toHaveBeenCalled()
  })

  it('an origin with a trailing slash still makes one clean link', async () => {
    const { sent, deps } = setup({ send: [people[0]] })
    await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps: { ...deps, origin: 'https://crm.example.test/' } })
    expect(sent.mock.calls[0][0].htmlBody).toContain(`href="https://crm.example.test/briefs/${RUN}"`)
  })

  it('an empty brief sends nothing when the job stays quiet on empty days', async () => {
    const { sent, branding, deps } = setup()
    const out = await deliverBrief(db, { run: { id: RUN }, doc: emptyDoc(), job: { id: JOB, send_when_empty: false }, studio, deps })
    expect(out).toEqual({ emailed: 0, skipped: 0, failed: 0, attempted: false })
    expect(sent).not.toHaveBeenCalled()
    expect(branding).not.toHaveBeenCalled()
    expect(recipientsMock.qualifyingRecipients).not.toHaveBeenCalled()
  })

  it('an empty brief is emailed when the job says so', async () => {
    const { sent, deps } = setup()
    const out = await deliverBrief(db, { run: { id: RUN }, doc: emptyDoc(), job: { id: JOB, send_when_empty: true }, studio, deps })
    expect(out).toEqual({ emailed: 3, skipped: 0, failed: 0, attempted: true })
    expect(sent).toHaveBeenCalledTimes(3)
    expect(sent.mock.calls[0][0].htmlBody).toContain(BRIEF_EMPTY_BODY)
  })

  it('only a true send_when_empty sends an empty brief', async () => {
    const { sent, deps } = setup()
    await deliverBrief(db, { run: { id: RUN }, doc: emptyDoc(), job: { id: JOB, send_when_empty: 'yes' }, studio, deps })
    expect(sent).not.toHaveBeenCalled()
  })

  it('one failed send is logged and counted, and the others still go', async () => {
    const { sent, deps } = setup({
      sendImpl: async ({ to }) => {
        if (to === 'bob@example.com') throw new Error('Postmark said no')
        return { messageId: 'm' }
      },
    })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps })
    expect(out).toEqual({ emailed: 2, skipped: 0, failed: 1, attempted: true })
    expect(sent).toHaveBeenCalledTimes(3)
    expect(logMock.logError).toHaveBeenCalledTimes(1)
    const [, , meta] = logMock.logError.mock.calls[0]
    expect(meta).toMatchObject({ run_id: RUN, profile_id: 'p2', error: 'Postmark said no' })
    // The address is not written to the log.
    expect(JSON.stringify(logMock.logError.mock.calls[0])).not.toContain('bob@example.com')
  })

  it('nobody left on the list sends nothing and reports the skips', async () => {
    const { sent, branding, deps } = setup({ send: [], skipped: 4 })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps })
    expect(out).toEqual({ emailed: 0, skipped: 4, failed: 0, attempted: true })
    expect(sent).not.toHaveBeenCalled()
    expect(branding).not.toHaveBeenCalled()
  })

  it('a branding read that throws still sends, with the studio name in the header', async () => {
    const { sent, deps } = setup({ send: [people[0]] })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps: { ...deps, branding: async () => { throw new Error('down') } } })
    expect(out.emailed).toBe(1)
    expect(sent.mock.calls[0][0].htmlBody).toContain('Test Studio')
  })

  it('without deps the origin is NEXT_PUBLIC_APP_URL and the defaults are the real sender and branding reader', async () => {
    recipientsMock.qualifyingRecipients.mockResolvedValue({ send: [people[0]], skipped: 0 })
    process.env.NEXT_PUBLIC_APP_URL = 'https://crm.configured.test/'
    sendTransactionalEmail.mockResolvedValueOnce({ messageId: 'm' })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio })
    expect(out).toEqual({ emailed: 1, skipped: 0, failed: 0, attempted: true })
    expect(getLocationBranding).toHaveBeenCalledWith(db, STUDIO)
    expect(sendTransactionalEmail.mock.calls[0][0].htmlBody).toContain(`href="https://crm.configured.test/briefs/${RUN}"`)
    expect(sendTransactionalEmail.mock.calls[0][0].htmlBody).toContain('Default Brand')
  })

  it('with no app address configured the brief still goes, without the button, and says so in the log', async () => {
    const { sent, deps } = setup({ send: [people[0]] })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps: { send: deps.send, branding: deps.branding } })
    expect(out).toEqual({ emailed: 1, skipped: 0, failed: 0, attempted: true })
    expect(sent.mock.calls[0][0].htmlBody).not.toContain('/briefs/')
    expect(sent.mock.calls[0][0].htmlBody).not.toContain('<a ')
    expect(logMock.logError).toHaveBeenCalledTimes(1)
  })

  it('throws when the list cannot be read, so the caller knows nothing was sent', async () => {
    const { sent, deps } = setup()
    recipientsMock.qualifyingRecipients.mockRejectedValue(new Error('list unreadable'))
    await expect(deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps })).rejects.toThrow(/list unreadable/)
    expect(sent).not.toHaveBeenCalled()
    expect(pushMock.pushBriefReady).not.toHaveBeenCalled()
  })
})

// MCPAGENT.4 — the caller pushes only when the delivery step ran.
describe('deliverBrief — `attempted`, and no push of its own', () => {
  it('never pushes and never reports a push count, whatever the emails did', async () => {
    const { deps } = setup({ skipped: 1 })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps })
    expect(out).toEqual({ emailed: 3, skipped: 1, failed: 0, attempted: true })
    expect(out).not.toHaveProperty('pushed')
    expect(pushMock.pushBriefReady).not.toHaveBeenCalled()
  })

  it('a quiet empty day did not attempt anything', async () => {
    const { deps } = setup()
    const out = await deliverBrief(db, { run: { id: RUN }, doc: emptyDoc(), job: { id: JOB, send_when_empty: false }, studio, deps })
    expect(out.attempted).toBe(false)
    expect(pushMock.pushBriefReady).not.toHaveBeenCalled()
  })

  it('an empty brief the job says to send was attempted', async () => {
    const { deps } = setup()
    const out = await deliverBrief(db, { run: { id: RUN }, doc: emptyDoc(), job: { id: JOB, send_when_empty: true }, studio, deps })
    expect(out).toEqual({ emailed: 3, skipped: 0, failed: 0, attempted: true })
  })

  it('every email failing was still an attempt', async () => {
    const { deps } = setup({ sendImpl: async () => { throw new Error('Postmark said no') } })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps })
    expect(out).toEqual({ emailed: 0, skipped: 0, failed: 3, attempted: true })
    expect(pushMock.pushBriefReady).not.toHaveBeenCalled()
  })

  it('nobody with an address was still an attempt: the push list has no email filter', async () => {
    const { sent, deps } = setup({ send: [], skipped: 2 })
    const out = await deliverBrief(db, { run: { id: RUN }, doc: doc(), job: { id: JOB }, studio, deps })
    expect(out).toEqual({ emailed: 0, skipped: 2, failed: 0, attempted: true })
    expect(sent).not.toHaveBeenCalled()
  })
})
