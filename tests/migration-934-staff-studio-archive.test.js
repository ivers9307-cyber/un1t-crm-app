// STAFFARCH.1 — migration 934 against the REAL file. Invented names only.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

const read = (p) => readFileSync(path.resolve(import.meta.dirname, '..', p), 'utf8')
const MIG = read('supabase/migrations/934_staff_studio_archive.sql')
const MIG_935 = read('supabase/migrations/935_staff_job_position.sql') // adds position, and recreates the restore
const MIG_080 = read('supabase/migrations/080_assignment_audit_and_master_guard.sql')
const MASTER_GUARD = MIG_080.slice(
  MIG_080.indexOf('CREATE OR REPLACE FUNCTION private.guard_at_least_one_master()'),
  MIG_080.indexOf('COMMENT ON FUNCTION private.guard_at_least_one_master()'),
)
const id = (p, n) => `${p}0000000-0000-0000-0000-00000000000${n}`
const [A, B, C] = [id('a', 1), id('a', 2), id('a', 3)] // studios
const [BOSS, SAM, SOLO] = [id('1', 1), id('1', 2), id('1', 3)]
const ORG = id('b', 1)
const NOW = '2026-07-10T13:00:00Z' // 14:00 in Dublin, 09:00 in New York

const SCHEMA = `
  CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
  CREATE SCHEMA private;
  CREATE TABLE public.locations (id uuid PRIMARY KEY, name text, timezone text, organization_id uuid);
  CREATE TABLE public.profiles (id uuid PRIMARY KEY, full_name text, role text NOT NULL DEFAULT 'staff', active boolean DEFAULT true,
    unifi_door_access boolean NOT NULL DEFAULT false, deleted_at timestamptz, is_service_account boolean NOT NULL DEFAULT false, updated_at timestamptz);
  CREATE TABLE public.profile_locations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), profile_id uuid NOT NULL REFERENCES public.profiles(id),
    location_id uuid NOT NULL REFERENCES public.locations(id), role text NOT NULL, is_default boolean DEFAULT false, created_at timestamptz DEFAULT now(),
    unifi_door_access boolean NOT NULL DEFAULT false, unifi_user_id text, unifi_door_ids text[], unifi_synced_at timestamptz,
    permissions jsonb NOT NULL DEFAULT '{}'::jsonb, protect_face_id text, ac_device_ids text[], geofence_exempt boolean NOT NULL DEFAULT false,
    UNIQUE (profile_id, location_id));
  CREATE TABLE public.profile_organizations (profile_id uuid, organization_id uuid);
  CREATE TABLE public.shift_templates (id uuid PRIMARY KEY, name text);
  CREATE TABLE public.rosters (id uuid PRIMARY KEY, status text);
  CREATE TABLE public.shift_blocks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid, template_id uuid, block_date date NOT NULL,
    start_time time NOT NULL, end_time time NOT NULL, roster_id uuid);
  CREATE TABLE public.shift_assignments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), block_id uuid REFERENCES public.shift_blocks(id), profile_id uuid,
    status text DEFAULT 'scheduled', start_time_override time, end_time_override time, arrived_at timestamptz);
  CREATE TABLE public.staff_attendance_events (matched_assignment_id uuid);
  CREATE TABLE public.shift_swap_requests (id serial PRIMARY KEY, location_id uuid, requester_id uuid, target_id uuid, status text, reviewed_by uuid,
    reviewed_at timestamptz, review_note text, updated_at timestamptz);
  CREATE TABLE public.roster_change_log (location_id uuid, block_id uuid, block_date date, actor_id uuid, coach_id uuid, action text, details jsonb, notified_at timestamptz);
  ${MASTER_GUARD}
`
let db
const one = async (sql, p) => (await db.query(sql, p)).rows[0]
const all = async (sql, p) => (await db.query(sql, p)).rows
const archive = async (who, at, { dry = false, by = BOSS, now = NOW } = {}) =>
  (await one('SELECT public.archive_staff_at_studio($1,$2,$3,$4,$5) r', [who, at, by, now, dry])).r
const restore = async (who, at) => (await one('SELECT public.restore_staff_at_studio($1,$2,$3) r', [who, at, BOSS])).r
const studios = async (who) => (await all('SELECT location_id FROM profile_locations WHERE profile_id=$1 ORDER BY 1', [who])).map((r) => r.location_id)
const shift = async (who, at, date, start = '18:00', { roster = 'pub', arrived = null } = {}) => {
  const b = await one(`INSERT INTO shift_blocks (location_id, block_date, start_time, end_time, roster_id) VALUES ($1,$2,$3,'23:00',$4) RETURNING id`,
    [at, date, start, roster === 'pub' ? id('6', 1) : id('6', 2)])
  return (await one('INSERT INTO shift_assignments (block_id, profile_id, arrived_at) VALUES ($1,$2,$3) RETURNING id', [b.id, who, arrived])).id
}

beforeAll(async () => { db = new PGlite(); await db.exec(SCHEMA); await db.exec(MIG); await db.exec(MIG); await db.exec(MIG_935); await db.exec(MIG_935) }) // twice: re-runnable
afterAll(() => db.close())
beforeEach(async () => {
  await db.exec(`TRUNCATE profile_organizations, staff_attendance_events, shift_swap_requests, roster_change_log, staff_studio_archive, shift_assignments, shift_blocks, profile_locations, rosters CASCADE;
    ALTER TABLE profiles DISABLE TRIGGER guard_at_least_one_master; DELETE FROM profiles; ALTER TABLE profiles ENABLE TRIGGER guard_at_least_one_master; DELETE FROM locations;
    INSERT INTO locations VALUES ('${A}','North','Europe/Dublin','${ORG}'), ('${B}','South','Europe/Dublin','${ORG}'), ('${C}','Far','America/New_York','${ORG}');
    INSERT INTO profiles (id, full_name, role) VALUES ('${BOSS}','Test Boss','master'), ('${SAM}','Sam Sample','manager'), ('${SOLO}','Solo Sample','staff');
    INSERT INTO rosters VALUES ('${id('6', 1)}','published'), ('${id('6', 2)}','draft');
    INSERT INTO profile_locations (profile_id, location_id, role, is_default, unifi_door_access, unifi_user_id, unifi_door_ids, permissions, geofence_exempt, protect_face_id, ac_device_ids) VALUES
      ('${SAM}','${A}','manager',true,true,'u-9','{d1}','{"schedule": true}',true,'f-1','{ac1}'),
      ('${SAM}','${B}','staff',false,true,'u-8',null,'{}',false,null,null),
      ('${SOLO}','${A}','staff',true,false,null,null,'{}',false,null,null);`)
})

describe('archive_staff_at_studio', () => {
  it('leaves the other studio alone, with the account active and the role recomputed', async () => {
    const r = await archive(SAM, A)
    expect(r).toMatchObject({ already_archived: false, last_studio: false })
    expect(await studios(SAM)).toEqual([B])
    expect(await one('SELECT active, role, unifi_door_access d FROM profiles WHERE id=$1', [SAM])).toEqual({ active: true, role: 'staff', d: true })
    expect((await one('SELECT is_default d FROM profile_locations WHERE profile_id=$1', [SAM])).d).toBe(true)
    expect(await one('SELECT role, archived_by FROM staff_studio_archive WHERE profile_id=$1', [SAM])).toEqual({ role: 'manager', archived_by: BOSS })
  })

  it('closes the account when it was their last studio', async () => {
    expect((await archive(SOLO, A)).last_studio).toBe(true)
    expect((await one('SELECT active FROM profiles WHERE id=$1', [SOLO])).active).toBe(false)
    expect(await studios(SOLO)).toEqual([])
  })

  it('removes only shifts at that studio that have not started or been arrived for', async () => {
    const keep = [
      await shift(SAM, A, '2026-07-01'), await shift(SAM, A, '2026-07-10', '14:00'),
      await shift(SAM, A, '2026-07-10', '14:30', { arrived: NOW }), await shift(SAM, B, '2026-07-12'),
    ]
    const matched = await shift(SAM, A, '2026-07-10', '14:20')
    await db.query('INSERT INTO staff_attendance_events VALUES ($1)', [matched])
    await shift(SAM, A, '2026-07-10', '14:01'); await shift(SAM, A, '2026-07-12', '06:00', { roster: 'draft' })
    const dry = await archive(SAM, A, { dry: true })
    expect(dry.removed_shifts.map((s) => s.block_date)).toEqual(['2026-07-10', '2026-07-12'])
    expect(await studios(SAM)).toEqual([A, B]) // a dry run changes nothing
    expect((await archive(SAM, A)).removed_shifts).toEqual(dry.removed_shifts)
    expect((await all('SELECT id FROM shift_assignments')).map((r) => r.id).sort()).toEqual([...keep, matched].sort())
    // Only the published one is in the change log, already marked as told.
    const log = await all('SELECT action, notified_at IS NOT NULL told FROM roster_change_log')
    expect(log).toEqual([{ action: 'unassigned', told: true }])
  })

  it("judges 'started' on the studio's own clock", async () => {
    await db.query("INSERT INTO profile_locations (profile_id, location_id, role) VALUES ($1,$2,'staff')", [SAM, C])
    await shift(SAM, C, '2026-07-10', '10:00') // 09:00 there now
    expect((await archive(SAM, C)).removed_shifts).toHaveLength(1)
  })

  it('cancels open swaps at that studio only', async () => {
    await db.exec(`INSERT INTO shift_swap_requests (location_id, requester_id, target_id, status) VALUES
      ('${A}','${SAM}',null,'pending'), ('${A}','${SOLO}','${SAM}','awaiting_approval'), ('${B}','${SAM}',null,'pending'), ('${A}','${SAM}',null,'approved')`)
    expect((await archive(SAM, A)).cancelled_swaps).toBe(2)
    expect((await all('SELECT status FROM shift_swap_requests ORDER BY id')).map((r) => r.status)).toEqual(['cancelled', 'cancelled', 'pending', 'approved'])
  })

  it('is safe to press twice', async () => {
    await archive(SAM, A)
    expect(await archive(SAM, A)).toMatchObject({ already_archived: true, last_studio: false })
  })

  it('refuses yourself, a stranger to the studio, an organisation admin and the last master', async () => {
    await expect(archive(SAM, A, { by: SAM })).rejects.toThrow(/staff_self_archive/)
    await expect(archive(SOLO, B)).rejects.toThrow(/staff_not_at_studio/)
    await db.query('INSERT INTO profile_organizations VALUES ($1,$2)', [SAM, ORG])
    await expect(archive(SAM, A)).rejects.toThrow(/staff_reaches_all/)
    await db.query("INSERT INTO profile_locations (profile_id, location_id, role) VALUES ($1,$2,'owner')", [BOSS, A])
    await expect(archive(BOSS, A, { by: SAM })).rejects.toThrow()
    expect(await studios(BOSS)).toEqual([A]) // rolled back whole
  })
})

describe('restore_staff_at_studio', () => {
  it('gives the same role and settings back, with doors off', async () => {
    await archive(SAM, A)
    expect(await restore(SAM, A)).toEqual({ reactivated: false })
    expect(await one(`SELECT role, permissions, unifi_door_access d, unifi_user_id u, unifi_door_ids di, geofence_exempt g, protect_face_id f, ac_device_ids ac, is_default def
      FROM profile_locations WHERE profile_id=$1 AND location_id=$2`, [SAM, A])).toEqual({
      role: 'manager', permissions: { schedule: true }, d: false, u: 'u-9', di: ['d1'], g: true, f: 'f-1', ac: ['ac1'], def: false,
    })
    expect((await one('SELECT role FROM profiles WHERE id=$1', [SAM])).role).toBe('manager')
    expect(await all('SELECT 1 FROM staff_studio_archive')).toEqual([])
  })

  it('gives the job back too, and refuses one that is not on the list (mig 935)', async () => {
    await db.query("UPDATE profile_locations SET position='studio_manager' WHERE profile_id=$1 AND location_id=$2", [SAM, A])
    await archive(SAM, A); await restore(SAM, A)
    expect((await one('SELECT position p FROM profile_locations WHERE profile_id=$1 AND location_id=$2', [SAM, A])).p).toBe('studio_manager')
    await expect(db.query("UPDATE profile_locations SET position='boss' WHERE profile_id=$1", [SAM])).rejects.toThrow(/position_check/)
  })

  it('reactivates someone who had left every studio, at that studio only', async () => {
    await archive(SAM, A); await archive(SAM, B)
    expect(await restore(SAM, B)).toEqual({ reactivated: true })
    expect(await studios(SAM)).toEqual([B])
    expect((await one('SELECT active FROM profiles WHERE id=$1', [SAM])).active).toBe(true)
    expect((await all('SELECT location_id FROM staff_studio_archive')).map((r) => r.location_id)).toEqual([A])
  })

  it('brings back someone deactivated before this existed at the chosen studio only', async () => {
    await db.query('UPDATE profiles SET active=false WHERE id=$1', [SAM])
    await restore(SAM, A)
    expect(await studios(SAM)).toEqual([A])
    expect((await all('SELECT location_id FROM staff_studio_archive')).map((r) => r.location_id)).toEqual([B])
  })

  it('refuses someone who never worked there', async () => {
    await expect(restore(SOLO, B)).rejects.toThrow(/staff_not_archived/)
  })
})

describe('around it', () => {
  it('a permanent delete clears their archive rows, and nobody else’s', async () => {
    await archive(SAM, A); await archive(SOLO, A)
    await db.query('UPDATE profiles SET deleted_at=now() WHERE id=$1', [SOLO])
    expect((await all('SELECT profile_id FROM staff_studio_archive')).map((r) => r.profile_id)).toEqual([SAM])
  })

  it('giving someone the studio again on the staff form clears the archive row', async () => {
    await archive(SAM, A)
    await db.query("INSERT INTO profile_locations (profile_id, location_id, role) VALUES ($1,$2,'staff')", [SAM, A])
    expect(await all('SELECT 1 FROM staff_studio_archive')).toEqual([])
  })

  it('every profile_locations column is one the restore knows about', () => {
    const cols = JSON.parse(read('supabase/schema/snapshot.json')).relations.profile_locations.columns.map((c) => c[0])
    expect(cols.length).toBeGreaterThan(10)
    const from = MIG_935.indexOf('v_link := jsonb_populate_record')
    const body = MIG_935.slice(from, MIG_935.indexOf('WHERE id = v_link.id;', from))
    for (const c of [...cols, 'position']) expect(body, c).toMatch(new RegExp(`\\b${c}\\b`))
  })

  it('no client role can run either function', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const fn of ['public.archive_staff_at_studio(uuid,uuid,uuid,timestamptz,boolean)', 'public.restore_staff_at_studio(uuid,uuid,uuid)']) {
        expect((await one('SELECT has_function_privilege($1,$2,$3) h', [role, fn, 'EXECUTE'])).h).toBe(false)
      }
    }
  })
})
