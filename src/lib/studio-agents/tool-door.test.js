// MCPAGENT.2 — the scheduled-agent door's own guarantees, independent of any
// one tool: the studio is the agent's, the kind's list is the whole menu,
// writes, pay and person-only tools are refused, every email leaves masked,
// and every call ends in one log row that carries no argument and no result.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { buildAgentUser } from './agent-user'
import { MAX_TOOL_CALLS_PER_RUN } from './constants'

// What the fake tools saw and what they answer, shared with the mock below.
const fake = vi.hoisted(() => ({ ran: [], answers: {}, throws: {} }))

// The real logger, watched: a failed log insert and a failed tool must be logged.
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))

vi.mock('@/lib/agent-tools/index.js', async () => {
  const { z } = await import('zod')
  const { defineTool } = await import('@/lib/agent-tools/registry')
  const make = (name, extra = {}, shape = {}) => defineTool({
    name,
    title: `Fake ${name}`,
    description: `A fake tool called ${name}, for the door's tests.`,
    inputSchema: z.object({ studio_id: z.string().optional(), ...shape }),
    gate: () => true,
    run: async (input, ctx) => {
      fake.ran.push({ name, input, ctx })
      if (fake.throws[name]) throw fake.throws[name]
      return fake.answers[name] ?? { done: name }
    },
    ...extra,
  })
  return {
    TOOLS: Object.freeze([
      make('read_one', {}, { query: z.string().min(1) }),
      make('read_two'),
      make('write_one', { writes: true }),
      make('pay_one', { readsPay: true }),
      make('person_one', { needsPerson: true, writes: true }),
      // Managers only, judged by the role the agent holds at the studio.
      make('manager_one', { gate: (user, studioId) => user.rolesByLocation?.[studioId] === 'manager' }),
      make('off_list'),
    ]),
  }
})

const { createAgentDoor, maskEmailsForAgent, agentAccessOn } = await import('./tool-door.js')
const { logError } = await import('@/lib/log')

const ORG = '00000000-0000-4000-8000-0000000000a1'
const STUDIO = '00000000-0000-4000-8000-0000000000a2'
const OTHER_STUDIO = '00000000-0000-4000-8000-0000000000a3'
const PROFILE = '00000000-0000-4000-8000-0000000000d1'
const AGENT = '00000000-0000-4000-8000-0000000000e1'
const RUN = '00000000-0000-4000-8000-0000000000f1'
const NOW = Date.parse('2026-12-01T09:00:00Z')

const agentRow = (over = {}) => ({
  id: AGENT, profile_id: PROFILE, organization_id: ORG, location_id: STUDIO, name: 'Test Studio Agent', role: 'manager',
  permissions: {}, may_read_pay: false, daily_spend_cap_cents: 200, enabled: true, removed_at: null, ...over,
})
function agentUser(over = {}) {
  return buildAgentUser({
    agent: agentRow(over),
    profile: { id: PROFILE, full_name: 'Test Studio Agent', deleted_at: null, is_service_account: true },
    studio: { id: STUDIO, name: 'Test Studio', organization_id: ORG, active: true, timezone: 'Europe/London', features: {} },
    organization: { id: ORG, name: 'Test Org', slug: 'test-org', active: true },
  })
}

const ALL = ['read_one', 'read_two', 'write_one', 'pay_one', 'person_one', 'manager_one']
const kind = (over = {}) => ({ key: 'test_kind', tools: ALL, allowWrites: false, ...over })

// The log table (mig 889) is not in the schema snapshot until the migration is
// applied, so the checked fake cannot hold it yet. Every other table still
// goes through createFakeDb; the log's writes are recorded here.
function makeDb({ logError: logFailure = null, logThrows = false } = {}) {
  const inner = createFakeDb({ tables: {} })
  const logged = []
  const touched = []
  return {
    logged,
    touched,
    from(table) {
      touched.push(table)
      if (table !== 'agent_tool_calls') return inner.from(table)
      return {
        insert(row) {
          if (logThrows) throw new Error('network down')
          logged.push(row)
          return Promise.resolve({ data: null, error: logFailure })
        },
      }
    },
  }
}

function door({ user = agentUser(), kindOver = {}, db = makeDb() } = {}) {
  return { db, door: createAgentDoor({ db, user, agent: agentRow(), kind: kind(kindOver), runId: RUN, nowMs: NOW }) }
}

beforeEach(() => {
  fake.ran.length = 0
  fake.answers = {}
  fake.throws = {}
  logError.mockClear()
})

describe('definitions', () => {
  it('lists only the kind\'s tools, in the kind\'s order, without studio_id', () => {
    const { door: d } = door({ kindOver: { tools: ['read_two', 'read_one'] } })
    const defs = d.definitions()
    expect(defs.map((t) => t.name)).toEqual(['read_two', 'read_one'])
    for (const def of defs) {
      expect(Object.keys(def).sort()).toEqual(['description', 'input_schema', 'name'])
      expect(def.input_schema.type).toBe('object')
      expect(def.input_schema.properties?.studio_id).toBeUndefined()
      expect(def.input_schema.required || []).not.toContain('studio_id')
      expect(def.input_schema.$schema).toBeUndefined()
    }
    expect(defs[1].input_schema.properties.query).toBeDefined()
    expect(defs[1].input_schema.required).toEqual(['query'])
  })

  it('leaves out a tool the door would always refuse for this agent', () => {
    expect(door().door.definitions().map((t) => t.name)).toEqual(['read_one', 'read_two', 'manager_one'])
    expect(door({ kindOver: { allowWrites: true } }).door.definitions().map((t) => t.name))
      .toEqual(['read_one', 'read_two', 'write_one', 'manager_one'])
    expect(door({ user: agentUser({ may_read_pay: true }) }).door.definitions().map((t) => t.name))
      .toEqual(['read_one', 'read_two', 'pay_one', 'manager_one'])
  })

  it('skips a name on the kind\'s list that is not in the registry', () => {
    const { door: d } = door({ kindOver: { tools: ['nowhere', 'read_two'] } })
    expect(d.definitions().map((t) => t.name)).toEqual(['read_two'])
  })
})

describe('call: the studio is the agent\'s own', () => {
  it('never lets a studio_id in the input reach the tool, and runs at the agent\'s studio', async () => {
    const { door: d } = door()
    const res = await d.call('read_one', { studio_id: OTHER_STUDIO, query: 'hello' })
    expect(res).toEqual({ ok: true, data: { done: 'read_one' } })
    expect(fake.ran).toHaveLength(1)
    const { input, ctx } = fake.ran[0]
    expect(input).toEqual({ query: 'hello' })
    expect('studio_id' in input).toBe(false)
    expect(ctx.studio.id).toBe(STUDIO)
    expect(ctx.readableStudioIds).toEqual([STUDIO])
    expect(ctx.enabledOrgIds).toEqual([ORG])
    expect(ctx.nowMs).toBe(NOW)
    expect(ctx.user.isServiceAccount).toBe(true)
  })

  it('treats a missing or non-object input as no input', async () => {
    const { door: d } = door()
    expect((await d.call('read_two')).ok).toBe(true)
    expect((await d.call('read_two', 'studio_id')).ok).toBe(true)
    expect(fake.ran.map((r) => r.input)).toEqual([{}, {}])
  })

  it('refuses to be built for a person, or without a studio', () => {
    const person = { ...agentUser(), isServiceAccount: false }
    expect(() => createAgentDoor({ db: makeDb(), user: person, agent: agentRow(), kind: kind(), runId: RUN })).toThrow(TypeError)
    const nowhere = { ...agentUser(), activeLocation: null }
    expect(() => createAgentDoor({ db: makeDb(), user: nowhere, agent: agentRow(), kind: kind(), runId: RUN })).toThrow(TypeError)
    expect(() => createAgentDoor({ db: makeDb(), user: agentUser(), agent: agentRow(), kind: kind(), runId: '' })).toThrow(TypeError)
  })
})

describe('call: refusals', () => {
  async function refused(name, opts, input) {
    const { door: d, db } = door(opts)
    const res = await d.call(name, input)
    expect(res.ok).toBe(false)
    expect(typeof res.message).toBe('string')
    expect(res.message.length).toBeGreaterThan(10)
    expect(res.message).not.toContain('—')
    return { res, db }
  }

  it('tool_not_allowed: a registry tool that is not on the kind\'s list', async () => {
    const { res } = await refused('off_list')
    expect(res.code).toBe('tool_not_allowed')
    expect(fake.ran).toHaveLength(0)
  })

  it('tool_not_allowed: a name that is no tool at all', async () => {
    expect((await refused('drop_everything')).res.code).toBe('tool_not_allowed')
    expect((await refused(undefined)).res.code).toBe('tool_not_allowed')
    expect((await refused('nowhere', { kindOver: { tools: ['nowhere'] } })).res.code).toBe('tool_not_allowed')
  })

  it('writes_not_allowed: a writing tool in a read-only kind', async () => {
    expect((await refused('write_one')).res.code).toBe('writes_not_allowed')
    expect(fake.ran).toHaveLength(0)
    const { door: d } = door({ kindOver: { allowWrites: true } })
    expect((await d.call('write_one', {})).ok).toBe(true)
  })

  it('pay_not_allowed: a pay tool for an agent that may not read pay', async () => {
    expect((await refused('pay_one')).res.code).toBe('pay_not_allowed')
    expect(fake.ran).toHaveLength(0)
    const { door: d } = door({ user: agentUser({ may_read_pay: true }) })
    expect((await d.call('pay_one', {})).ok).toBe(true)
  })

  it('needs_person: a tool that acts in the caller\'s own name, even where writes are allowed', async () => {
    expect((await refused('person_one', { kindOver: { allowWrites: true } })).res.code).toBe('needs_person')
    // In a read-only kind the write refusal comes first.
    expect((await refused('person_one')).res.code).toBe('writes_not_allowed')
    expect(fake.ran).toHaveLength(0)
  })

  it('forbidden: the tool\'s own gate still decides, for a staff-role agent', async () => {
    const { res } = await refused('manager_one', { user: agentUser({ role: 'staff' }) })
    expect(res.code).toBe('forbidden')
    expect(fake.ran).toHaveLength(0)
    expect((await door().door.call('manager_one', {})).ok).toBe(true)
  })

  it('invalid_input: the tool\'s full schema still runs', async () => {
    const { res } = await refused('read_one', {}, { query: '' })
    expect(res.code).toBe('invalid_input')
    expect(fake.ran).toHaveLength(0)
  })

  it('tool_failed: a tool that throws is a failed call, not a throw', async () => {
    fake.throws.read_two = new Error('relation exploded: secret detail')
    const { res } = await refused('read_two')
    expect(res.code).toBe('tool_failed')
    expect(res.message).not.toContain('secret detail')
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('call_limit: the call after the last allowed one is refused, and still logged', async () => {
    const { door: d, db } = door()
    for (let i = 0; i < MAX_TOOL_CALLS_PER_RUN; i += 1) {
      expect((await d.call('read_two', {})).ok, `call ${i + 1}`).toBe(true)
    }
    expect(d.callCount()).toBe(MAX_TOOL_CALLS_PER_RUN)
    const res = await d.call('read_two', {})
    expect(res.ok).toBe(false)
    expect(res.code).toBe('call_limit')
    expect(res.message).toContain(String(MAX_TOOL_CALLS_PER_RUN))
    expect(fake.ran).toHaveLength(MAX_TOOL_CALLS_PER_RUN)
    expect(db.logged).toHaveLength(MAX_TOOL_CALLS_PER_RUN + 1)
    expect(db.logged.at(-1)).toMatchObject({ tool: 'read_two', ok: false, error_code: 'call_limit' })
    // The limit comes before every other check.
    expect((await d.call('off_list', {})).code).toBe('call_limit')
  })

  it('counts a refused call towards the limit', async () => {
    const { door: d } = door()
    await d.call('off_list', {})
    await d.call('write_one', {})
    expect(d.callCount()).toBe(2)
  })
})

describe('call: the log', () => {
  it('writes one row per call, refused or not, with no argument and no result in it', async () => {
    fake.answers.read_one = { contacts: [{ name: 'Sam Example', email: 'sam@example.com' }] }
    const { door: d, db } = door()
    await d.call('read_one', { query: 'a very private search' })
    await d.call('off_list', { query: 'x' })
    await d.call('read_one', { query: '' })
    expect(db.logged).toHaveLength(3)
    for (const row of db.logged) {
      expect(Object.keys(row).sort()).toEqual(['duration_ms', 'error_code', 'ok', 'run_id', 'tool'])
      expect(row.run_id).toBe(RUN)
      expect(Number.isInteger(row.duration_ms)).toBe(true)
      expect(row.duration_ms).toBeGreaterThanOrEqual(0)
    }
    expect(db.logged.map((r) => [r.tool, r.ok, r.error_code])).toEqual([
      ['read_one', true, null],
      ['off_list', false, 'tool_not_allowed'],
      ['read_one', false, 'invalid_input'],
    ])
    const text = JSON.stringify(db.logged)
    expect(text).not.toContain('private search')
    expect(text).not.toContain('Sam Example')
    expect(text).not.toContain('example.com')
    // The door writes its own log and nothing else.
    expect(new Set(db.touched)).toEqual(new Set(['agent_tool_calls']))
  })

  it('bounds the tool name it stores for a name that is no tool', async () => {
    const { door: d, db } = door()
    await d.call('x'.repeat(500), {})
    await d.call({ not: 'a name' }, {})
    expect(db.logged[0].tool.length).toBeLessThanOrEqual(100)
    expect(db.logged[1].tool).toBe('(unknown)')
  })

  it('a log insert that fails does not change the call\'s result', async () => {
    const failing = makeDb({ logError: { message: 'insert refused', code: '42501' } })
    expect(await door({ db: failing }).door.call('read_two', {})).toEqual({ ok: true, data: { done: 'read_two' } })
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError.mock.calls[0][0]).toBe('studio-agents')
    expect(logError.mock.calls[0][2]).toMatchObject({ runId: RUN, agentId: AGENT, tool: 'read_two' })
    const throwing = makeDb({ logThrows: true })
    expect(await door({ db: throwing }).door.call('read_two', {})).toEqual({ ok: true, data: { done: 'read_two' } })
    expect(logError).toHaveBeenCalledTimes(2)
    expect((await door({ db: throwing }).door.call('off_list', {})).code).toBe('tool_not_allowed')
  })
})

describe('email masking', () => {
  it('masks every email in a tool result before the agent sees it', async () => {
    fake.answers.read_two = {
      contacts: [{ id: 'c1', name: 'Sam Example', email: 'sam@example.com', nested: { to_email: 'pat@example.org' } }],
      campaign: { from_email: 'studio@example.com', reply_to: 'front.desk@example.com', subject: 'Write to sam@example.com' },
    }
    const res = await door().door.call('read_two', {})
    expect(res.data).toEqual({
      contacts: [{ id: 'c1', name: 'Sam Example', email: 'sa•••@example.com', nested: { to_email: 'pa•••@example.org' } }],
      campaign: { from_email: 'st•••@example.com', reply_to: 'fr•••@example.com', subject: 'Write to sam@example.com' },
    })
  })

  it('maskEmailsForAgent walks arrays and objects, copies, and changes nothing else', () => {
    const when = new Date(0)
    const input = {
      email: 'richard@example.com',
      emails: ['kept@example.com'],
      rows: [[{ reply_to: 'a@example.com' }], null, 3, 'text'],
      count: 0,
      flag: false,
      nothing: null,
      when,
      // Not strings: left exactly as they are.
      to_email: null,
      from_email: 7,
      Email: 'case@example.com',
    }
    const frozen = JSON.stringify(input)
    const out = maskEmailsForAgent(input)
    expect(out).toEqual({
      email: 'ri•••@example.com',
      emails: ['kept@example.com'],
      rows: [[{ reply_to: '•••@example.com' }], null, 3, 'text'],
      count: 0,
      flag: false,
      nothing: null,
      when,
      to_email: null,
      from_email: 7,
      Email: 'case@example.com',
    })
    expect(JSON.stringify(input)).toBe(frozen)
    expect(out).not.toBe(input)
    expect(out.rows).not.toBe(input.rows)
    expect(out.rows[0][0]).not.toBe(input.rows[0][0])
  })

  it('never passes through a string under an email key that is not an address', () => {
    expect(maskEmailsForAgent({ email: 'not an address' })).toEqual({ email: null })
    expect(maskEmailsForAgent({ email: 'ri•••@example.com' })).toEqual({ email: 'ri•••@example.com' })
  })

  it('answers a bare value as it is', () => {
    expect(maskEmailsForAgent(null)).toBeNull()
    expect(maskEmailsForAgent(undefined)).toBeUndefined()
    expect(maskEmailsForAgent('sam@example.com')).toBe('sam@example.com')
    expect(maskEmailsForAgent(4)).toBe(4)
  })
})

describe('agentAccessOn', () => {
  it('is true only when the organisation\'s switch is on', async () => {
    const on = createFakeDb({ tables: { org_settings: [{ organization_id: ORG, mcp_enabled: true }] } })
    expect(await agentAccessOn(on, ORG)).toBe(true)
    const off = createFakeDb({ tables: { org_settings: [{ organization_id: ORG, mcp_enabled: false }] } })
    expect(await agentAccessOn(off, ORG)).toBe(false)
    // No settings row yet is off, and another organisation's switch is not this one's.
    expect(await agentAccessOn(createFakeDb({ tables: { org_settings: [] } }), ORG)).toBe(false)
    const other = createFakeDb({ tables: { org_settings: [{ organization_id: '00000000-0000-4000-8000-0000000000b1', mcp_enabled: true }] } })
    expect(await agentAccessOn(other, ORG)).toBe(false)
  })

  it('throws when the switch cannot be read: unread is not off', async () => {
    const db = createFakeDb({ tables: { org_settings: [] }, errors: { org_settings: { select: { message: 'boom' } } } })
    await expect(agentAccessOn(db, ORG)).rejects.toThrow(/boom/)
  })

  it('throws without an organisation', async () => {
    await expect(agentAccessOn(createFakeDb({ tables: { org_settings: [] } }), null)).rejects.toThrow()
  })
})
