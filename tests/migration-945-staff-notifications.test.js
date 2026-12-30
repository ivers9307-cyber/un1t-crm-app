// NOTIFCENTRE.1 — mig 945 replayed on PGlite: create_staff_message() makes the
// message and its rows together, once per press, inside the daily limits, and
// both tables and the function are closed to every client role.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const MIG = readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/945_staff_notifications.sql'), 'utf8')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [STUDIO, OTHER, BOSS, ANN, BO] = [1, 2, 11, 12, 13].map(id)
const DAY = '2026-12-30T00:00:00Z'
let db
let presses = 100

const send = async (over = {}) => {
  const a = { studio: STUDIO, sender: BOSS, role: 'manager', audience: 'everyone', to: [ANN, BO], title: 'Hello', body: 'Words', key: id(presses++), limit: 5, ...over }
  const { rows } = await db.query(
    'SELECT public.create_staff_message($1, $2, $3, $4, $5::uuid[], $6, $7, $8, $9, $10, $11) AS r',
    [a.studio, a.sender, a.role, a.audience, a.to, a.title, a.body, a.key, DAY, '2026-12-31T07:00:00Z', a.limit],
  )
  return rows[0].r
}
const count = async (table) => (await db.query(`SELECT count(*)::int AS n FROM public.${table}`)).rows[0].n

describe('migration 945', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
      CREATE TABLE public.locations (id uuid PRIMARY KEY);
      CREATE TABLE public.profiles (id uuid PRIMARY KEY);
      CREATE TABLE public.cron_heartbeats (name text PRIMARY KEY, last_ok_at timestamptz, expected_interval_seconds int, grace_seconds int, notes text);
      INSERT INTO public.locations VALUES ('${STUDIO}'), ('${OTHER}');
      INSERT INTO public.profiles VALUES ('${BOSS}'), ('${ANN}'), ('${BO}');`)
    await db.exec(MIG)
  }, 60_000)

  it('writes one message and one waiting row per person, a doubled id once', async () => {
    const r = await send({ to: [ANN, BO, ANN] })
    expect(r.created).toBe(true)
    const { rows } = await db.query('SELECT profile_id, type, title, body, push_state, dedupe_key, data, read_at FROM public.staff_notifications WHERE message_id = $1 ORDER BY profile_id', [r.id])
    expect(rows).toEqual([ANN, BO].map((profile_id) => ({
      profile_id, type: 'team_message', title: 'Hello', body: 'Words', push_state: 'waiting', dedupe_key: `message:${r.id}`, data: { type: 'team_message', message_id: r.id }, read_at: null,
    })))
  })

  it('a second press with the same key makes nothing new, even past the limit', async () => {
    const key = id(50)
    const first = await send({ key })
    const [messages, rows] = [await count('staff_messages'), await count('staff_notifications')]
    expect(await send({ key, limit: 0 })).toEqual({ id: first.id, created: false })
    expect([await count('staff_messages'), await count('staff_notifications')]).toEqual([messages, rows])
  })

  it('counts "everyone" by studio and one-person messages by sender', async () => {
    const sentHere = (await db.query(`SELECT count(*)::int AS n FROM public.staff_messages WHERE audience = 'everyone' AND location_id = $1`, [STUDIO])).rows[0].n
    expect(await send({ sender: ANN, limit: sentHere })).toEqual({ refused: 'everyone_limit' })
    expect((await send({ studio: OTHER, limit: 1 })).created).toBe(true)
    expect((await send({ audience: 'one', to: [ANN], limit: 1 })).created).toBe(true)
    expect(await send({ audience: 'one', to: [ANN], studio: OTHER, limit: 1 })).toEqual({ refused: 'one_limit' })
    expect((await send({ audience: 'one', to: [BO], sender: ANN, limit: 1 })).created).toBe(true)
  })

  it('refuses a message to nobody, and one too long writes nothing at all', async () => {
    expect(await send({ studio: OTHER, to: [], limit: 99 })).toEqual({ refused: 'nobody' })
    const before = await count('staff_messages')
    await expect(send({ title: 'x'.repeat(61), limit: 99 })).rejects.toMatchObject({ code: '23514' })
    await expect(send({ to: [id(999)], limit: 99 })).rejects.toMatchObject({ code: '23503' })
    expect(await count('staff_messages')).toBe(before)
  })

  it('is closed to client roles: tables and function', async () => {
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM information_schema.table_privileges WHERE table_name IN ('staff_messages', 'staff_notifications') AND grantee IN ('anon', 'authenticated', 'PUBLIC')`)
    expect(rows[0].n).toBe(0)
    const { rows: rls } = await db.query(`SELECT relrowsecurity FROM pg_class WHERE relname IN ('staff_messages', 'staff_notifications')`)
    expect(rls.map((r) => r.relrowsecurity)).toEqual([true, true])
    const { rows: fn } = await db.query(`SELECT has_function_privilege('authenticated', oid, 'EXECUTE') AS a, has_function_privilege('anon', oid, 'EXECUTE') AS b, has_function_privilege('service_role', oid, 'EXECUTE') AS c FROM pg_proc WHERE proname = 'create_staff_message'`)
    expect(fn).toEqual([{ a: false, b: false, c: true }])
  })

  it('seeds the two heartbeat rows and can be run again', async () => {
    await db.exec(MIG)
    const { rows } = await db.query('SELECT name FROM public.cron_heartbeats ORDER BY name')
    expect(rows.map((r) => r.name)).toEqual(['purge-staff-notifications', 'staff-message-ring'])
  })
})
