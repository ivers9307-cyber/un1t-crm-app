// PHONEMKT.1 — the phone's two email result routes through the real withAuth
// wrapper over the fake database: the list (GET …/campaigns/results) and one
// email (GET …/campaigns/[id]/results). Fictional ids only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_B, LOC_OTHER } from '../../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const list = await import('./route.js')
const one = await import('../[id]/results/route.js')

const id = (n) => `c0000000-0000-4000-8000-00000000000${n}`
const row = (n, over = {}) => ({
  id: id(n), location_id: LOC_B, name: `Email ${n}`, subject: `Subject ${n}`, status: 'sent',
  created_at: `2026-03-0${n}T09:00:00Z`, sent_at: `2026-03-0${n}T10:00:00Z`, parent_campaign_id: null,
  total_recipients: 100, total_sent: 100, total_delivered: 0, total_opened: 0, total_clicked: 0, total_bounced: 0, total_complained: 0, total_unsubscribed: 0,
  ...over,
})
const COUNTS = { campaign_id: id(3), recipients: 200, sent: 200, delivered: 190, opened: 80, clicked: 20, bounced: 10, complained: 1, unsubscribed: 2, failed: 0 }
const keyAt = (a, b) => person({ [LOC_A]: { role: 'owner', permissions: { email: a } }, [LOC_B]: { role: 'owner', permissions: { email: b } } }, LOC_A)
const getList = (qs) => list.GET(new Request(`http://localhost/api/communications/campaigns/results?${qs}`))
const getOne = (cid) => one.GET(new Request('http://localhost/x'), { params: Promise.resolve({ id: cid }) })
let db
let counted

beforeEach(() => {
  vi.clearAllMocks()
  counted = []
  db = createFakeDb({
    tables: {
      campaigns: [
        row(1), row(2, { status: 'cancelled' }), row(3), row(4, { status: 'draft' }), row(5, { status: 'scheduled' }),
        row(6, { location_id: LOC_OTHER }), row(7, { location_id: LOC_A }),
      ],
    },
    rpc: { campaign_recipient_stats: (args) => { counted.push(args.p_campaign_ids); return [COUNTS].filter((r) => args.p_campaign_ids.includes(r.campaign_id)) } },
  })
  createServerClient.mockReturnValue(db)
})

describe('GET /api/communications/campaigns/results', () => {
  it('refuses: signed out 401, no studio 400, another studio 404, no email permission there 403', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await getList(`location_id=${LOC_B}`)).status).toBe(401)
    getCurrentUser.mockResolvedValue(keyAt(true, false))
    expect((await getList('')).status).toBe(400)
    expect((await getList(`location_id=${LOC_OTHER}`)).status).toBe(404)
    expect((await getList(`location_id=${LOC_B}`)).status).toBe(403)
    expect(counted).toEqual([])
  })

  it('lists that studio\'s sent emails, newest first, never a draft or a scheduled one', async () => {
    getCurrentUser.mockResolvedValue(keyAt(false, true))
    const { data } = await (await getList(`location_id=${LOC_B}`)).json()
    expect(data.emails.map((e) => e.name)).toEqual(['Email 3', 'Email 2', 'Email 1'])
    expect(data.more).toBe(false)
    expect(counted).toEqual([[id(3), id(2), id(1)]])
    expect(data.emails[0]).toMatchObject({ sent: 200, delivered: 190, opened: 80, clicked: 20, bounced: 10, complained: 1, unsubscribed: 2, open_rate: 0.4, click_rate: 0.1, bounce_rate: 0.05, from_counters: false })
  })

  it('says when there are more than it was asked for', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const { data } = await (await getList(`location_id=${LOC_B}&limit=2`)).json()
    expect(data.emails).toHaveLength(2)
    expect(data.more).toBe(true)
  })

  it('a failed read is a 500, never an empty list', async () => {
    db.errors.campaigns = { select: { message: 'secret detail' } }
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    const res = await getList(`location_id=${LOC_B}`)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Could not load the emails')
  })
})

describe('GET /api/communications/campaigns/[id]/results', () => {
  it('404 for another studio\'s email, 403 without email at its studio', async () => {
    getCurrentUser.mockResolvedValue(keyAt(true, false))
    expect((await getOne(id(6))).status).toBe(404)
    expect((await getOne(id(3))).status).toBe(403)
    expect(counted).toEqual([])
  })

  it('answers one email\'s totals', async () => {
    getCurrentUser.mockResolvedValue(keyAt(false, true))
    const res = await getOne(id(3))
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ id: id(3), subject: 'Subject 3', opened: 80, is_resend: false })
  })

  it('delivered that was not recorded is null, never zero', async () => {
    db = createFakeDb({ tables: { campaigns: [row(3)] }, rpc: { campaign_recipient_stats: () => [{ ...COUNTS, delivered: 5 }] } })
    createServerClient.mockReturnValue(db)
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    expect((await (await getOne(id(3))).json()).data.delivered).toBeNull()
  })

  it('says so when only the older stored totals could be read', async () => {
    db.errors.rpc = { campaign_recipient_stats: { message: 'boom' } }
    getCurrentUser.mockResolvedValue(keyAt(true, true))
    expect((await (await getOne(id(3))).json()).data).toMatchObject({ from_counters: true, sent: 100 })
  })
})
