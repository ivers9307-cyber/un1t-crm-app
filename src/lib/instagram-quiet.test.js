import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { decideInstagramQuiet, isQuietMessage, lastInstagramDelivery, buildQuietAlert, INSTAGRAM_QUIET_DAYS } from './instagram-quiet.js'
import { decideConnectionHealth } from './connection-health.js'

const LOC = 'a0000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-11-07T04:40:00Z')
const conn = (over = {}) => ({ status: 'connected', last_error: null, created_at: '2026-07-02T10:00:00Z', ...over })
const LAST = '2026-11-02T14:30:22Z'

describe('decideInstagramQuiet', () => {
  it('flags and alerts on the fifth day of silence', () => {
    const d = decideInstagramQuiet(conn(), LAST, NOW)
    expect(d).toMatchObject({ alert: true, since: '2026-11-02', days: INSTAGRAM_QUIET_DAYS })
    expect(d.patch.status).toBe('action_needed')
    expect(isQuietMessage(d.patch.last_error)).toBe(true)
  })

  it('stays silent through the longest gap seen in normal use (under three days)', () => {
    expect(decideInstagramQuiet(conn(), '2026-11-04T07:00:00Z', NOW)).toMatchObject({ patch: null, alert: false })
  })

  it('alerts once on day 5 and then weekly, whatever second the job starts', () => {
    const alerts = []
    for (let i = 1; i <= 20; i++) {
      const at = new Date(Date.parse('2026-11-02T04:40:00Z') + i * 86400000 + (i % 2 ? 9000 : -9000))
      if (decideInstagramQuiet(conn(), LAST, at).alert) alerts.push(i)
    }
    expect(alerts).toEqual([5, 12, 19])
  })

  it('keeps a rejected-token message on the row but still alerts', () => {
    const d = decideInstagramQuiet(conn({ status: 'error', last_error: 'Instagram rejected the access token' }), LAST, NOW)
    expect(d).toMatchObject({ patch: null, alert: true })
  })

  it('does not rewrite the row it already flagged', () => {
    const first = decideInstagramQuiet(conn(), LAST, NOW).patch
    const next = decideInstagramQuiet(conn(first), LAST, new Date('2026-11-08T04:40:00Z'))
    expect(next).toMatchObject({ patch: null, alert: false })
  })

  it('clears its own message when a message arrives, and nobody else\'s', () => {
    const flagged = conn(decideInstagramQuiet(conn(), LAST, NOW).patch)
    expect(decideInstagramQuiet(flagged, '2026-11-07T01:00:00Z', NOW).patch).toEqual({ status: 'connected', last_error: null })
    expect(decideInstagramQuiet(conn({ status: 'action_needed', last_error: 'Access token expires 2026-11-10' }), '2026-11-07T01:00:00Z', NOW).patch).toBeNull()
    // An expired token keeps its error; the expiry sweep writes its message next.
    expect(decideInstagramQuiet({ ...flagged, status: 'error' }, '2026-11-07T01:00:00Z', NOW).patch).toEqual({ last_error: null })
  })

  it('counts from the connection date when that is later, or when nothing ever arrived', () => {
    expect(decideInstagramQuiet(conn({ created_at: '2026-11-06T10:00:00Z' }), LAST, NOW)).toMatchObject({ patch: null, alert: false })
    expect(decideInstagramQuiet(conn({ created_at: '2026-11-02T10:00:00Z' }), null, NOW).alert).toBe(true)
  })

  it('ignores a connection that was never connected, and one with no dates', () => {
    expect(decideInstagramQuiet(conn({ status: 'not_connected' }), LAST, NOW).alert).toBe(false)
    expect(decideInstagramQuiet(conn({ created_at: null }), null, NOW).alert).toBe(false)
  })

  it('is left alone by the token expiry sweep while the token is healthy', () => {
    const flagged = conn(decideInstagramQuiet(conn(), LAST, NOW).patch)
    expect(decideConnectionHealth({ ...flagged, token_expires_at: '2027-01-01T00:00:00Z' }, NOW)).toBeNull()
  })
})

describe('lastInstagramDelivery', () => {
  const msg = (id, created_at, over) => ({ id, location_id: LOC, created_at, direction: 'inbound', source: null, ...over })

  it('counts inbound messages and app echoes, not replies sent from the CRM or another studio', async () => {
    const db = createFakeDb({ tables: { instagram_messages: [
      msg('1', '2026-11-01T10:00:00Z'),
      msg('2', '2026-11-02T10:00:00Z', { direction: 'outbound', source: 'instagram_app' }),
      msg('3', '2026-11-05T10:00:00Z', { direction: 'outbound', source: 'operator' }),
      msg('4', '2026-11-06T10:00:00Z', { location_id: 'b0000000-0000-4000-8000-000000000002' }),
    ] } })
    expect(await lastInstagramDelivery(db, LOC)).toEqual({ at: '2026-11-02T10:00:00Z', error: null })
  })

  it('a failed read is an error, never "nothing arrived"', async () => {
    const db = createFakeDb({ tables: { instagram_messages: [] }, errors: { instagram_messages: { select: { message: 'boom' } } } })
    expect((await lastInstagramDelivery(db, LOC)).error).toBeTruthy()
  })
})

describe('buildQuietAlert', () => {
  it('names the studio, escaped, and carries no customer detail', () => {
    const a = buildQuietAlert({ location: { id: LOC, organization_id: 'org', name: 'A <b>gym</b>' }, since: '2026-11-02', days: 5 })
    expect(a).toMatchObject({ organizationId: 'org', locationId: LOC })
    expect(a.htmlBody).toContain('A &lt;b&gt;gym&lt;/b&gt;')
  })
})
