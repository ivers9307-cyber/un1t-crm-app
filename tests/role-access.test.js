// ROLETESTS.1 — who can read and write what, on real Postgres, as each kind of
// signed-in session. The rules are the live ones (supabase/schema/access.json).
// These are the tables the phone and the browser reach directly; server routes
// use the service role and are judged in application code instead.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRoleDb, snapshot, access } from './helpers/role-db.js'

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ORG1 = id(1)
const ORG2 = id(2)
const A = id(11)
const B = id(12)
const C = id(13)

const U = {
  master: id(101), ownerA: id(102), managerA: id(103), headA: id(104), receptionA: id(105), staffA: id(106),
  staffB: id(107), inactiveA: id(108), deletedA: id(109), member: id(110), stranger: id(111),
  webOnlyA: id(112), phoneKeyA: id(113), noContactsA: id(114),
}
const R = (base) => ({ a: id(base + 1), b: id(base + 2), c: id(base + 3), x: id(base + 4) })
const CONTACT = R(200)

// Which of the seeded rows (a = studio A, b = studio B, c = other organisation)
// each session should see.
const EVERYONE_NONE = { inactiveA: '', deletedA: '', member: '', stranger: '' }
const CLIENT_READS = (over) => ({ ...EVERYONE_NONE, ...over })
const PIPELINE = CLIENT_READS({ master: 'abc', ownerA: 'a', managerA: 'a', headA: 'a', receptionA: '', staffA: '', staffB: '' })
const FRONT_DESK = CLIENT_READS({ master: 'abc', ownerA: 'a', managerA: 'a', headA: 'a', receptionA: 'a', staffA: '', staffB: '' })
const ANY_MEMBER = CLIENT_READS({ master: 'abc', ownerA: 'a', managerA: 'a', headA: 'a', receptionA: 'a', staffA: 'a', staffB: 'b' })

const READS = [
  ['deals', PIPELINE],
  ['notes', PIPELINE],
  ['bookings', FRONT_DESK],
  ['whatsapp_conversations', FRONT_DESK],
  ['whatsapp_messages', FRONT_DESK],
  ['whatsapp_templates', FRONT_DESK],
  ['activities', ANY_MEMBER],
  ['class_occurrences', ANY_MEMBER],
  ['pipelines', ANY_MEMBER],
]
const BASE = { deals: 300, notes: 320, bookings: 340, whatsapp_conversations: 360, whatsapp_messages: 380, whatsapp_templates: 400, activities: 420, class_occurrences: 440, pipelines: 460 }

let db
const letters = (rows, map) => rows.map((r) => Object.entries(map).find(([, v]) => v === r.id)?.[0] ?? '?').sort().join('')
const read = (who, sql) => db.as(U[who], (q) => q(sql))
const refused = async (p) => { await expect(p).rejects.toMatchObject({ code: '42501' }) }

beforeAll(async () => {
  db = await createRoleDb()
  await db.seed('organizations', [{ id: ORG1, name: 'One' }, { id: ORG2, name: 'Two' }])
  await db.seed('locations', [[A, ORG1], [B, ORG1], [C, ORG2]].map(([l, organization_id]) => ({ id: l, organization_id, name: l, active: true, features: {}, settings: { secret: 1 } })))
  const profile = (uid, role = 'staff', over = {}) => ({ id: uid, role, active: true, deleted_at: null, employment_type: 'fte', full_name: 'Test Person', ...over })
  await db.seed('profiles', [
    profile(U.master, 'master'), profile(U.ownerA), profile(U.managerA), profile(U.headA), profile(U.receptionA), profile(U.staffA), profile(U.staffB),
    profile(U.inactiveA, 'staff', { active: false }), profile(U.deletedA, 'staff', { active: false, deleted_at: '2026-01-01T00:00:00Z' }),
  ])
  await db.seed('profile_locations', [
    [U.ownerA, A, 'owner'], [U.managerA, A, 'manager'], [U.headA, A, 'head_coach'], [U.receptionA, A, 'reception'], [U.staffA, A, 'staff'],
    [U.staffB, B, 'staff'], [U.inactiveA, A, 'manager'], [U.deletedA, A, 'manager'],
  ].map(([profile_id, location_id, role]) => ({ profile_id, location_id, role, permissions: {} })))
  await db.seed('contacts', [
    { id: CONTACT.a, location_id: A, user_id: U.member, name: 'A' }, { id: CONTACT.b, location_id: B, name: 'B' },
    { id: CONTACT.c, location_id: C, name: 'C' }, { id: CONTACT.x, location_id: B, name: 'Shared' },
  ])
  await db.seed('contact_studios', [{ contact_id: CONTACT.x, location_id: A, status: 'lead' }])
  for (const [table] of READS) {
    const ids = R(BASE[table])
    await db.seed(table, [[ids.a, A], [ids.b, B], [ids.c, C]].map(([rowId, location_id]) => ({ id: rowId, location_id })))
  }
  await db.seed('rosters', [{ id: id(501), location_id: A, status: 'published' }, { id: id(502), location_id: A, status: 'draft' }, { id: id(503), location_id: B, status: 'published' }])
  await db.seed('shift_blocks', [{ id: id(511), location_id: A, roster_id: id(501) }, { id: id(512), location_id: A, roster_id: id(502) }, { id: id(513), location_id: B, roster_id: id(503) }])
  await db.seed('shift_assignments', [{ id: id(521), block_id: id(511), profile_id: U.staffA }, { id: id(522), block_id: id(512), profile_id: U.staffA }, { id: id(523), block_id: id(513), profile_id: U.staffB }])
  await db.seed('time_off_requests', [{ id: id(531), location_id: A, profile_id: U.staffA }, { id: id(532), location_id: B, profile_id: U.staffB }])
  await db.seed('heart_rate_sessions', [{ id: id(541), location_id: A, contact_id: CONTACT.a }, { id: id(542), location_id: C, contact_id: CONTACT.c }])
}, 60_000)

afterAll(async () => { await db?.close() })

describe('the captured rules match the schema snapshot', () => {
  it('both files describe the same migration', () => {
    expect(access.through_migration).toBe(snapshot.through_migration)
  })
})

describe('reading a studio\'s rows', () => {
  for (const [table, expected] of READS) {
    it.each(Object.entries(expected))(`${table}: %s sees "%s"`, async (who, want) => {
      expect(letters(await read(who, `select id from public.${table}`), R(BASE[table]))).toBe(want)
    })
  }
})

describe('inbox follow-up columns on whatsapp_conversations (INBOXFOLLOW.1, mig 874)', () => {
  // These columns exist in the test database only once the snapshot is
  // refreshed from the live database after mig 874 is applied.
  const COLS = 'customer_waiting_since, staff_owned_since, staff_waiting_since, staff_nudged_at, staff_nudge_outcome, handoff_requested_at, snoozed_until, snoozed_by, snooze_note'
  const conv = R(BASE.whatsapp_conversations)
  beforeAll(async () => {
    await db.pg.query(`update public.whatsapp_conversations set staff_waiting_since = now(), snooze_note = 'later' where id in ('${conv.a}', '${conv.b}')`)
  })
  it('inbox staff read them at their own studio and not at another', async () => {
    const own = await read('receptionA', `select id, ${COLS} from public.whatsapp_conversations`)
    expect(own.map((r) => r.id)).toEqual([conv.a])
    expect(own[0].snooze_note).toBe('later')
    expect(own[0].staff_waiting_since).toBeTruthy()
  })
  it('a session without inbox access sees nothing', async () => {
    expect(await read('staffA', `select ${COLS} from public.whatsapp_conversations`)).toEqual([])
  })
  it('no signed-in session can update them', async () => {
    await refused(read('receptionA', `update public.whatsapp_conversations set staff_waiting_since = null where id = '${conv.a}'`))
    await refused(read('managerA', `update public.whatsapp_conversations set snoozed_until = now() where id = '${conv.a}'`))
    await refused(read('master', `update public.whatsapp_conversations set snooze_note = 'x'`))
  })
})

describe('Instagram conversations and messages need the inbox key (INBOXPERM.1, mig 875)', () => {
  // ig_conv_select / ig_msg_select mirror wa_conv_select / wa_msg_select: the
  // studios where the session holds the phone `whatsapp` key (FRONT_DESK). Every
  // write is denied to client sessions by the ig_*_deny_* policies, so an update
  // matches no rows rather than raising.
  //
  // EXPECTED TO FAIL until mig 875 is applied and supabase/schema/access.json is
  // refreshed (the role db is built from access.json, not from migrations), at
  // the plain-staff expectation (staffA / staffB read nothing, who read their
  // studio under the old policy), in exactly four cases: 'the inbox key opens
  // them at its own studio...', 'messages follow the same rule', and the two
  // per-user grant cases below. The others hold under both policies. (Checked:
  // all pass with the migration's SQL run against the role db.) Not skipped on purpose.
  const COLS = 'customer_waiting_since, staff_owned_since, staff_waiting_since, staff_nudged_at, staff_nudge_outcome, handoff_requested_at, snoozed_until, snoozed_by, snooze_note'
  const ig = R(480)
  const msg = R(490)
  beforeAll(async () => {
    await db.seed('instagram_conversations', [[ig.a, A], [ig.b, B], [ig.c, C]].map(([rowId, location_id]) => ({ id: rowId, location_id })))
    await db.pg.query(`update public.instagram_conversations set staff_waiting_since = now(), snooze_note = 'later' where id in ('${ig.a}', '${ig.b}', '${ig.c}')`)
    await db.seed('instagram_messages', [[msg.a, ig.a, A], [msg.b, ig.b, B], [msg.c, ig.c, C]].map(([rowId, conversation_id, location_id]) => ({ id: rowId, conversation_id, location_id, direction: 'inbound' })))
  })
  it('the inbox key opens them at its own studio: reception reads A, a master reads every studio, plain staff read nothing', async () => {
    const own = await read('receptionA', `select id, ${COLS} from public.instagram_conversations`)
    expect(own.map((r) => r.id)).toEqual([ig.a])
    expect(own[0].snooze_note).toBe('later')
    expect(own[0].staff_waiting_since).toBeTruthy()
    expect(letters(await read('master', `select id from public.instagram_conversations`), ig)).toBe('abc')
    for (const who of ['staffA', 'staffB']) {
      expect(await read(who, `select id from public.instagram_conversations`)).toEqual([])
    }
  })
  it('every session the WhatsApp twin reads for reads the same Instagram conversations', async () => {
    for (const who of ['ownerA', 'managerA', 'headA', 'receptionA']) {
      expect((await read(who, `select id from public.instagram_conversations`)).map((r) => r.id)).toEqual([ig.a])
    }
  })
  it('messages follow the same rule', async () => {
    expect((await read('receptionA', `select id from public.instagram_messages`)).map((r) => r.id)).toEqual([msg.a])
    expect(letters(await read('master', `select id from public.instagram_messages`), msg)).toBe('abc')
    for (const who of ['staffA', 'staffB']) {
      expect(await read(who, `select id from public.instagram_messages`)).toEqual([])
    }
  })
  describe('per-user inbox grants', () => {
    // webOnlyA: staff at A with the WEB inbox grant only (top-level `whatsapp`
    // true, no phone key). phoneKeyA: staff at A AND B, with the PHONE key
    // switched on at A only. The policy reads the phone key (mig 691's
    // private.auth_mobile_can_location_ids), so the web grant alone opens nothing
    // directly (the /api routes, which take web OR phone, still serve it) and the
    // phone key opens exactly the studio it is set at.
    //
    // EXPECTED TO FAIL until mig 875 is applied and access.json refreshed:
    // 'a web-only grant reads no Instagram rows directly' (the old policy admits
    // any active member) and 'a plain staff member with the phone key at A reads
    // A and not B' (the old policy also admits B).
    beforeAll(async () => {
      await db.seed('profiles', [
        { id: U.webOnlyA, role: 'staff', active: true, deleted_at: null, employment_type: 'fte', full_name: 'Test Person' },
        { id: U.phoneKeyA, role: 'staff', active: true, deleted_at: null, employment_type: 'fte', full_name: 'Test Person' },
      ])
      await db.seed('profile_locations', [
        [U.webOnlyA, A, { whatsapp: true }],
        [U.phoneKeyA, A, { mobile: { whatsapp: true } }],
        [U.phoneKeyA, B, {}],
      ].map(([profile_id, location_id, permissions]) => ({ profile_id, location_id, role: 'staff', permissions })))
    })
    it('a web-only grant reads no Instagram rows directly', async () => {
      expect(await read('webOnlyA', `select id from public.instagram_conversations`)).toEqual([])
      expect(await read('webOnlyA', `select id from public.instagram_messages`)).toEqual([])
    })
    it('a plain staff member with the phone key at A reads A and not B', async () => {
      expect((await read('phoneKeyA', `select id from public.instagram_conversations`)).map((r) => r.id)).toEqual([ig.a])
      expect((await read('phoneKeyA', `select id from public.instagram_messages`)).map((r) => r.id)).toEqual([msg.a])
    })
  })

  it('a session that is not an active member of the studio sees nothing', async () => {
    for (const who of ['inactiveA', 'deletedA', 'member', 'stranger']) {
      expect(await read(who, `select ${COLS} from public.instagram_conversations`)).toEqual([])
      expect(await read(who, `select id from public.instagram_messages`)).toEqual([])
    }
  })
  it('no signed-in session can write them: the write matches no row and the value stays', async () => {
    expect(await read('receptionA', `update public.instagram_conversations set staff_waiting_since = null where id = '${ig.a}' returning id`)).toEqual([])
    expect(await read('managerA', `update public.instagram_conversations set snoozed_until = now() where id = '${ig.a}' returning id`)).toEqual([])
    expect(await read('master', `update public.instagram_conversations set snooze_note = 'x' returning id`)).toEqual([])
    expect(await read('master', `update public.instagram_messages set body = 'x' returning id`)).toEqual([])
    const { rows } = await db.pg.query(`select staff_waiting_since, snoozed_until, snooze_note from public.instagram_conversations where id = '${ig.a}'`)
    expect(rows[0].staff_waiting_since).toBeTruthy()
    expect(rows[0].snoozed_until).toBeNull()
    expect(rows[0].snooze_note).toBe('later')
  })
})

describe('contacts', () => {
  it.each([
    ['master', 'abcx'], ['ownerA', 'ax'], ['managerA', 'ax'], ['headA', 'ax'], ['receptionA', 'ax'], ['staffA', 'ax'],
    ['staffB', 'bx'], ['inactiveA', ''], ['deletedA', ''], ['member', 'a'], ['stranger', ''],
  ])('%s sees "%s"', async (who, want) => {
    expect(letters(await read(who, 'select id from public.contacts'), CONTACT)).toBe(want)
  })
  it('no signed-in session can write a contact', async () => {
    await refused(read('master', `update public.contacts set name = 'X'`))
    await refused(read('member', `update public.contacts set name = 'X' where user_id = '${U.member}'`))
    await refused(read('ownerA', `insert into public.contacts (id, location_id) values ('${id(299)}', '${A}')`))
    await refused(read('ownerA', `delete from public.contacts`))
  })
})

describe('the roster', () => {
  const ids = (rows) => rows.map((r) => r.id).sort()
  it('managers see drafts; other staff see only what is published', async () => {
    expect(ids(await read('managerA', 'select id from public.shift_blocks'))).toEqual([id(511), id(512)])
    expect(ids(await read('headA', 'select id from public.rosters'))).toEqual([id(501), id(502)])
    expect(ids(await read('staffA', 'select id from public.shift_blocks'))).toEqual([id(511)])
    expect(ids(await read('staffA', 'select id from public.rosters'))).toEqual([id(501)])
    expect(ids(await read('staffA', 'select id from public.shift_assignments'))).toEqual([id(521)])
  })
  it('another studio\'s roster stays hidden, and a signed-out or deleted session sees none', async () => {
    expect(ids(await read('staffB', 'select id from public.shift_blocks'))).toEqual([id(513)])
    expect(await read('deletedA', 'select id from public.shift_blocks')).toEqual([])
    expect(await read('member', 'select id from public.shift_assignments')).toEqual([])
  })
  it('nobody signed in can change a shift', async () => {
    await refused(read('managerA', `update public.shift_assignments set status = 'x'`))
    await refused(read('managerA', `delete from public.shift_blocks`))
    await refused(read('master', `insert into public.rosters (id, location_id) values ('${id(599)}', '${A}')`))
  })
  it('leave: your own, or everyone\'s if you manage the studio', async () => {
    expect(ids(await read('staffA', 'select id from public.time_off_requests'))).toEqual([id(531)])
    expect(ids(await read('managerA', 'select id from public.time_off_requests'))).toEqual([id(531)])
    expect(await read('receptionA', 'select id from public.time_off_requests')).toEqual([])
    expect(ids(await read('master', 'select id from public.time_off_requests'))).toEqual([id(531), id(532)])
  })
})

describe('a member', () => {
  it('sees their own session and nobody else\'s', async () => {
    expect((await read('member', 'select id from public.heart_rate_sessions')).map((r) => r.id)).toEqual([id(541)])
  })
})

describe('writes follow the studio', () => {
  it('a manager can add a deal at their studio and not at another', async () => {
    await db.as(U.managerA, async (q) => { await q(`insert into public.deals (id, location_id) values ('${id(399)}', '${A}')`) })
    await refused(read('managerA', `insert into public.deals (id, location_id) values ('${id(398)}', '${B}')`))
    await refused(read('staffA', `insert into public.deals (id, location_id) values ('${id(397)}', '${A}')`))
  })
  it('an update or delete cannot reach another studio\'s rows', async () => {
    const hit = await read('managerA', `update public.deals set title = 'x' where id = '${R(300).b}' returning id`)
    expect(hit).toEqual([])
    expect(await read('managerA', `delete from public.notes where id = '${R(320).b}' returning id`)).toEqual([])
  })
  it('an owner can manage memberships only at their own studio, and a manager cannot promote themselves', async () => {
    await refused(read('ownerA', `insert into public.profile_locations (profile_id, location_id, role) values ('${U.ownerA}', '${B}', 'owner')`))
    expect(await read('managerA', `update public.profile_locations set role = 'owner' where profile_id = '${U.managerA}' returning profile_id`)).toEqual([])
    await refused(read('managerA', `insert into public.profile_locations (profile_id, location_id, role) values ('${U.managerA}', '${A}', 'owner')`))
  })
})

describe('closed to every client session', () => {
  it.each(['profiles', 'audit_events', 'contact_preferences', 'contact_location_preferences', 'consent_log', 'cars', 'company_settings', 'org_settings', 'campaigns', 'staff_attendance_events', 'contact_studios'])('%s', async (table) => {
    await refused(read('master', `select 1 from public.${table} limit 1`))
    await refused(read('ownerA', `select 1 from public.${table} limit 1`))
    await refused(db.asAnon((q) => q(`select 1 from public.${table} limit 1`)))
  })
  it('api keys: row-level security with no policy returns nothing to any session', async () => {
    await db.pg.query(`insert into public.api_keys (id, location_id) values ('${id(601)}', '${A}')`).catch(async () => db.pg.query(`insert into public.api_keys (id) values ('${id(601)}')`))
    expect(await read('master', 'select id from public.api_keys')).toEqual([])
    expect(await read('ownerA', 'select id from public.api_keys')).toEqual([])
  })
  it('location settings are withheld even from the studio\'s owner', async () => {
    expect((await read('ownerA', 'select id from public.locations')).map((r) => r.id)).toEqual([A])
    await refused(read('ownerA', 'select settings from public.locations'))
    await refused(read('master', 'select * from public.locations'))
  })
})

describe('dated TV content is server-only (TVDATE.1, mig 879)', () => {
  // The role db is built from supabase/schema/snapshot.json and access.json,
  // both refreshed through mig 879.
  const TV = id(700)
  const ROW = id(701)
  beforeAll(async () => {
    await db.seed('tv_displays', [{ id: TV, location_id: A }])
    await db.seed('tv_scheduled_content', [{ id: ROW, tv_display_id: TV, show_on: '2026-12-01', source_ref: 'x' }])
  })
  it.each(['master', 'ownerA', 'managerA', 'staffA', 'member'])('%s cannot select, insert, update or delete it', async (who) => {
    await refused(read(who, 'select 1 from public.tv_scheduled_content limit 1'))
    await refused(read(who, `insert into public.tv_scheduled_content (tv_display_id, show_on, source_ref) values ('${TV}', '2026-12-02', 'y')`))
    await refused(read(who, `update public.tv_scheduled_content set label = 'z' where id = '${ROW}'`))
    await refused(read(who, `delete from public.tv_scheduled_content where id = '${ROW}'`))
  })
  it('a signed-out session cannot read it either', async () => {
    await refused(db.asAnon((q) => q('select 1 from public.tv_scheduled_content limit 1')))
  })
})

describe('agent jobs, recipients, runs and tool calls are server-only (MCPAGENT.2, mig 889)', () => {
  // The role db is built from supabase/schema/snapshot.json, captured through
  // mig 880, and 889 is written before it is applied. Until a refreshed
  // snapshot holds the four tables, the migration file itself is replayed
  // here, so the sessions below meet the tables exactly as it leaves them.
  const TABLES = ['agent_jobs', 'agent_job_recipients', 'agent_runs', 'agent_tool_calls']
  const AGENT_PROFILE = id(800)
  const AGENT = id(801)
  const JOB = id(802)
  const RUN = id(803)
  const CALL = id(804)
  const WRITES = {
    agent_jobs: [
      `insert into public.agent_jobs (agent_id, kind, local_time, days) values ('${AGENT}', 'todays_classes', '08:00', '{1}')`,
      `update public.agent_jobs set enabled = false where id = '${JOB}'`,
      `delete from public.agent_jobs where id = '${JOB}'`,
    ],
    agent_job_recipients: [
      `insert into public.agent_job_recipients (job_id, profile_id) values ('${JOB}', '${U.managerA}')`,
      `update public.agent_job_recipients set added_by = '${U.ownerA}' where job_id = '${JOB}'`,
      `delete from public.agent_job_recipients where job_id = '${JOB}'`,
    ],
    agent_runs: [
      `insert into public.agent_runs (job_id, agent_id, organization_id, location_id, local_date, trigger, status) values ('${JOB}', '${AGENT}', '${ORG1}', '${A}', '2026-12-02', 'manual', 'running')`,
      `update public.agent_runs set status = 'ok' where id = '${RUN}'`,
      `delete from public.agent_runs where id = '${RUN}'`,
    ],
    agent_tool_calls: [
      `insert into public.agent_tool_calls (run_id, tool, ok) values ('${RUN}', 'get_classes', true)`,
      `update public.agent_tool_calls set ok = false where id = '${CALL}'`,
      `delete from public.agent_tool_calls where id = '${CALL}'`,
    ],
  }
  beforeAll(async () => {
    if (!TABLES.every((t) => snapshot.relations[t])) {
      // The snapshot's tables carry no keys; the migration's foreign keys need them.
      await db.pg['exec'](`
        ALTER TABLE public.organizations ADD PRIMARY KEY (id);
        ALTER TABLE public.locations ADD PRIMARY KEY (id);
        ALTER TABLE public.profiles ADD PRIMARY KEY (id);
        ALTER TABLE public.studio_agents ADD PRIMARY KEY (id);
        CREATE FUNCTION private.log_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ begin return coalesce(NEW, OLD); end $$;
      `)
      await db.pg['exec'](readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/889_agent_jobs_and_runs.sql'), 'utf8'))
    }
    await db.seed('profiles', [{ id: AGENT_PROFILE, role: 'staff', active: false, is_service_account: true, full_name: 'Test Agent' }])
    await db.seed('studio_agents', [{ id: AGENT, profile_id: AGENT_PROFILE, organization_id: ORG1, location_id: A, name: 'Test Agent', role: 'staff' }])
    await db.seed('agent_jobs', [{ id: JOB, agent_id: AGENT, kind: 'todays_classes', local_time: '07:00', days: [1, 2, 3, 4, 5] }])
    await db.seed('agent_job_recipients', [{ job_id: JOB, profile_id: U.ownerA }])
    await db.seed('agent_runs', [{ id: RUN, job_id: JOB, agent_id: AGENT, organization_id: ORG1, location_id: A, local_date: '2026-12-01', trigger: 'schedule', status: 'ok', result: { title: 'Brief' } }])
    await db.seed('agent_tool_calls', [{ id: CALL, run_id: RUN, tool: 'get_classes', ok: true }])
  })
  describe.each(TABLES)('%s', (table) => {
    // ownerA is on the job's list and owns the agent's studio: still refused.
    it.each(['master', 'ownerA', 'managerA', 'staffA', 'member'])('%s cannot select, insert, update or delete it', async (who) => {
      await refused(read(who, `select 1 from public.${table} limit 1`))
      for (const sql of WRITES[table]) await refused(read(who, sql))
    })
    it('a signed-out session cannot read it either', async () => {
      await refused(db.asAnon((q) => q(`select 1 from public.${table} limit 1`)))
    })
    it('the seeded row is still there', async () => {
      expect((await db.pg.query(`select count(*)::int as n from public.${table}`)).rows[0].n).toBe(1)
    })
  })
})

describe('Glofox plan purchases are server-only (TRIALPRODUCTS.1, mig 892)', () => {
  // The role db is built from supabase/schema/snapshot.json, captured before
  // mig 892, which is written before it is applied. Until a refreshed snapshot
  // holds the table, the migration file itself is replayed here, so the
  // sessions below meet the table and its writer exactly as it leaves them.
  const ROW = id(900)
  const FN_CALL = `select public.record_glofox_plan_purchases('[]'::jsonb)`
  const WRITES = [
    `insert into public.glofox_plan_purchases (location_id, glofox_member_id, user_membership_id, glofox_membership_id, source) values ('${A}', 'm2', 'um2', 'cat1', 'sync')`,
    `update public.glofox_plan_purchases set cancelled_at = now() where id = '${ROW}'`,
    `delete from public.glofox_plan_purchases where id = '${ROW}'`,
  ]
  beforeAll(async () => {
    // STRIPEDISPUTE.1 refreshed the snapshot through 895, so it now holds the
    // table. The role db still builds no writer function (access.json keeps
    // only private and policy-referenced ones), so the migration is replayed
    // whenever the function is missing, on top of a dropped snapshot table.
    const { rows: [{ fn }] } = await db.pg.query(`select to_regprocedure('public.record_glofox_plan_purchases(jsonb)') as fn`)
    if (!fn) {
      await db.pg['exec']('DROP TABLE IF EXISTS public.glofox_plan_purchases CASCADE')
      // The snapshot's tables carry no keys; the migration's foreign keys need
      // them (an earlier block may already have keyed locations).
      await db.pg['exec'](`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.locations'::regclass AND contype = 'p') THEN ALTER TABLE public.locations ADD PRIMARY KEY (id); END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.contacts'::regclass AND contype = 'p') THEN ALTER TABLE public.contacts ADD PRIMARY KEY (id); END IF;
        END $$;
      `)
      await db.pg['exec'](readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/892_glofox_plan_purchases.sql'), 'utf8'))
    }
    await db.pg.query(
      `insert into public.glofox_plan_purchases (id, location_id, glofox_member_id, user_membership_id, glofox_membership_id, source) values ($1, $2, 'm1', 'um1', 'cat1', 'sync')`,
      [ROW, A],
    )
  })
  // ownerA owns the studio the row belongs to: still refused.
  it.each(['master', 'ownerA', 'managerA', 'staffA', 'member'])('%s cannot select, insert, update or delete it, or call its writer', async (who) => {
    await refused(read(who, 'select 1 from public.glofox_plan_purchases limit 1'))
    for (const sql of WRITES) await refused(read(who, sql))
    await refused(read(who, FN_CALL))
  })
  it('a signed-out session cannot read it or call its writer either', async () => {
    await refused(db.asAnon((q) => q('select 1 from public.glofox_plan_purchases limit 1')))
    await refused(db.asAnon((q) => q(FN_CALL)))
  })
  it('the seeded row is still there', async () => {
    expect((await db.pg.query('select count(*)::int as n from public.glofox_plan_purchases')).rows[0].n).toBe(1)
  })
})

describe('Host hire fees are server-only (HIREFEE.1, mig 893)', () => {
  // The snapshot holds the table since HIREFEE.1 refreshed it; the migration
  // file is replayed only if a snapshot without it is ever used.
  const ROW = id(910)
  const EVENT = id(911)
  const HOST = id(912)
  const WRITES = [
    `insert into public.host_hire_fees (race_event_id, host_id, organization_id, amount_cents, charge_due_at) values ('${id(913)}', '${HOST}', '${ORG1}', 5000, now())`,
    `update public.host_hire_fees set status = 'waived' where id = '${ROW}'`,
    `delete from public.host_hire_fees where id = '${ROW}'`,
  ]
  beforeAll(async () => {
    if (!snapshot.relations.host_hire_fees) {
      // The snapshot's tables carry no keys; the migration's foreign keys need them.
      // Nor does it hold the trigger function the migration reuses (mig 001).
      await db.pg['exec'](`
        CREATE OR REPLACE FUNCTION public.update_updated_at() RETURNS trigger AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$ LANGUAGE plpgsql;
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.locations'::regclass AND contype = 'p') THEN ALTER TABLE public.locations ADD PRIMARY KEY (id); END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.race_events'::regclass AND contype = 'p') THEN ALTER TABLE public.race_events ADD PRIMARY KEY (id); END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.event_hosts'::regclass AND contype = 'p') THEN ALTER TABLE public.event_hosts ADD PRIMARY KEY (id); END IF;
        END $$;
      `)
      await db.pg['exec'](readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/893_host_hire_fees.sql'), 'utf8'))
    }
    await db.pg.query(`insert into public.event_hosts (id) values ($1)`, [HOST])
    await db.pg.query(`insert into public.race_events (id) values ($1)`, [EVENT])
    await db.pg.query(`insert into public.race_events (id) values ($1)`, [id(913)])
    await db.pg.query(
      `insert into public.host_hire_fees (id, race_event_id, host_id, organization_id, amount_cents, charge_due_at) values ($1, $2, $3, $4, 5000, now())`,
      [ROW, EVENT, HOST, ORG1],
    )
  })
  // ownerA owns the studio the event is at: still refused.
  it.each(['master', 'ownerA', 'managerA', 'staffA', 'member'])('%s cannot select, insert, update or delete it', async (who) => {
    await refused(read(who, 'select 1 from public.host_hire_fees limit 1'))
    for (const sql of WRITES) await refused(read(who, sql))
  })
  it('a signed-out session cannot read it either', async () => {
    await refused(db.asAnon((q) => q('select 1 from public.host_hire_fees limit 1')))
  })
  it('the seeded row is still there', async () => {
    expect((await db.pg.query('select count(*)::int as n from public.host_hire_fees')).rows[0].n).toBe(1)
  })
})

describe('Event hosts are server-only (HIREFEE.2, mig 899)', () => {
  // The table holds the host's Stripe customer, saved card and consent.
  // Every read and write is a service-role route; mig 899 revokes the
  // Supabase default table grant from anon and authenticated.
  const HOST = id(920)
  const WRITES = [
    `insert into public.event_hosts (id) values ('${id(921)}')`,
    `update public.event_hosts set venue_hire_fee_cents = 1 where id = '${HOST}'`,
    `delete from public.event_hosts where id = '${HOST}'`,
  ]
  beforeAll(async () => {
    await db.pg.query(`insert into public.event_hosts (id) values ($1)`, [HOST])
  })
  it.each(['master', 'ownerA', 'managerA', 'staffA', 'member', 'stranger'])('%s cannot select, insert, update or delete it', async (who) => {
    await refused(read(who, 'select 1 from public.event_hosts limit 1'))
    for (const sql of WRITES) await refused(read(who, sql))
  })
  it('a signed-out session cannot read or write it either', async () => {
    await refused(db.asAnon((q) => q('select 1 from public.event_hosts limit 1')))
    for (const sql of WRITES) await refused(db.asAnon((q) => q(sql)))
  })
  it('the seeded row is still there', async () => {
    expect((await db.pg.query('select count(*)::int as n from public.event_hosts where id = $1', [HOST])).rows[0].n).toBe(1)
  })
})

// Migrations 901 and 902 are written before they are applied. Until the
// captured rules (supabase/schema/access.json) hold one, its file is replayed
// here, twice (a second run must change nothing), so the sessions below meet
// the tables exactly as it leaves them.
const migrationSql = (file) => readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations', file), 'utf8')
const replayMigration = async (file) => {
  await db.pg['exec'](migrationSql(file))
  await db.pg['exec'](migrationSql(file))
}
// The file's pre-check must stop it, with nothing changed, when the table
// carries a policy the file was not written against.
const abortsOnStrayPolicy = async (file, table, cmd) => {
  await db.pg['exec'](`CREATE POLICY stray ON public.${table} FOR ${cmd} TO authenticated USING (true)`)
  try {
    await expect(db.pg['exec'](migrationSql(file))).rejects.toThrow(new RegExp(`mig ${file.slice(0, 3)}: .*stray`))
  } finally {
    await db.pg['exec'](`ROLLBACK; DROP POLICY stray ON public.${table}`)
  }
}

describe('contracts are read-only for client sessions (mig 901)', () => {
  // A contract is frozen when it is issued, and its status moves only through
  // the service-role routes (view, sign, decline, revoke, discard). The person
  // a contract is issued to reads it and writes nothing, and neither does an
  // owner or a master from their own session.
  const K = { issued: id(930), revoked: id(931), otherOrg: id(932) }
  const row = (over) => ({ organization_id: ORG1, location_id: A, profile_id: U.staffA, issued_by: U.ownerA, issuer_signature: 'Test Owner', body_rendered: 'original', variables_data: { role: 'Coach' }, ...over })
  const ids = (rows) => rows.map((r) => r.id).sort()
  beforeAll(async () => {
    const captured = !access.table_grants.some(([table, grantee, priv]) => table === 'contracts' && grantee === 'authenticated' && priv !== 'SELECT')
    if (!captured) await replayMigration('901_contracts_client_writes_off.sql')
    await db.seed('contracts', [
      row({ id: K.issued, status: 'issued' }),
      row({ id: K.revoked, status: 'revoked', revoked_at: '2026-11-01T00:00:00Z', revoked_by: U.ownerA }),
      row({ id: K.otherOrg, organization_id: ORG2, location_id: C, profile_id: U.inactiveA, status: 'issued' }),
    ])
  })
  it('the read is unchanged: the recipient their own, an owner their organisation\'s, a master all', async () => {
    expect(ids(await read('staffA', 'select id from public.contracts'))).toEqual([K.issued, K.revoked])
    expect(ids(await read('ownerA', 'select id from public.contracts'))).toEqual([K.issued, K.revoked])
    expect(ids(await read('master', 'select id from public.contracts'))).toEqual([K.issued, K.revoked, K.otherOrg])
    expect(ids(await read('inactiveA', 'select id from public.contracts'))).toEqual([K.otherOrg])
    for (const who of ['managerA', 'staffB', 'member', 'stranger']) {
      expect(await read(who, 'select id from public.contracts')).toEqual([])
    }
  })
  it('the recipient cannot change the text, the variables or the issuer\'s signature of their own contract', async () => {
    await refused(read('staffA', `update public.contracts set body_rendered = 'changed', variables_data = '{}'::jsonb where id = '${K.issued}' returning id`))
    await refused(read('staffA', `update public.contracts set issuer_signature = 'Someone Else' where id = '${K.issued}' returning id`))
  })
  it('the recipient cannot move a status: not a revoked contract back to issued, not straight to signed', async () => {
    await refused(read('staffA', `update public.contracts set status = 'issued', revoked_at = null where id = '${K.revoked}' returning id`))
    await refused(read('staffA', `update public.contracts set status = 'signed', signed_at = now() where id = '${K.issued}' returning id`))
  })
  it('a deactivated recipient cannot write their own contract either', async () => {
    await refused(read('inactiveA', `update public.contracts set body_rendered = 'changed' where id = '${K.otherOrg}' returning id`))
  })
  it.each(['master', 'ownerA', 'staffA', 'member'])('%s cannot insert, update or delete a contract', async (who) => {
    await refused(read(who, `insert into public.contracts (id, organization_id, profile_id, issued_by, status, body_rendered) values ('${id(939)}', '${ORG1}', '${U.staffA}', '${U.ownerA}', 'signed', 'x')`))
    await refused(read(who, `update public.contracts set status = 'signed' where id = '${K.issued}'`))
    await refused(read(who, `delete from public.contracts where id = '${K.issued}'`))
  })
  it('a signed-out session reads and writes nothing', async () => {
    await refused(db.asAnon((q) => q('select 1 from public.contracts limit 1')))
    await refused(db.asAnon((q) => q(`update public.contracts set body_rendered = 'changed'`)))
  })
  it('the seeded contracts are as they were issued', async () => {
    const { rows } = await db.pg.query('select id, status, body_rendered, issuer_signature from public.contracts order by id')
    expect(rows).toEqual([
      { id: K.issued, status: 'issued', body_rendered: 'original', issuer_signature: 'Test Owner' },
      { id: K.revoked, status: 'revoked', body_rendered: 'original', issuer_signature: 'Test Owner' },
      { id: K.otherOrg, status: 'issued', body_rendered: 'original', issuer_signature: 'Test Owner' },
    ])
  })
  it('the migration refuses to run against a policy it does not know', async () => {
    await abortsOnStrayPolicy('901_contracts_client_writes_off.sql', 'contracts', 'UPDATE')
    await refused(read('staffA', `update public.contracts set body_rendered = 'changed' where id = '${K.issued}'`))
  })
})

describe('copies of contact data are read on the Contacts permission (mig 902)', () => {
  // contacts_select admits a staff session only at studios where it holds
  // Contacts (mig 690). Import batches and their rows, class bookings and
  // Glofox invoices hold names, emails and phones of the same people, so their
  // direct read follows the same rule. No client session writes any of them.
  const TABLES = { contact_imports: R(940), class_bookings: R(960), glofox_invoices: R(970) }
  const IMPORT_ROW = R(950)
  const PERSON = { name: 'Made Up', email: 'made.up@example.test', phone: '0000000000' }
  const SENSITIVE = {
    contact_imports: 'payload',
    contact_import_rows: 'raw_row, before_snapshot',
    class_bookings: 'member_name, raw',
    glofox_invoices: 'raw_payload',
  }
  const mapOf = (table) => (table === 'contact_import_rows' ? IMPORT_ROW : TABLES[table])
  // Each policy keeps its earlier test beside the new one, so nobody reads
  // more than before: glofox_invoices never had a master branch.
  const READERS = (table) => (table === 'glofox_invoices' ? { ...ANY_MEMBER, master: '' } : ANY_MEMBER)
  beforeAll(async () => {
    const captured = access.policies.some(([table, , , , , qual]) => table === 'class_bookings' && /auth_contact_read_location_ids/.test(qual || ''))
    if (!captured) await replayMigration('902_contact_copies_read_needs_contacts_permission.sql')
    await db.seed('profiles', [{ id: U.noContactsA, role: 'staff', active: true, deleted_at: null, employment_type: 'fte', full_name: 'Test Person' }])
    await db.seed('profile_locations', [{ profile_id: U.noContactsA, location_id: A, role: 'staff', permissions: { contacts: false, mobile: { contacts: false } } }])
    const at = (ids) => [[ids.a, A], [ids.b, B], [ids.c, C]]
    await db.seed('contact_imports', at(TABLES.contact_imports).map(([rowId, location_id]) => ({ id: rowId, location_id, status: 'pending', payload: { rows: [PERSON] } })))
    await db.seed('contact_import_rows', ['a', 'b', 'c'].map((k) => ({ id: IMPORT_ROW[k], import_id: TABLES.contact_imports[k], row_number: 1, action: 'updated', raw_row: PERSON, before_snapshot: PERSON })))
    await db.seed('class_bookings', at(TABLES.class_bookings).map(([rowId, location_id]) => ({ id: rowId, location_id, member_name: PERSON.name, raw: PERSON })))
    await db.seed('glofox_invoices', at(TABLES.glofox_invoices).map(([rowId, location_id]) => ({ id: rowId, location_id, raw_payload: PERSON })))
  })
  it('the control: a staff member with Contacts switched off reads no contact, and is still a member of the studio', async () => {
    expect(await read('noContactsA', 'select id from public.contacts')).toEqual([])
    expect(letters(await read('noContactsA', 'select id from public.class_occurrences'), R(BASE.class_occurrences))).toBe('a')
  })
  describe.each(Object.keys(SENSITIVE))('%s', (table) => {
    it('a staff member with Contacts switched off reads nothing from it', async () => {
      expect(await read('noContactsA', `select id, ${SENSITIVE[table]} from public.${table}`)).toEqual([])
    })
    it.each(Object.entries(READERS(table)))('%s reads "%s", as before the change', async (who, want) => {
      expect(letters(await read(who, `select id from public.${table}`), mapOf(table))).toBe(want)
    })
    it('no signed-in session changes a row, and a signed-out one is refused', async () => {
      for (const who of ['master', 'ownerA', 'staffA']) {
        expect(await read(who, `update public.${table} set id = id returning id`)).toEqual([])
        expect(await read(who, `delete from public.${table} returning id`)).toEqual([])
      }
      await refused(db.asAnon((q) => q(`select 1 from public.${table} limit 1`)))
    })
  })
  it('the migration refuses to run while a second read policy would keep the old read open', async () => {
    await abortsOnStrayPolicy('902_contact_copies_read_needs_contacts_permission.sql', 'class_bookings', 'SELECT')
    expect(await read('noContactsA', 'select id from public.class_bookings')).toEqual([])
  })
})

describe('incentive plans are server-only (INCPLAN.1, mig 917)', () => {
  // Like mig 889: until a refreshed snapshot holds the four tables, the migration
  // file itself is replayed so the sessions below meet the tables as it leaves them.
  const TABLES = ['incentive_plans', 'incentive_plan_versions', 'incentive_inputs', 'incentive_month_results']
  const PLAN = id(900)
  const WRITES = {
    incentive_plans: [
      `insert into public.incentive_plans (organization_id, profile_id, location_ids, role_label, starts_on) values ('${ORG1}', '${U.staffA}', '{${A}}', 'Role', '2026-01-01')`,
      `update public.incentive_plans set role_label = 'Other' where id = '${PLAN}'`,
      `delete from public.incentive_plans where id = '${PLAN}'`,
    ],
    incentive_plan_versions: [
      `insert into public.incentive_plan_versions (plan_id, effective_from, terms) values ('${PLAN}', '2026-02-01', '{}')`,
      `update public.incentive_plan_versions set terms = '{"a":1}' where plan_id = '${PLAN}'`,
      `delete from public.incentive_plan_versions where plan_id = '${PLAN}'`,
    ],
    incentive_inputs: [
      `insert into public.incentive_inputs (plan_id, kind, period, value, entered_by) values ('${PLAN}', 'k', '2026-01', '1', '${U.staffA}')`,
      `update public.incentive_inputs set reason = 'x' where plan_id = '${PLAN}'`,
      `delete from public.incentive_inputs where plan_id = '${PLAN}'`,
    ],
    incentive_month_results: [
      `insert into public.incentive_month_results (plan_id, month, figures) values ('${PLAN}', '2026-02-01', '{}')`,
      `update public.incentive_month_results set tier = 2 where plan_id = '${PLAN}'`,
      `delete from public.incentive_month_results where plan_id = '${PLAN}'`,
    ],
  }
  beforeAll(async () => {
    if (!TABLES.every((t) => snapshot.relations[t])) {
      // The snapshot's tables carry no keys; the migration's foreign keys need
      // them. Add each only when an earlier replay has not already.
      await db.pg['exec'](`
        DO $$ DECLARE t text; BEGIN
          FOREACH t IN ARRAY ARRAY['organizations', 'locations', 'profiles', 'contacts'] LOOP
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = ('public.' || t)::regclass AND contype = 'p') THEN
              EXECUTE format('ALTER TABLE public.%I ADD PRIMARY KEY (id)', t);
            END IF;
          END LOOP;
        END $$;
        CREATE OR REPLACE FUNCTION private.log_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ begin return coalesce(NEW, OLD); end $$;
      `)
      await db.pg['exec'](readFileSync(path.resolve(import.meta.dirname, '../supabase/migrations/917_incentive_plans.sql'), 'utf8'))
    }
    await db.seed('incentive_plans', [{ id: PLAN, organization_id: ORG1, profile_id: U.staffA, location_ids: [A], role_label: 'Role', starts_on: '2026-01-01' }])
    await db.seed('incentive_plan_versions', [{ plan_id: PLAN, effective_from: '2026-01-01', terms: {} }])
    await db.seed('incentive_inputs', [{ plan_id: PLAN, kind: 'k', period: '2026-01', value: 1, entered_by: U.staffA }])
    await db.seed('incentive_month_results', [{ plan_id: PLAN, month: '2026-01-01', figures: {} }])
  })
  describe.each(TABLES)('%s', (table) => {
    it.each(['master', 'ownerA', 'managerA', 'staffA', 'member'])('%s cannot select, insert, update or delete it', async (who) => {
      await refused(read(who, `select 1 from public.${table} limit 1`))
      for (const sql of WRITES[table]) await refused(read(who, sql))
    })
    it('a signed-out session cannot read it either', async () => {
      await refused(db.asAnon((q) => q(`select 1 from public.${table} limit 1`)))
    })
    it('the seeded row is still there', async () => {
      expect((await db.pg.query(`select count(*)::int as n from public.${table}`)).rows[0].n).toBe(1)
    })
  })
})

describe('signed out', () => {
  it.each(['contacts', 'deals', 'notes', 'activities', 'bookings', 'whatsapp_messages', 'whatsapp_conversations', 'shift_blocks', 'shift_assignments', 'rosters', 'time_off_requests'])('%s is refused', async (table) => {
    await refused(db.asAnon((q) => q(`select 1 from public.${table} limit 1`)))
  })
})
