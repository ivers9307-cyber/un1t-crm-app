// PUSH-HISTORY.1 — GET /api/mobile/notifications through the real withAuth
// wrapper: the signed-in person's own push history and nobody else's, newest
// first, a page at a time, never older than 30 days.
//
// The database is a small fake written here, not createFakeDb: that helper
// knows only the tables in supabase/schema/snapshot.json, and the snapshot is
// older than mig 915. This one HONOURS every filter the route sends (eq, gte,
// lt on instants to the microsecond, order, limit, the named columns), so a
// filter the route dropped would change what comes back.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { person, LOC_A } from '../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { logError } = await import('@/lib/log')
const { GET, DEFAULT_LIMIT, MAX_LIMIT } = await import('./route.js')

const ME = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b2'
const ADMIN = '00000000-0000-4000-8000-0000000000c3'
const NOW = Date.parse('2026-12-13T12:00:00.000Z')

// An instant as microseconds since the epoch, from either spelling: the
// database's (…SS.ffffff+00:00) or JavaScript's (…SS.sssZ).
function micros(iso) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(String(iso))
  if (!m) throw new Error(`fake db: not an instant: ${iso}`)
  const whole = BigInt(Date.parse(`${m[1]}${m[3]}`)) * 1000n
  return whole + BigInt(((m[2] || '') + '000000').slice(0, 6))
}

/** A database-style timestamp `minutesAgo` before NOW, with microseconds. */
function stamp(minutesAgo, microsPart = '000000') {
  const d = new Date(NOW - minutesAgo * 60_000)
  return `${d.toISOString().slice(0, 19)}.${microsPart}+00:00`
}

let seq = 0
function row(profile_id, minutesAgo, extra = {}) {
  seq += 1
  return {
    id: `00000000-0000-4000-9000-${String(seq).padStart(12, '0')}`,
    profile_id,
    location_id: LOC_A,
    category: 'time_off',
    title: `Push ${seq}`,
    body: `Body ${seq}`,
    data: { type: 'time_off_decision', request_id: `req-${seq}` },
    created_at: stamp(minutesAgo),
    ...extra,
  }
}

function makeDb(rows, { error = null } = {}) {
  const queries = []
  const db = {
    queries,
    from(table) {
      const q = { table, cols: null, filters: [], orders: [], limit: null }
      queries.push(q)
      const b = {
        select(cols) { q.cols = cols; return b },
        eq(col, v) { q.filters.push({ op: 'eq', col, v }); return b },
        gte(col, v) { q.filters.push({ op: 'gte', col, v }); return b },
        lt(col, v) { q.filters.push({ op: 'lt', col, v }); return b },
        order(col, opts) { q.orders.push({ col, asc: opts?.ascending !== false }); return b },
        limit(n) { q.limit = n; return b },
        then(res, rej) { return Promise.resolve().then(() => run(q)).then(res, rej) },
      }
      return b
    },
  }
  function run(q) {
    if (q.table !== 'push_notification_log') throw new Error(`fake db: unexpected table ${q.table}`)
    if (error) return { data: null, error }
    let out = rows.filter((r) => q.filters.every((f) => {
      if (f.op === 'eq') return r[f.col] === f.v
      if (f.op === 'gte') return micros(r[f.col]) >= micros(f.v)
      if (f.op === 'lt') return micros(r[f.col]) < micros(f.v)
      throw new Error(`fake db: unmodelled ${f.op}`)
    }))
    const cmp = (a, b, col) => (col === 'created_at'
      ? (micros(a[col]) < micros(b[col]) ? -1 : micros(a[col]) > micros(b[col]) ? 1 : 0)
      : (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0))
    out = [...out].sort((a, b) => {
      for (const o of q.orders) {
        const c = cmp(a, b, o.col)
        if (c !== 0) return o.asc ? c : -c
      }
      return 0
    })
    if (q.limit !== null) out = out.slice(0, q.limit)
    const named = String(q.cols).split(',').map((c) => c.trim())
    return { data: out.map((r) => Object.fromEntries(named.map((c) => [c, r[c]]))), error: null }
  }
  return db
}

const me = (extra = {}) => person({ [LOC_A]: { role: 'staff' } }, LOC_A, { id: ME, ...extra })
const get = (query = '') => GET(new Request(`http://localhost/api/mobile/notifications${query}`))
const shown = (r) => ({ id: r.id, category: r.category, title: r.title, body: r.body, data: r.data, created_at: r.created_at })

let db
function serve(rows, opts) {
  db = makeDb(rows, opts)
  createServerClient.mockReturnValue(db)
  return db
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  seq = 0
  getCurrentUser.mockResolvedValue(me())
  serve([])
})

afterEach(() => { vi.useRealTimers() })

describe('GET /api/mobile/notifications', () => {
  it('401 signed out, and nothing is read', async () => {
    getCurrentUser.mockResolvedValue(null)
    const res = await get()
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' })
    expect(db.queries).toEqual([])
  })

  it('answers the person\'s own pushes, newest first, with only the columns the screen shows', async () => {
    const older = row(ME, 120)
    const newest = row(ME, 5, { category: null, body: null, data: {} })
    const middle = row(ME, 60)
    serve([older, newest, middle])

    const res = await get()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      data: { notifications: [shown(newest), shown(middle), shown(older)], next_before: null },
    })
    // Named columns: who it was sent to and at which studio stay on the server.
    expect(db.queries[0].cols).toBe('id, category, title, body, data, created_at')
  })

  it('nothing sent is an empty list, not an error', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { notifications: [], next_before: null } })
  })

  it('another person\'s rows are never returned', async () => {
    const mine = row(ME, 10)
    const theirs = [row(OTHER, 1), row(OTHER, 11), row(OTHER, 20)]
    serve([theirs[0], mine, theirs[1], theirs[2]])

    const body = await (await get()).json()

    expect(body.data.notifications).toEqual([shown(mine)])
    expect(JSON.stringify(body)).not.toContain('Push 2')
  })

  it.each([
    `?profile_id=${OTHER}`,
    `?user_id=${OTHER}`,
    `?profileId=${OTHER}&userId=${OTHER}&id=${OTHER}`,
    `?before=2026-12-13T11:59:00Z&profile_id=${OTHER}`,
  ])('no parameter names a person: %s still answers the caller\'s own rows', async (query) => {
    const mine = row(ME, 10)
    serve([row(OTHER, 2), mine, row(OTHER, 30)])

    const body = await (await get(query)).json()

    expect(body.success).toBe(true)
    expect(body.data.notifications).toEqual([shown(mine)])
    expect(db.queries[0].filters).toContainEqual({ op: 'eq', col: 'profile_id', v: ME })
    expect(db.queries[0].filters.filter((f) => f.col === 'profile_id')).toHaveLength(1)
  })

  it('a person with nothing of their own gets nothing, however much the table holds', async () => {
    serve([row(OTHER, 1), row(OTHER, 2), row(ADMIN, 3)])
    const body = await (await get()).json()
    expect(body.data).toEqual({ notifications: [], next_before: null })
  })

  it('under "View as user" the session is the person viewed, and the list is theirs, not the admin\'s', async () => {
    const viewed = row(ME, 10)
    serve([row(ADMIN, 1), viewed])
    getCurrentUser.mockResolvedValue(me({ impersonatingFrom: { id: ADMIN, email: 'admin@example.test' } }))

    const body = await (await get()).json()

    expect(body.data.notifications).toEqual([shown(viewed)])
  })

  it('needs no active studio: the history is the person\'s, across every studio', async () => {
    const mine = row(ME, 10, { location_id: null })
    serve([mine])
    getCurrentUser.mockResolvedValue({ ...me(), activeLocation: null })

    const res = await get()

    expect(res.status).toBe(200)
    expect((await res.json()).data.notifications).toEqual([shown(mine)])
  })
})

describe('GET /api/mobile/notifications — paging', () => {
  it(`gives ${DEFAULT_LIMIT} rows by default and a cursor to the rest; the pages meet with no gap and no repeat`, async () => {
    const all = Array.from({ length: 60 }, (_, i) => row(ME, i + 1))
    serve([...all].reverse())

    const first = await (await get()).json()
    expect(first.data.notifications).toHaveLength(DEFAULT_LIMIT)
    expect(first.data.notifications[0]).toEqual(shown(all[0]))
    expect(first.data.next_before).toBe(all[DEFAULT_LIMIT - 1].created_at)
    // One more than the page is asked for, to learn whether there is another.
    expect(db.queries[0].limit).toBe(DEFAULT_LIMIT + 1)

    const second = await (await get(`?before=${encodeURIComponent(first.data.next_before)}`)).json()
    expect(second.data.notifications).toHaveLength(10)
    expect(second.data.next_before).toBeNull()

    const ids = [...first.data.notifications, ...second.data.notifications].map((n) => n.id)
    expect(ids).toEqual(all.map((r) => r.id))
  })

  it('a page that ends exactly at the last row has no cursor', async () => {
    serve(Array.from({ length: 3 }, (_, i) => row(ME, i + 1)))
    const body = await (await get('?limit=3')).json()
    expect(body.data.notifications).toHaveLength(3)
    expect(body.data.next_before).toBeNull()
  })

  it('honours a smaller limit', async () => {
    const all = Array.from({ length: 5 }, (_, i) => row(ME, i + 1))
    serve(all)
    const body = await (await get('?limit=2')).json()
    expect(body.data.notifications.map((n) => n.id)).toEqual([all[0].id, all[1].id])
    expect(body.data.next_before).toBe(all[1].created_at)
  })

  it(`caps a larger limit at ${MAX_LIMIT}`, async () => {
    serve(Array.from({ length: MAX_LIMIT + 20 }, (_, i) => row(ME, i + 1)))
    const body = await (await get('?limit=5000')).json()
    expect(body.data.notifications).toHaveLength(MAX_LIMIT)
    expect(body.data.next_before).not.toBeNull()
    expect(db.queries[0].limit).toBe(MAX_LIMIT + 1)
  })

  it('passes `before` to the query exactly as sent, so the database\'s microseconds decide the boundary', async () => {
    // Three pushes inside the same millisecond.
    const a = row(ME, 10, { created_at: stamp(10, '123789') })
    const b = row(ME, 10, { created_at: stamp(10, '123456') })
    const c = row(ME, 10, { created_at: stamp(10, '123001') })
    serve([c, a, b])

    const first = await (await get('?limit=1')).json()
    expect(first.data.notifications).toEqual([shown(a)])
    expect(first.data.next_before).toBe(a.created_at)

    const second = await (await get(`?limit=5&before=${encodeURIComponent(first.data.next_before)}`)).json()
    expect(second.data.notifications).toEqual([shown(b), shown(c)])
    expect(db.queries[1].filters).toContainEqual({ op: 'lt', col: 'created_at', v: a.created_at })
  })

  it('accepts the instant the way JavaScript writes it too', async () => {
    const newer = row(ME, 5)
    const older = row(ME, 30)
    serve([newer, older])
    const before = new Date(NOW - 10 * 60_000).toISOString()
    const body = await (await get(`?before=${before}`)).json()
    expect(body.data.notifications).toEqual([shown(older)])
  })

  it.each([
    ['?before=yesterday', 'before'],
    ['?before=', 'before'],
    ['?before=2026-12-13', 'before'],
    ['?before=2026-13-45T99:99:99Z', 'before'],
    // An unencoded "+" arrives as a space: refused, not guessed at.
    ['?before=2026-12-13T10:00:00.000000+00:00', 'before'],
    ['?limit=0', 'limit'],
    ['?limit=-5', 'limit'],
    ['?limit=ten', 'limit'],
    ['?limit=2.5', 'limit'],
    ['?limit=', 'limit'],
    ['?limit=1e2', 'limit'],
  ])('400 for %s, and nothing is read', async (query, field) => {
    serve([row(ME, 1)])
    const res = await get(query)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toBe('Invalid input')
    expect(body.issues.map((i) => i.path)).toEqual([field])
    expect(db.queries).toEqual([])
  })
})

describe('GET /api/mobile/notifications — retention and failure', () => {
  it('a row older than 30 days is not shown even while the purge has not removed it', async () => {
    const DAY = 24 * 60
    const fresh = row(ME, 29 * DAY)
    const onTheLine = row(ME, 30 * DAY)
    const stale = row(ME, 30 * DAY + 1)
    const ancient = row(ME, 90 * DAY)
    serve([ancient, stale, onTheLine, fresh])

    const body = await (await get()).json()

    expect(body.data.notifications).toEqual([shown(fresh), shown(onTheLine)])
    expect(db.queries[0].filters).toContainEqual({
      op: 'gte', col: 'created_at', v: new Date(NOW - 30 * 24 * 60 * 60 * 1000).toISOString(),
    })
  })

  it('a failed read is a 500 with a fixed message; the cause goes to the log only', async () => {
    serve([row(ME, 1)], { error: { code: '42P01', message: 'relation "push_notification_log" does not exist' } })

    const res = await get()

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toEqual({ success: false, error: 'Could not load notifications' })
    expect(JSON.stringify(body)).not.toContain('relation')
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledWith('mobile-notifications', 'push history read failed', expect.objectContaining({ userId: ME }))
  })
})
