// UN1TSYNC.10 — the daily connection-health sweep never touches un1t_online:
// the un1t.online sync owns that row's status, and grading it here as well
// flapped it against the sync.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/cron-heartbeat', () => ({ stampHeartbeat: vi.fn() }))
vi.mock('@/lib/connection-alerts', () => ({ sendConnectionAlerts: vi.fn() }))

import { GET } from './route.js'
import { createServerClient } from '@/lib/supabase'
import { stampHeartbeat } from '@/lib/cron-heartbeat'
import { sendConnectionAlerts } from '@/lib/connection-alerts'

const PAST = new Date(Date.now() - 86400000).toISOString()

function fakeDb(rows, { readError = null, updateError = null } = {}) {
  const filters = []
  const updates = []
  const builder = {
    select() { return builder },
    eq(col, val) { filters.push(['eq', col, val]); return builder },
    neq(col, val) { filters.push(['neq', col, val]); return builder },
    then(resolve) {
      const out = rows.filter((r) => filters.every(([k, c, v]) => (k === 'eq' ? r[c] === v : r[c] !== v)))
      return resolve(readError ? { data: null, error: readError } : { data: out, error: null })
    },
  }
  const db = {
    from() {
      return {
        select: () => builder.select(),
        update(patch) {
          return { eq: (col, id) => { updates.push({ id, patch }); return Promise.resolve({ error: updateError }) } }
        },
      }
    },
  }
  return { db, filters, updates }
}

const req = (secret = 's3cret') => new Request('http://x/api/cron/connection-health', { headers: { authorization: `Bearer ${secret}` } })
const expiredInstagram = { id: 'b', platform: 'instagram', is_active: true, status: 'connected', last_error: null, token_expires_at: PAST }

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 's3cret'
  sendConnectionAlerts.mockResolvedValue({ alerted: 0, failed: 0 })
})

describe('GET /api/cron/connection-health', () => {
  it('skips un1t_online rows entirely (the sync owns their status)', async () => {
    const { db, filters, updates } = fakeDb([
      { id: 'a', platform: 'un1t_online', is_active: true, status: 'connected', last_error: null, token_expires_at: PAST },
      { id: 'b', platform: 'instagram', is_active: true, status: 'connected', last_error: null, token_expires_at: PAST },
    ])
    createServerClient.mockReturnValue(db)
    const res = await GET(new Request('http://x/api/cron/connection-health', { headers: { authorization: 'Bearer s3cret' } }))
    expect(res.status).toBe(200)
    expect(filters).toContainEqual(['neq', 'platform', 'un1t_online'])
    expect(updates.map((u) => u.id)).toEqual(['b'])
    expect(stampHeartbeat).toHaveBeenCalledWith('connection-health', { checked: 1, updated: 1, alerted: 0 })
  })

  it('refuses without the secret, reading nothing and stamping nothing', async () => {
    expect((await GET(req('nope'))).status).toBe(401)
    expect(createServerClient).not.toHaveBeenCalled()
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('a failed read answers 500 with a fixed line, no database text, and no stamp', async () => {
    createServerClient.mockReturnValue(fakeDb([], { readError: { message: 'raw db text' } }).db)
    const res = await GET(req())
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toEqual({ success: false, error: 'Could not read connections' })
    expect(JSON.stringify(body)).not.toContain('raw db text')
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })

  it('a persist failure answers 200 with the counts but does not stamp', async () => {
    createServerClient.mockReturnValue(fakeDb([expiredInstagram], { updateError: { message: 'raw db text' } }).db)
    const res = await GET(req())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ success: false, checked: 1, updated: 0, failed: 1, alerted: 0, alert_failed: 0 })
    expect(JSON.stringify(body)).not.toContain('raw db text')
    expect(stampHeartbeat).not.toHaveBeenCalled()
  })
})

// CONNALERT.1 — the job hands every row, as graded, to the alert pass.
describe('the connection-down alert', () => {
  const brokenInstagram = { id: 'c', platform: 'instagram', location_id: 'loc-1', is_active: true, status: 'error', last_error: 'Instagram rejected the access token', token_expires_at: null }

  it('reads the platform and the studio with each row', async () => {
    const selects = []
    const { db } = fakeDb([brokenInstagram])
    const from = db.from
    db.from = (table) => {
      const t = from(table)
      return { ...t, select: (cols) => { selects.push(cols); return t.select(cols) } }
    }
    createServerClient.mockReturnValue(db)
    await GET(req())
    expect(selects[0].split(',').map((c) => c.trim())).toEqual(expect.arrayContaining(['id', 'platform', 'location_id', 'status']))
    // Never the credential.
    expect(selects[0]).not.toMatch(/access_token|app_secret/)
  })

  it('a row already in error goes to the alert pass as it is', async () => {
    createServerClient.mockReturnValue(fakeDb([brokenInstagram]).db)
    await GET(req())
    expect(sendConnectionAlerts).toHaveBeenCalledTimes(1)
    const [, rows, opts] = sendConnectionAlerts.mock.calls[0]
    expect(rows).toEqual([brokenInstagram])
    expect(typeof opts.nowMs).toBe('number')
  })

  it('a row this run moved to error goes with its new status', async () => {
    createServerClient.mockReturnValue(fakeDb([{ ...expiredInstagram, location_id: 'loc-1' }]).db)
    await GET(req())
    const [, rows] = sendConnectionAlerts.mock.calls[0]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'b', platform: 'instagram', location_id: 'loc-1', status: 'error' })
  })

  it('a row whose new status could not be saved goes with the status it still has', async () => {
    createServerClient.mockReturnValue(fakeDb([{ ...expiredInstagram, location_id: 'loc-1' }], { updateError: { message: 'x' } }).db)
    await GET(req())
    expect(sendConnectionAlerts.mock.calls[0][1][0]).toMatchObject({ id: 'b', status: 'connected' })
  })

  it('the counts are in the answer and on the heartbeat', async () => {
    sendConnectionAlerts.mockResolvedValue({ alerted: 1, failed: 0 })
    createServerClient.mockReturnValue(fakeDb([brokenInstagram]).db)
    const res = await GET(req())
    expect(await res.json()).toMatchObject({ checked: 1, updated: 0, failed: 0, alerted: 1, alert_failed: 0 })
    expect(stampHeartbeat).toHaveBeenCalledWith('connection-health', { checked: 1, updated: 0, alerted: 1 })
  })

  it('an alert that failed is counted and logged by the pass, and the grading still stamps: tomorrow\'s run tries again', async () => {
    sendConnectionAlerts.mockResolvedValue({ alerted: 0, failed: 1 })
    createServerClient.mockReturnValue(fakeDb([brokenInstagram]).db)
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ alerted: 0, alert_failed: 1 })
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })

  it('an alert pass that throws never fails the grading', async () => {
    sendConnectionAlerts.mockRejectedValue(new Error('boom'))
    createServerClient.mockReturnValue(fakeDb([brokenInstagram]).db)
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ checked: 1, alerted: 0, alert_failed: 1 })
    expect(stampHeartbeat).toHaveBeenCalledTimes(1)
  })

  it('a failed read alerts nobody', async () => {
    createServerClient.mockReturnValue(fakeDb([], { readError: { message: 'x' } }).db)
    await GET(req())
    expect(sendConnectionAlerts).not.toHaveBeenCalled()
  })
})
