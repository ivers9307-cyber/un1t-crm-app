// A host's contact list is the host's view of a person: the name typed into
// the host's own form, and mailbox trouble only when the host's own sends met
// it. It never repeats what the organisation holds on the shared contact row,
// so a signup with somebody's address reads the same whether or not the
// organisation already knew that address.
//
// Runs the public signup route, then the host's list and export routes, over
// the schema-checked fake database. host_contacts alone is a small table in
// this file: its submitted_name column (migration 903) is not in the schema
// snapshot until that migration is applied and the snapshot refreshed.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

const HOST_ID = 'b0000000-0000-0000-0000-0000000000b1'
const OTHER_HOST_ID = 'b0000000-0000-0000-0000-0000000000b2'
const ORG_ID = 'd0000000-0000-0000-0000-0000000000d1'
const STUDIO_ID = 'e0000000-0000-0000-0000-0000000000e1'
const KNOWN_ID = 'c0000000-0000-0000-0000-0000000000c1'
const KNOWN_EMAIL = 'known@example.test'
const FRESH_EMAIL = 'fresh@example.test'

const state = vi.hoisted(() => ({ db: null, members: [] }))

vi.mock('@/lib/supabase', () => ({ createServerClient: () => state.db }))
vi.mock('@/lib/rate-limit', () => ({
  getClientIp: () => '203.0.113.9',
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  rateLimitResponse: vi.fn(),
}))
vi.mock('@/lib/turnstile', () => ({ refuseUnlessHuman: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/host-events', () => ({
  resolveMasterLocationId: vi.fn().mockResolvedValue('e0000000-0000-0000-0000-0000000000e1'),
  ensureAnchorLocation: vi.fn(),
}))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn().mockResolvedValue({ ok: true }) }))
vi.mock('@/lib/contact-tags', () => ({ writeContactTag: vi.fn() }))
vi.mock('@/lib/contact-studios.js', () => ({ upsertContactStudio: vi.fn().mockResolvedValue({ ok: true }) }))
// The host's own consent is what the signup form grants: mark the list row.
vi.mock('@/lib/host-consent', () => {
  const grant = vi.fn(async (_db, { hostId, contactId }) => {
    const row = state.members.find((m) => m.host_id === hostId && m.contact_id === contactId)
    if (row) row.marketing_consent = true
    return { ok: true, changed: true }
  })
  return { grantHostConsent: grant, resubscribeHost: grant, grantHostConsentBulk: vi.fn().mockResolvedValue({ ok: true }) }
})
vi.mock('@/lib/postmark-suppressions', () => ({ unsuppressAtPostmark: vi.fn().mockResolvedValue({ ok: 1, failed: [], skipped: [] }) }))
vi.mock('@/lib/postmark-server-for-location', () => ({ hostServerToken: vi.fn(async () => null) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/host-auth', () => ({
  getCurrentHost: vi.fn(async () => ({ host: { id: 'b0000000-0000-0000-0000-0000000000b1' }, email: 'organiser@example.test' })),
}))

import { POST as subscribe } from '../../public/host-list/[slug]/subscribe/route.js'
import { GET as listContacts } from './route.js'
import { GET as exportContacts } from './export/route.js'

// host_contacts as the routes use it: an insert-once upsert, and the list
// read (own columns as named in the select, plus the contact embed).
function hostContactsTable(db) {
  const own = (cols) => String(cols).split('contact:')[0].split(',').map((c) => c.trim()).filter(Boolean)
  const embed = (cols) => (/contacts!contact_id\s*\(([^)]*)\)/.exec(String(cols))?.[1] || '').split(',').map((c) => c.trim()).filter(Boolean)
  return () => {
    const q = { filters: [], range: [0, 999] }
    const run = () => {
      if (q.op === 'upsert') {
        for (const input of [].concat(q.input)) {
          const existing = state.members.find((m) => m.host_id === input.host_id && m.contact_id === input.contact_id)
          if (existing) continue
          state.members.push({ id: `m-${state.members.length + 1}`, created_at: new Date().toISOString(), marketing_consent: false, ...input })
        }
        return { data: null, error: null }
      }
      const rows = state.members
        .filter((m) => q.filters.every(([c, v]) => m[c] === v))
        .slice(q.range[0], q.range[1] + 1)
        .map((m) => {
          const out = Object.fromEntries(own(q.cols).map((c) => [c, m[c] ?? null]))
          const contact = db.tables.contacts.find((c) => c.id === m.contact_id)
          out.contact = contact ? Object.fromEntries(embed(q.cols).map((c) => [c, contact[c] ?? null])) : null
          return out
        })
      return { data: rows, error: null }
    }
    const b = {
      upsert(input) { q.op = 'upsert'; q.input = input; return b },
      select(cols) { q.op ||= 'select'; q.cols = cols; return b },
      eq(c, v) { q.filters.push([c, v]); return b },
      order() { return b },
      range(from, to) { q.range = [from, to]; return b },
      then(ok, fail) { return Promise.resolve().then(run).then(ok, fail) },
    }
    return b
  }
}

function makeDb({ campaigns = [], sends = [] } = {}) {
  const db = createFakeDb({
    tables: {
      event_hosts: [
        { id: HOST_ID, name: 'Harbour Runners', slug: 'h', organization_id: ORG_ID, anchor_location_id: STUDIO_ID, postmark_stream_id: null },
      ],
      // The organisation already holds this address, under its own name for
      // the person, and its mail to it has bounced.
      contacts: [
        { id: KNOWN_ID, location_id: STUDIO_ID, name: 'Stored Name', email: KNOWN_EMAIL, email_status: 'bounced', email_suppressed_at: null, tags: [] },
      ],
      host_email_suppressions: [],
      host_campaigns: campaigns,
      host_campaign_sends: sends,
    },
  })
  const hostContacts = hostContactsTable(db)
  const from = db.from.bind(db)
  db.from = (table) => (table === 'host_contacts' ? hostContacts() : from(table))
  return db
}

const signUp = (name, email) => subscribe(
  new Request('http://localhost/api/public/host-list/h/subscribe', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, email }),
  }),
  { params: Promise.resolve({ slug: 'h' }) },
)

const hostList = async () => (await (await listContacts()).json()).data

beforeEach(() => {
  state.members = []
  state.db = makeDb()
})

describe('what a host sees of someone who joined its list', () => {
  it('shows the name typed into the host form, whether or not the organisation knew the address', async () => {
    expect((await signUp('Typed Name', KNOWN_EMAIL)).status).toBe(200)
    expect((await signUp('Typed Name', FRESH_EMAIL)).status).toBe(200)

    const rows = await hostList()
    expect(rows).toHaveLength(2)
    const known = rows.find((r) => r.email === KNOWN_EMAIL)
    const fresh = rows.find((r) => r.email === FRESH_EMAIL)
    expect(known.contact_id).toBe(KNOWN_ID)
    expect(fresh.name).toBe('Typed Name')
    expect(known.name).toBe('Typed Name')
    // The organisation's own record is untouched.
    expect(state.db.tables.contacts.find((c) => c.id === KNOWN_ID).name).toBe('Stored Name')
  })

  it('does not repeat a mailbox block the organisation alone recorded', async () => {
    await signUp('Typed Name', KNOWN_EMAIL)
    await signUp('Typed Name', FRESH_EMAIL)

    const rows = await hostList()
    const view = ({ name, source, marketing_consent, emailable, emailable_reason }) => ({ name, source, marketing_consent, emailable, emailable_reason })
    expect(view(rows.find((r) => r.email === KNOWN_EMAIL))).toEqual(view(rows.find((r) => r.email === FRESH_EMAIL)))
    expect(view(rows.find((r) => r.email === KNOWN_EMAIL))).toEqual({
      name: 'Typed Name', source: 'mailing_list', marketing_consent: true, emailable: true, emailable_reason: null,
    })
  })

  it('the export carries the same view', async () => {
    await signUp('Typed Name', KNOWN_EMAIL)
    const csv = await (await exportContacts()).text()
    expect(csv).toContain(`Typed Name,${KNOWN_EMAIL},Mailing list`)
    expect(csv).not.toContain('Stored Name')
    expect(csv).not.toContain('Mailbox rejected earlier mail')
  })

  it('names a blocked mailbox once one of the host\'s own sends has bounced', async () => {
    state.db = makeDb({
      campaigns: [{ id: 'a0000000-0000-0000-0000-0000000000a1', host_id: HOST_ID, subject: 'News', body_html: '<p>Hi</p>', status: 'sent' }],
      sends: [{ id: 'f0000000-0000-0000-0000-0000000000f1', campaign_id: 'a0000000-0000-0000-0000-0000000000a1', contact_id: KNOWN_ID, email: KNOWN_EMAIL, status: 'sent', bounced_at: '2026-03-01T10:00:00.000Z' }],
    })
    await signUp('Typed Name', KNOWN_EMAIL)
    const [row] = await hostList()
    expect(row).toMatchObject({ name: 'Typed Name', emailable: false, emailable_reason: 'mailbox_blocked' })
  })

  it('another host\'s bounce for the same person is not this host\'s to see', async () => {
    state.db = makeDb({
      campaigns: [{ id: 'a0000000-0000-0000-0000-0000000000a2', host_id: OTHER_HOST_ID, subject: 'News', body_html: '<p>Hi</p>', status: 'sent' }],
      sends: [{ id: 'f0000000-0000-0000-0000-0000000000f2', campaign_id: 'a0000000-0000-0000-0000-0000000000a2', contact_id: KNOWN_ID, email: KNOWN_EMAIL, status: 'sent', bounced_at: '2026-03-01T10:00:00.000Z' }],
    })
    await signUp('Typed Name', KNOWN_EMAIL)
    const [row] = await hostList()
    expect(row).toMatchObject({ emailable: true, emailable_reason: null })
  })

  it('a second signup with the same address changes nothing the host sees', async () => {
    await signUp('First Typed', KNOWN_EMAIL)
    await signUp('Second Typed', KNOWN_EMAIL)
    const rows = await hostList()
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('First Typed')
  })
})
