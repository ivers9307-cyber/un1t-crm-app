// MCPAGENT.2 — GET /api/briefs and GET /api/briefs/[id] (spec 2.5).
// The studio is the session's active one; a brief the caller may not see, or
// one at another studio, is a 404 and never a 403.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  STUDIO, OTHER_STUDIO, JOB, pid, rid, briefDoc, runRow, person, withoutContacts, briefsDb,
} from '@/lib/studio-agents/briefs.test-helpers'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/auth', async () => {
  const actual = await vi.importActual('@/lib/auth')
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { GET as LIST } from './route.js'
import { GET as DETAIL } from './[id]/route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { BRIEF_LIST_COLUMNS, BRIEF_RUN_COLUMNS } from '@/lib/studio-agents/briefs'

const listReq = () => new Request('http://localhost/api/briefs')
const detail = (id) => DETAIL(new Request(`http://localhost/api/briefs/${id}`), { params: Promise.resolve({ id }) })

const RECIPIENT = person(1)
const MANAGER = person(2, 'manager')
const STAFF = person(3)

let db
beforeEach(() => {
  vi.clearAllMocks()
  db = briefsDb({
    runs: [
      runRow(1),
      runRow(2, { location_id: OTHER_STUDIO }),
      runRow(3, { status: 'failed' }),
    ],
    recipients: [{ job_id: JOB, profile_id: pid(1) }],
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(MANAGER)
})

describe('GET /api/briefs', () => {
  it('401 with no session', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await LIST(listReq())).status).toBe(401)
  })

  it('403 without Contacts at the active studio', async () => {
    getCurrentUser.mockResolvedValue(withoutContacts(RECIPIENT))
    expect((await LIST(listReq())).status).toBe(403)
    expect(db.calls).toEqual([])
  })

  it('400 with no active studio', async () => {
    getCurrentUser.mockResolvedValue({ ...MANAGER, profileRole: 'master', role: 'master', isMaster: true, activeLocation: null })
    const res = await LIST(listReq())
    expect(res.status).toBe(400)
    expect(db.calls).toEqual([])
  })

  it('lists the active studio\'s briefs, without their bodies', async () => {
    const res = await LIST(listReq())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      data: [{ id: rid(1), title: "Today's classes", local_date: '2026-12-02', plain: false, empty: false, item_count: 2, grouped: false, agent_name: 'Morning Agent' }],
    })
  })

  it('a recipient sees their brief; a staff member on no list sees an empty list', async () => {
    getCurrentUser.mockResolvedValue(RECIPIENT)
    expect((await (await LIST(listReq())).json()).data.map((b) => b.id)).toEqual([rid(1)])
    getCurrentUser.mockResolvedValue(STAFF)
    expect(await (await LIST(listReq())).json()).toEqual({ success: true, data: [] })
  })

  it('scopes the read to the active studio and names its columns', async () => {
    await LIST(listReq())
    const call = db.calls.find((c) => c.table === 'agent_runs')
    expect(call.select).toBe(BRIEF_LIST_COLUMNS)
    expect(call.select).not.toContain('*')
    expect(call.filters).toContainEqual({ column: 'location_id', op: 'eq', value: STUDIO })
  })

  it('a failed read is a fixed 500 with no database text', async () => {
    createServerClient.mockReturnValue(briefsDb({ errors: { agent_runs: { message: 'relation exploded' } } }))
    const res = await LIST(listReq())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('exploded')
  })
})

describe('GET /api/briefs/[id]', () => {
  it('401 with no session', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await detail(rid(1))).status).toBe(401)
  })

  it('403 without Contacts at the active studio', async () => {
    getCurrentUser.mockResolvedValue(withoutContacts(MANAGER))
    expect((await detail(rid(1))).status).toBe(403)
    expect(db.calls).toEqual([])
  })

  it('returns the brief to a manager and to a recipient', async () => {
    for (const user of [MANAGER, RECIPIENT]) {
      getCurrentUser.mockResolvedValue(user)
      const res = await detail(rid(1))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ success: true, data: { ...briefDoc(), id: rid(1) } })
    }
  })

  it.each([
    ['a run at another studio', rid(2), MANAGER],
    ['a run at another studio, for a master', rid(2), person(5, 'master')],
    ['a failed run', rid(3), MANAGER],
    ['a run that does not exist', rid(99), MANAGER],
    ['an id that is not a uuid', 'nope', MANAGER],
    ['a staff member who is not on the list', rid(1), STAFF],
  ])('404, never 403, for %s', async (_what, id, user) => {
    getCurrentUser.mockResolvedValue(user)
    const res = await detail(id)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ success: false, error: 'Not found' })
  })

  it('scopes the read to the active studio and names its columns', async () => {
    await detail(rid(1))
    const call = db.calls.find((c) => c.table === 'agent_runs')
    expect(call.select).toBe(BRIEF_RUN_COLUMNS)
    expect(call.select).not.toContain('*')
    expect(call.filters).toContainEqual({ column: 'location_id', op: 'eq', value: STUDIO })
    expect(call.filters).toContainEqual({ column: 'id', op: 'eq', value: rid(1) })
  })
})
