// @vitest-environment jsdom
//
// The figures List health shows, and that one it could not read is said to be
// missing: never 0, never "nothing recorded". Made-up people.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, within } from '@testing-library/react'

const broken = vi.hoisted(() => ({ set: new Set() }))
const ROW = { id: 'e1', bounced_campaign_count: 4, bounce_events: 9, bounce_types: ['soft'], successful_deliveries: 2, last_bounce_at: '2031-08-01T10:00:00Z', created_at: '2031-08-02T10:00:00Z', contact: { id: 'c1', name: 'Ada Test', email: 'ada@example.test' } }
const answer = (key, ok) => (broken.set.has(key) ? { data: null, count: null, error: { message: 'down' } } : { error: null, ...ok })

vi.mock('@/lib/auth', () => ({ getCurrentUser: async () => ({ id: 'u1', activeLocation: { id: 'loc-1', timezone: 'Europe/Dublin', membership_source: 'glofox' } }) }))
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }))
vi.mock('next/navigation', () => ({ redirect: (u) => { throw new Error(u) }, useRouter: () => ({ refresh() {} }) }))
vi.mock('@/lib/postmark', () => ({ buildAudienceQueryAsync: async () => ({ query: Promise.resolve(answer('mailable', { count: 1500 })) }) }))
vi.mock('@/lib/cleanup-tiers', () => ({ countCleanupTiers: async () => ({ ok: !broken.set.has('tiers'), tiers: { keep: 901, less: 302, reengage: 203, seasonal: 104 } }) }))
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: (table) => {
      const seen = []
      const q = {}
      for (const m of ['select', 'eq', 'is', 'in', 'not', 'order', 'range']) q[m] = (...a) => { seen.push([m, ...a].join(' ')); return q }
      q.then = (done) => {
        const s = seen.join(';')
        if (table === 'contact_location_audience') {
          return done(s.includes('email_status') ? answer('bounced', { count: 55 }) : s.includes('email_suppressed_at') ? answer('held', { count: 44 }) : s.includes('loc_email_marketing') ? answer('optout', { count: 333 }) : answer('onlist', { count: 2222 }))
        }
        const kind = s.includes('decision suppress') ? 'suppress' : 'review'
        if (s.includes('select id [object')) return done(answer('counts', { count: kind === 'suppress' ? 7 : 8 }))
        return done(answer('rows', { data: kind === 'suppress' ? [ROW] : [{ ...ROW, id: 'e2', contact: { id: 'c2', name: 'Bo Test', email: 'bo@example.test' } }] }))
      }
      return q
    },
    rpc: async (name) => (name === 'email_bounce_type_summary' ? answer('types', { data: [{ bounce_type: 'soft', events: 1234, contacts: 56 }] })
      : name === 'list_health_monthly_stats' ? answer('months', { data: [{ month: '2031-08-01', campaigns: 3, sends: 1000, bounces: 12, hard_bounces: 5, opens: 400, complaints: 1, opt_ins_counted: 21, unsubscribes_counted: 13 }] })
        : answer('other', { data: [{ month: '2031-08-01', source_type: 'sequence', sends: 71, bounces: 2, hard_bounces: 1, opens: 9, complaints: 0 }] })),
  }),
}))

import ListHealthPage from './page.js'

beforeEach(() => { broken.set = new Set(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })
const open = async (...down) => { broken.set = new Set(down); const { container } = render(await ListHealthPage()); return container.textContent }

describe('List health', () => {
  it('shows every figure as it was read', async () => {
    const text = await open()
    for (const f of ['2,222', '1,500', '333', '55', '44', '901', '302', '203', '104', '1,234', '56', '1,000', '1.20%', '40.0%', '+8', '21', '13', '71']) expect(text).toContain(f)
    expect(screen.getByText('Ada Test')).toBeTruthy()
    expect(screen.getByText('Bo Test')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByText('01 Aug 2031').length).toBe(2)
  })

  it.each([
    [['onlist', 'mailable', 'optout', 'bounced', 'held'], 5, /counts below could not be loaded/],
    [['counts'], 2, null],
  ])('%s unread: "Not known", never 0', async (down, times, words) => {
    await open(...down)
    expect(screen.getAllByText('Not known')).toHaveLength(times)
    if (words) expect(screen.getByRole('alert').textContent).toMatch(words)
  })

  it.each([
    ['tiers', /counts could not be loaded/, null],
    ['types', /bounces could not be loaded/, 'No bounces recorded'],
    ['months', /monthly figures could not be loaded/, 'No sends or consent changes'],
    ['other', /figures could not be loaded/, 'No sequence, confirmation or reply'],
    ['rows', /list could not be loaded/, 'No contacts are'],
  ])('%s unread: says so, never an empty list', async (down, words, empty) => {
    const text = await open(down)
    for (const a of screen.getAllByRole('alert')) expect(within(a).getByText(words)).toBeTruthy()
    if (empty) expect(text).not.toContain(empty)
  })
})
