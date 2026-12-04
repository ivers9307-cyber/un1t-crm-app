// The short address /tv/[code] shows what /tv/cast/<token> shows for the TV
// that owns the code. The page never looks the code up itself and never sees
// the token: it hands the CODE to the shared cast page, which resolves the feed
// IN-PROCESS (resolveTvFeed, with the VISITOR's IP, so the feed's per-IP
// budgets see the visitor and not the server). A 404 is the invalid block; any
// other failure mounts the display idle, which keeps polling.

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ db: { tag: 'service-role' } }))

vi.mock('react', async (orig) => ({ ...(await orig()), cache: (fn) => fn }))
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1', host: 'crm.test' }),
}))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db }))
vi.mock('@/lib/tv-feed', () => ({ resolveTvFeed: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('../cast/[token]/TVDisplay', () => ({ default: () => null }))

import TVCodePage, { generateMetadata } from './page.js'
import { resolveTvFeed } from '@/lib/tv-feed'
import { logError } from '@/lib/log'

async function render(code, searchParams = {}) {
  return TVCodePage({ params: Promise.resolve({ code }), searchParams: Promise.resolve(searchParams) })
}

const feed = (status, body = { display: { company_name: 'Gym North' }, content: null }) =>
  resolveTvFeed.mockResolvedValue(status === 429 ? { status, rateLimit: { allowed: false } } : { status, body })

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('the cast page must not self-fetch') }))
  feed(200)
})

describe('/tv/[code] page', () => {
  it('a valid code renders the cast display with the code, resolving the feed in-process by code', async () => {
    const el = await render('ABC234')
    expect(el.props.token).toBe('ABC234')
    expect(el.props.kiosk).toBe(false)
    expect(el.props.initial.display.company_name).toBe('Gym North')
    expect(resolveTvFeed).toHaveBeenCalledTimes(1)
    expect(resolveTvFeed.mock.calls[0][0]).toBe(h.db)
    expect(resolveTvFeed.mock.calls[0][1]).toBe('ABC234')
    expect(fetch).not.toHaveBeenCalled()
  })

  it("passes the visitor's IP (the first x-forwarded-for entry), not a server address", async () => {
    await render('ABC234')
    expect(resolveTvFeed.mock.calls[0][2]).toMatchObject({ ip: '203.0.113.9' })
  })

  it('a lower-case code with spaces is normalised', async () => {
    const el = await render(' abc234 ')
    expect(el.props.token).toBe('ABC234')
    expect(resolveTvFeed.mock.calls[0][1]).toBe('ABC234')
  })

  it('a malformed code is invalid without resolving anything', async () => {
    const el = await render('ABC0O1')
    expect(el.props.children).toBe('Invalid display URL.')
    expect(resolveTvFeed).not.toHaveBeenCalled()
  })

  it('a feed 404 (unknown or inactive code) shows Invalid display URL.', async () => {
    feed(404, { error: 'invalid_token' })
    const el = await render('ZZZ999')
    expect(el.props.children).toBe('Invalid display URL.')
  })

  it.each([500, 429])('a feed %i mounts the display idle (it keeps polling), not a dead page', async (status) => {
    feed(status, { error: 'x' })
    const el = await render('ABC234')
    expect(el.props.token).toBe('ABC234')
    expect(el.props.initial).toBeNull()
  })

  it('a resolver that throws mounts the display idle, and logs without the code', async () => {
    resolveTvFeed.mockRejectedValue(new Error('db down'))
    const el = await render('ABC234')
    expect(el.props.token).toBe('ABC234')
    expect(el.props.initial).toBeNull()
    expect(logError).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(logError.mock.calls[0])).not.toMatch(/ABC234|203\.0\.113\.9/)
  })

  it('passes ?kiosk=1 through', async () => {
    const el = await render('ABC234', { kiosk: '1' })
    expect(el.props.kiosk).toBe(true)
  })

  it('metadata names the brand for a valid code, and fetches nothing for a malformed one', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ code: 'abc234' }) })
    expect(meta.title).toBe('Gym North')
    resolveTvFeed.mockClear()
    const bad = await generateMetadata({ params: Promise.resolve({ code: 'nope' }) })
    expect(bad.title).toBeUndefined()
    expect(resolveTvFeed).not.toHaveBeenCalled()
  })
})
