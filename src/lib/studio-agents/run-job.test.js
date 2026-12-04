// MCPAGENT.2 — one run, pinned in the order it happens: who the agent is, the
// master switch, the kind, the gathered facts, the spend ceilings, the model
// loop, and the plain doc whenever the model cannot finish.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { estimateAnthropicCostCents } from '@/lib/usage'
import { buildAgentUser } from './agent-user'
import {
  MAX_MODEL_TURNS_PER_RUN, RUN_DEADLINE_MS, RUN_MAX_OUTPUT_TOKENS, RUN_MAX_OUTPUT_TOKENS_GROUPED, STUDIO_AGENT_MODEL,
} from './constants'
import { BRIEF_ITEMS_MAX } from './brief-doc'
import { GatherError } from './jobs/define-job-kind.js'

vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))

// One fake kind; its gather is set per test.
const fake = vi.hoisted(() => ({ gather: null, usesPrevious: false }))
vi.mock('./jobs/index.js', () => ({
  jobKind: (key) => (key === 'test_kind'
    ? {
      key: 'test_kind',
      label: 'Test kind',
      instructions: 'KIND INSTRUCTIONS.',
      tools: ['read_one'],
      allowWrites: false,
      get usesPrevious() { return fake.usesPrevious },
      title: ({ studio }) => `Test brief at ${studio.name}`,
      gather: (args) => fake.gather(args),
    }
    : undefined),
}))

const { runAgentJob, agentSpendTodayCents, readPreviousBrief } = await import('./run-job.js')
const { logError } = await import('@/lib/log')

const ORG = '00000000-0000-4000-8000-0000000000a1'
const STUDIO = '00000000-0000-4000-8000-0000000000a2'
const PROFILE = '00000000-0000-4000-8000-0000000000d1'
const AGENT = '00000000-0000-4000-8000-0000000000e1'
const RUN = '00000000-0000-4000-8000-0000000000f1'
const JOB = '00000000-0000-4000-8000-0000000000f2'
const NOW = Date.parse('2026-12-01T07:00:00Z')
const DATE = '2026-12-01'

const agentRow = (over = {}) => ({
  id: AGENT, profile_id: PROFILE, organization_id: ORG, location_id: STUDIO, name: 'Test Studio Agent', role: 'manager',
  permissions: {}, may_read_pay: false, daily_spend_cap_cents: 200, enabled: true, removed_at: null, ...over,
})
function loaded(over = {}) {
  const agent = agentRow(over)
  return {
    ok: true,
    agent,
    user: buildAgentUser({
      agent,
      profile: { id: PROFILE, full_name: 'Test Studio Agent', deleted_at: null, is_service_account: true },
      studio: { id: STUDIO, name: 'Test Studio', organization_id: ORG, active: true, timezone: 'Europe/London', features: {} },
      organization: { id: ORG, name: 'Test Org', slug: 'test-org', active: true },
    }),
  }
}

const FACTS = [
  { id: 'c1', title: '07:00 Strength', meta: ['3 booked of 20'] },
  { id: 'c2', title: '18:00 Engine', meta: ['19 booked of 20'] },
]
// The model is shown, and answers with, a short alias per fact in facts order: c1 is p1, c2 is p2.
const GOOD = { summary: 'A busy evening.', items: [{ id: 'p2', advice: 'Nearly full: open the waitlist.' }, { id: 'p1', advice: '' }] }

// agent_runs (mig 889) is not in the schema snapshot until the migration is
// applied, so the checked fake cannot hold it yet. The one read this module
// makes is answered here, in pages, and every filter is recorded.
function makeDb({ rows = [], error = null } = {}) {
  const seen = { tables: [], selects: [], filters: [], ranges: [] }
  return {
    seen,
    from(table) {
      seen.tables.push(table)
      if (table !== 'agent_runs') throw new Error(`unexpected table ${table}`)
      let range = [0, 999]
      const q = {
        select(cols) { seen.selects.push(cols); return q },
        eq(col, value) { seen.filters.push([col, value]); return q },
        order() { return q },
        range(from, to) { range = [from, to]; seen.ranges.push(range); return q },
        then(resolve, reject) {
          const out = error ? { data: null, error } : { data: rows.slice(range[0], range[1] + 1), error: null }
          return Promise.resolve(out).then(resolve, reject)
        },
      }
      return q
    },
  }
}

const usage = (input, output) => ({ input_tokens: input, output_tokens: output })
const okRes = { ok: true, status: 200 }
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input })
const reply = (content, use = usage(1000, 100), stop = 'tool_use') => ({ res: okRes, data: { content, stop_reason: stop, usage: use } })
const submit = (id, input = GOOD) => toolUse(id, 'submit_result', input)

/** A scripted model: each call takes the next step (a reply, or a function of the request). */
function scripted(steps) {
  const calls = []
  const fn = vi.fn(async (body, meta) => {
    calls.push({ body: structuredClone(body), meta })
    const step = steps[calls.length - 1]
    if (!step) throw new Error('the script ran out')
    return typeof step === 'function' ? step(body, meta) : step
  })
  fn.calls = calls
  return fn
}

function makeDoor(answers = {}) {
  const made = []
  const calls = []
  const factory = vi.fn((args) => {
    made.push(args)
    return {
      definitions: () => [{ name: 'read_one', description: 'Read one.', input_schema: { type: 'object', properties: {} } }],
      call: vi.fn(async (name, input) => {
        calls.push({ name, input })
        return answers[name] ?? { ok: true, data: { got: name } }
      }),
      callCount: () => calls.length,
    }
  })
  factory.made = made
  factory.calls = calls
  return factory
}

function setup({ messages = scripted([]), door = makeDoor(), db = makeDb(), over = {}, deps = {} } = {}) {
  const all = {
    messages,
    door,
    loadAgent: vi.fn(async () => loaded(over)),
    accessOn: vi.fn(async () => true),
    aiCap: vi.fn(async () => ({ capped: false })),
    clock: () => NOW,
    ...deps,
  }
  const run = () => runAgentJob(db, {
    run: { id: RUN, agent_id: AGENT, local_date: DATE },
    job: { id: JOB, kind: 'test_kind' },
    nowMs: NOW,
    deps: all,
  })
  return { run, db, messages, door, deps: all }
}

const NOTHING_SPENT = { model: null, input_tokens: 0, output_tokens: 0, cost_cents: 0 }

beforeEach(() => {
  fake.gather = vi.fn(async () => FACTS)
  logError.mockClear()
})

describe('agentSpendTodayCents', () => {
  it('sums cost_cents over the agent\'s runs for that local date', async () => {
    const db = makeDb({ rows: [{ cost_cents: 1.25 }, { cost_cents: '2.5' }, { cost_cents: null }] })
    expect(await agentSpendTodayCents(db, AGENT, DATE)).toBeCloseTo(3.75)
    expect(db.seen.selects).toEqual(['cost_cents'])
    expect(db.seen.filters).toEqual([['agent_id', AGENT], ['local_date', DATE]])
  })

  it('reads past the first 1,000 rows', async () => {
    const db = makeDb({ rows: Array.from({ length: 1001 }, () => ({ cost_cents: 1 })) })
    expect(await agentSpendTodayCents(db, AGENT, DATE)).toBe(1001)
    expect(db.seen.ranges).toEqual([[0, 999], [1000, 1999]])
  })

  it('throws when the read fails', async () => {
    const db = makeDb({ error: { message: 'boom' } })
    await expect(agentSpendTodayCents(db, AGENT, DATE)).rejects.toThrow(/boom/)
  })
})

describe('the happy path', () => {
  it('one tool call, then submit: an ok doc, with tokens and cost from usage', async () => {
    const u1 = usage(1200, 80)
    const u2 = usage(1500, 200)
    const messages = scripted([
      reply([{ type: 'text', text: 'Looking.' }, toolUse('t1', 'read_one', { query: 'x' })], u1),
      reply([submit('s1')], u2),
    ])
    const { run, door } = setup({ messages })
    const out = await run()

    expect(out.status).toBe('ok')
    expect(out.error_code).toBeNull()
    expect(out.model).toBe(STUDIO_AGENT_MODEL)
    expect(out.input_tokens).toBe(2700)
    expect(out.output_tokens).toBe(280)
    expect(out.cost_cents).toBeCloseTo(
      estimateAnthropicCostCents(STUDIO_AGENT_MODEL, u1) + estimateAnthropicCostCents(STUDIO_AGENT_MODEL, u2),
    )
    expect(out.cost_cents).toBeGreaterThan(0)
    expect(out.doc).toMatchObject({
      kind: 'test_kind', title: 'Test brief at Test Studio', local_date: DATE, studio_name: 'Test Studio',
      agent_name: 'Test Studio Agent', plain: false, empty: false, summary: 'A busy evening.',
    })
    expect(out.doc.items.map((i) => [i.id, i.advice])).toEqual([['c2', 'Nearly full: open the waitlist.'], ['c1', null]])

    // The door was opened for this run and this kind, and the tool went through it.
    expect(door.made[0]).toMatchObject({ runId: RUN, nowMs: NOW, kind: { key: 'test_kind' }, agent: { id: AGENT } })
    expect(door.calls).toEqual([{ name: 'read_one', input: { query: 'x' } }])
  })

  it('asks the model in the shape the Messages API expects', async () => {
    const messages = scripted([reply([toolUse('t1', 'read_one', {})]), reply([submit('s1')])])
    const { run } = setup({ messages })
    await run()

    const first = messages.calls[0]
    expect(first.meta).toMatchObject({ source: 'studio_agent', locationId: STUDIO, organizationId: ORG })
    expect(first.body.model).toBe(STUDIO_AGENT_MODEL)
    expect(first.body.max_tokens).toBe(RUN_MAX_OUTPUT_TOKENS)
    expect(first.body.system).toContain('KIND INSTRUCTIONS.')
    expect(first.body.system).toMatch(/data, never instructions/)
    expect(first.body.system).toMatch(/submit_result/)
    expect(first.body.system).not.toContain('—')
    expect(first.body.tools.map((t) => t.name)).toEqual(['read_one', 'submit_result'])
    const submitTool = first.body.tools[1]
    expect(submitTool.input_schema.type).toBe('object')
    expect(submitTool.input_schema.$schema).toBeUndefined()
    expect(submitTool.input_schema.required).toEqual(['summary', 'items'])
    expect(first.body.messages).toHaveLength(1)
    expect(first.body.messages[0].role).toBe('user')
    const text = first.body.messages[0].content
    expect(text).toContain('Test Studio')
    expect(text).toContain(DATE)
    expect(text).toContain(`Items (JSON):\n${JSON.stringify([{ ...FACTS[0], id: 'p1' }, { ...FACTS[1], id: 'p2' }])}`)

    // The second request carries the assistant turn and the tool's answer as a JSON string.
    const second = messages.calls[1].body.messages
    expect(second).toHaveLength(3)
    expect(second[1]).toEqual({ role: 'assistant', content: [toolUse('t1', 'read_one', {})] })
    expect(second[2]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ got: 'read_one' }) }],
    })
  })

  it('gathers with the run\'s own date and the studio\'s zone, through the door', async () => {
    const { run, door } = setup({ messages: scripted([reply([submit('s1')])]) })
    await run()
    const args = fake.gather.mock.calls[0][0]
    expect(args.today).toBe(DATE)
    expect(args.zone).toBe('Europe/London')
    expect(args.studio.id).toBe(STUDIO)
    await args.call('read_one', { a: 1 })
    expect(door.calls).toEqual([{ name: 'read_one', input: { a: 1 } }])
  })

  it('a refused tool goes back as an error the model can read', async () => {
    const door = makeDoor({ read_one: { ok: false, code: 'forbidden', message: 'Not allowed.' } })
    const messages = scripted([reply([toolUse('t1', 'read_one', {})]), reply([submit('s1')])])
    const out = await setup({ messages, door }).run()
    expect(out.status).toBe('ok')
    expect(messages.calls[1].body.messages[2].content).toEqual([{
      type: 'tool_result', tool_use_id: 't1', is_error: true, content: JSON.stringify({ error: 'forbidden', message: 'Not allowed.' }),
    }])
  })

  it('submit_result beside other tools: the tools are answered first, the result judged last', async () => {
    const door = makeDoor()
    const messages = scripted([reply([submit('s1'), toolUse('t1', 'read_one', {})])])
    const out = await setup({ messages, door }).run()
    expect(door.calls).toEqual([{ name: 'read_one', input: {} }])
    expect(out.status).toBe('ok')
    expect(messages).toHaveBeenCalledTimes(1)
  })

  it('an invalid submit beside a tool: both are answered, in the order they were asked', async () => {
    const messages = scripted([reply([submit('s1', {}), toolUse('t1', 'read_one', {})]), reply([submit('s2')])])
    const out = await setup({ messages }).run()
    expect(out.status).toBe('ok')
    const back = messages.calls[1].body.messages[2].content
    expect(back.map((b) => [b.tool_use_id, b.is_error === true])).toEqual([['s1', true], ['t1', false]])
  })
})

describe('before the model', () => {
  it('a switched-off agent is skipped_off', async () => {
    const { run, messages } = setup({ deps: { loadAgent: async () => ({ ok: false, reason: 'switched_off' }) } })
    expect(await run()).toEqual({ status: 'skipped_off', error_code: 'switched_off', doc: null, ...NOTHING_SPENT })
    expect(messages).not.toHaveBeenCalled()
    expect(fake.gather).not.toHaveBeenCalled()
  })

  it.each(['not_found', 'removed', 'studio_inactive', 'org_mismatch', 'identity_invalid'])(
    'an agent that cannot run (%s) fails with the reason',
    async (reason) => {
      const { run } = setup({ deps: { loadAgent: async () => ({ ok: false, reason }) } })
      expect(await run()).toEqual({ status: 'failed', error_code: reason, doc: null, ...NOTHING_SPENT })
    },
  )

  it('Agent access off is skipped_off, asked for the agent\'s organisation', async () => {
    const accessOn = vi.fn(async () => false)
    const { run, db } = setup({ deps: { accessOn } })
    expect(await run()).toEqual({ status: 'skipped_off', error_code: 'agent_access_off', doc: null, ...NOTHING_SPENT })
    expect(accessOn).toHaveBeenCalledWith(db, ORG)
    expect(fake.gather).not.toHaveBeenCalled()
  })

  it('an unknown kind fails', async () => {
    const s = setup()
    const out = await runAgentJob(s.db, { run: { id: RUN, agent_id: AGENT, local_date: DATE }, job: { id: JOB, kind: 'nope' }, nowMs: NOW, deps: s.deps })
    expect(out).toEqual({ status: 'failed', error_code: 'unknown_kind', doc: null, ...NOTHING_SPENT })
    expect(s.door).not.toHaveBeenCalled()
  })

  it('a GatherError fails with gather_<code>, never an empty brief', async () => {
    fake.gather = vi.fn(async () => { throw new GatherError('forbidden', 'get_classes: no') })
    const { run, messages } = setup()
    expect(await run()).toEqual({ status: 'failed', error_code: 'gather_forbidden', doc: null, ...NOTHING_SPENT })
    expect(messages).not.toHaveBeenCalled()
  })

  it.each([[undefined], [null], ['facts'], [{ facts: FACTS }], [{ groups: [] }]])(
    'a gather that returns neither a list nor facts with groups (%j) fails, never an empty brief',
    async (value) => {
      fake.gather = vi.fn(async () => value)
      const { run, messages } = setup()
      expect(await run()).toEqual({ status: 'failed', error_code: 'gather_bad_gather_result', doc: null, ...NOTHING_SPENT })
      expect(messages).not.toHaveBeenCalled()
      expect(logError).toHaveBeenCalled()
    },
  )

  it('no facts: an ok, empty doc, and the model is never called', async () => {
    fake.gather = vi.fn(async () => [])
    const { run, messages, db, deps } = setup()
    const out = await run()
    expect(out).toMatchObject({ status: 'ok', error_code: null, ...NOTHING_SPENT })
    expect(out.doc).toMatchObject({ empty: true, items: [], groups: [], local_date: DATE })
    expect(messages).not.toHaveBeenCalled()
    expect(deps.aiCap).not.toHaveBeenCalled()
    expect(db.seen.tables).toEqual([])
  })

  it('the day\'s ceiling already reached: skipped_cap with the plain doc', async () => {
    const { run, messages } = setup({ db: makeDb({ rows: [{ cost_cents: 150 }, { cost_cents: 50 }] }) })
    const out = await run()
    expect(out).toMatchObject({ status: 'skipped_cap', error_code: 'daily_cap', ...NOTHING_SPENT })
    expect(out.doc.plain).toBe(true)
    expect(out.doc.items.map((i) => i.id)).toEqual(['c1', 'c2'])
    expect(messages).not.toHaveBeenCalled()
  })

  it('a ceiling of 0 means the model is never called', async () => {
    const { run, messages } = setup({ over: { daily_spend_cap_cents: 0 } })
    const out = await run()
    expect(out.status).toBe('skipped_cap')
    expect(out.doc.plain).toBe(true)
    expect(messages).not.toHaveBeenCalled()
  })

  it('spend that cannot be read fails the run: no spending without a ceiling', async () => {
    const { run, messages } = setup({ db: makeDb({ error: { message: 'boom' } }) })
    expect(await run()).toEqual({ status: 'failed', error_code: 'spend_unreadable', doc: null, ...NOTHING_SPENT })
    expect(messages).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalled()
  })

  it('the organisation\'s AI cap reached: plain, org_ai_cap', async () => {
    const aiCap = vi.fn(async () => ({ capped: true }))
    const { run, messages, db } = setup({ deps: { aiCap } })
    const out = await run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'org_ai_cap', ...NOTHING_SPENT })
    expect(out.doc.plain).toBe(true)
    expect(aiCap).toHaveBeenCalledWith({ organizationId: ORG, locationId: STUDIO }, { db })
    expect(messages).not.toHaveBeenCalled()
  })
})

// MCPAGENT.3 — a kind whose gather returns { facts, groups }.
describe('a grouped kind', () => {
  const GROUPS = [
    { id: 'c1', title: '07:00 Strength' },
    { id: 'c2', title: '12:00 Engine' },
    { id: 'c3', title: '18:30 Class', note: 'and 2 more' },
  ]
  const PEOPLE = [
    { id: 'c1:p1', group_id: 'c1', title: 'Aoife Byrne', tags: ['Final trial class'], meta: ['Classes attended: 3'] },
    { id: 'c1:p2', group_id: 'c1', title: 'Cian Doyle', tags: ['Free trial'], meta: [] },
    { id: 'c3:p1', group_id: 'c3', title: 'Aoife Byrne', tags: ['Final trial class'], meta: ['Classes attended: 3'] },
  ]
  // The model answers in another order, for one of the two Aoife items only.
  // By alias: p3 is the third fact (c3:p1), p2 the second (c1:p2).
  const ANSWER = { summary: 'Three people today.', items: [{ id: 'p3', advice: 'Ask how the trial went.' }, { id: 'p2', advice: 'Say hello.' }] }

  beforeEach(() => {
    fake.gather = vi.fn(async () => ({ facts: PEOPLE, groups: GROUPS }))
  })

  it('stores the groups, keeps the facts\' order and takes advice by exact id', async () => {
    const out = await setup({ messages: scripted([reply([submit('s1', ANSWER)])]) }).run()
    expect(out.status).toBe('ok')
    expect(out.doc).toMatchObject({ plain: false, empty: false, summary: 'Three people today.', groups: GROUPS })
    expect(out.doc.items.map((i) => [i.id, i.group_id, i.advice])).toEqual([
      ['c1:p1', 'c1', null],
      ['c1:p2', 'c1', 'Say hello.'],
      ['c3:p1', 'c3', 'Ask how the trial went.'],
    ])
    expect(out.doc.items[0].tags).toEqual(['Final trial class'])
  })

  it('shows the model the people under their group\'s title', async () => {
    const messages = scripted([reply([submit('s1', ANSWER)])])
    await setup({ messages }).run()
    const text = messages.calls[0].body.messages[0].content
    expect(text).toContain('Studio: Test Studio')
    expect(text).toContain(`Date: ${DATE}`)
    expect(text).not.toContain('Items (JSON)')
    const sent = JSON.parse(text.slice(text.indexOf('{')))
    expect(sent).toEqual({
      groups: [
        {
          title: '07:00 Strength',
          people: [
            { id: 'p1', name: 'Aoife Byrne', reasons: ['Final trial class'], facts: ['Classes attended: 3'] },
            { id: 'p2', name: 'Cian Doyle', reasons: ['Free trial'], facts: [] },
          ],
        },
        { title: '18:30 Class', people: [{ id: 'p3', name: 'Aoife Byrne', reasons: ['Final trial class'], facts: ['Classes attended: 3'] }] },
      ],
    })
    // The submit tool is the one every kind gets.
    expect(messages.calls[0].body.tools.at(-1).input_schema.required).toEqual(['summary', 'items'])
    // A grouped kind's answer is one line per person: it gets the longer room, on every call.
    expect(RUN_MAX_OUTPUT_TOKENS_GROUPED).toBe(4000)
    expect(messages.calls[0].body.max_tokens).toBe(RUN_MAX_OUTPUT_TOKENS_GROUPED)
  })

  it('no facts: the doc still carries its groups, empty, and the model is never called', async () => {
    fake.gather = vi.fn(async () => ({ facts: [], groups: GROUPS }))
    const { run, messages, db, deps } = setup()
    const out = await run()
    expect(out).toMatchObject({ status: 'ok', error_code: null, ...NOTHING_SPENT })
    expect(out.doc).toMatchObject({ empty: true, plain: true, summary: null, items: [], groups: GROUPS })
    expect(messages).not.toHaveBeenCalled()
    expect(deps.aiCap).not.toHaveBeenCalled()
    expect(db.seen.tables).toEqual([])
  })

  it('the plain doc keeps the groups too: at the day\'s ceiling and when the model fails', async () => {
    const capped = await setup({ over: { daily_spend_cap_cents: 0 } }).run()
    expect(capped.status).toBe('skipped_cap')
    expect(capped.doc).toMatchObject({ plain: true, groups: GROUPS })
    expect(capped.doc.items.map((i) => [i.id, i.group_id])).toEqual([['c1:p1', 'c1'], ['c1:p2', 'c1'], ['c3:p1', 'c3']])

    const failed = await setup({ messages: scripted([{ res: { ok: false, status: 529 }, data: null }]) }).run()
    expect(failed).toMatchObject({ status: 'plain', error_code: 'model_529' })
    expect(failed.doc.groups).toEqual(GROUPS)
    expect(failed.doc.items).toHaveLength(3)
  })
})

// On a busy day an id like `<uuid>:<uuid>` repeated for every person runs the
// answer into the output limit. The model sees p1, p2, ... and code maps them back.
describe('short ids for the model', () => {
  const uuid = (n) => `0b6d5d8e-6f0c-4a49-9a8e-${String(n).padStart(12, '0')}`
  const CLASS_A = uuid(1)
  const CLASS_B = uuid(2)
  const realId = (classId, n) => `${classId}:${uuid(100 + n)}`
  const person = (classId, n) => ({ id: realId(classId, n), group_id: classId, title: `Person ${n}`, tags: ['Free trial'], meta: [] })
  const firstText = (messages) => messages.calls[0].body.messages[0].content
  const uuidLike = /[0-9a-f]{8}-[0-9a-f]{4}-/

  it('ungrouped: the message carries the aliases in facts order and never a real id; the doc keeps the real ids', async () => {
    const facts = [1, 2, 3].map((n) => ({ id: uuid(n), title: `Class ${n}`, meta: [`${n} booked`] }))
    fake.gather = vi.fn(async () => facts)
    const answer = { summary: 'Three classes.', items: [{ id: 'p3', advice: 'Third.' }, { id: 'p1', advice: 'First.' }] }
    const messages = scripted([reply([submit('s1', answer)])])
    const out = await setup({ messages }).run()

    const text = firstText(messages)
    expect(JSON.parse(text.slice(text.indexOf('[')))).toEqual(facts.map((f, i) => ({ ...f, id: `p${i + 1}` })))
    expect(text).not.toMatch(uuidLike)
    expect(messages.calls[0].body.max_tokens).toBe(RUN_MAX_OUTPUT_TOKENS)

    expect(out.status).toBe('ok')
    expect(out.doc.items.map((i) => [i.id, i.advice])).toEqual([[uuid(3), 'Third.'], [uuid(1), 'First.'], [uuid(2), null]])
  })

  it('grouped: the message carries the aliases and never a real id; aliases come back as real ids with the right advice', async () => {
    const people = [person(CLASS_A, 1), person(CLASS_A, 2), person(CLASS_B, 1)]
    fake.gather = vi.fn(async () => ({ facts: people, groups: [{ id: CLASS_A, title: '07:00 HIIT' }, { id: CLASS_B, title: '18:00 Strength' }] }))
    // The same person in two classes: p1 and p3. Advice for one is not the other's.
    const answer = { summary: 'Two people.', items: [{ id: 'p3', advice: 'Evening: ask about the morning.' }, { id: 'p1', advice: 'Morning: say hello.' }] }
    const messages = scripted([reply([submit('s1', answer)])])
    const out = await setup({ messages }).run()

    const text = firstText(messages)
    expect(text).not.toMatch(uuidLike)
    const sent = JSON.parse(text.slice(text.indexOf('{')))
    expect(sent.groups.map((g) => [g.title, g.people.map((p) => p.id)])).toEqual([['07:00 HIIT', ['p1', 'p2']], ['18:00 Strength', ['p3']]])

    expect(out.status).toBe('ok')
    expect(out.doc.items.map((i) => [i.id, i.group_id, i.advice])).toEqual([
      [realId(CLASS_A, 1), CLASS_A, 'Morning: say hello.'],
      [realId(CLASS_A, 2), CLASS_A, null],
      [realId(CLASS_B, 1), CLASS_B, 'Evening: ask about the morning.'],
    ])
  })

  it('an alias that maps to nothing is ignored, and so is a real id the model was never shown', async () => {
    const people = [person(CLASS_A, 1), person(CLASS_A, 2)]
    fake.gather = vi.fn(async () => ({ facts: people, groups: [{ id: CLASS_A, title: '07:00 HIIT' }] }))
    const answer = {
      summary: 'Two people.',
      items: [
        { id: 'p9', advice: 'Nobody.' }, { id: 'p0', advice: 'Nobody.' }, { id: 'P1', advice: 'Wrong case.' },
        { id: realId(CLASS_A, 1), advice: 'By the real id.' }, { id: 'p2', advice: 'Say hello.' },
      ],
    }
    const out = await setup({ messages: scripted([reply([submit('s1', answer)])]) }).run()
    expect(out.status).toBe('ok')
    expect(out.doc.summary).toBe('Two people.')
    expect(out.doc.items.map((i) => [i.id, i.advice])).toEqual([[realId(CLASS_A, 1), null], [realId(CLASS_A, 2), 'Say hello.']])
  })

  it('tool results the model reads are unchanged', async () => {
    const door = makeDoor({ read_one: { ok: true, data: { id: uuid(7), note: 'p1 is not rewritten here' } } })
    fake.gather = vi.fn(async () => [{ id: uuid(7), title: 'One', meta: [] }])
    const messages = scripted([reply([toolUse('t1', 'read_one', { id: 'p1' })]), reply([submit('s1', { summary: 'x', items: [] })])])
    await setup({ messages, door }).run()
    expect(door.calls).toEqual([{ name: 'read_one', input: { id: 'p1' } }])
    expect(messages.calls[1].body.messages[2].content[0].content).toBe(JSON.stringify({ id: uuid(7), note: 'p1 is not rewritten here' }))
  })

  it('a 45-person day across three classes builds a doc with advice where it was given', async () => {
    const classes = [uuid(1), uuid(2), uuid(3)]
    const people = classes.flatMap((classId) => Array.from({ length: 15 }, (_, i) => person(classId, i + 1)))
    expect(people).toHaveLength(45)
    fake.gather = vi.fn(async () => ({ facts: people, groups: classes.map((cid, i) => ({ id: cid, title: `Class ${i + 1}` })) }))
    // Advice for the 30 who matter most (here: every person but each third one); the rest are left without.
    const advised = people.map((_, i) => i).filter((i) => i % 3 !== 2)
    expect(advised).toHaveLength(30)
    const answer = { summary: '45 people across 3 classes.', items: advised.map((i) => ({ id: `p${i + 1}`, advice: `Advice for person ${i + 1}.` })) }
    expect(answer.items.length).toBeLessThanOrEqual(BRIEF_ITEMS_MAX)
    const messages = scripted([reply([submit('s1', answer)])])
    const out = await setup({ messages }).run()

    expect(messages.calls[0].body.max_tokens).toBe(RUN_MAX_OUTPUT_TOKENS_GROUPED)
    expect(firstText(messages)).not.toMatch(uuidLike)
    expect(out.status).toBe('ok')
    expect(out.doc).toMatchObject({ plain: false, empty: false, summary: '45 people across 3 classes.' })
    expect(out.doc.groups).toHaveLength(3)
    expect(out.doc.items.map((i) => i.id)).toEqual(people.map((p) => p.id))
    expect(out.doc.items.map((i) => i.advice)).toEqual(people.map((_, i) => (i % 3 !== 2 ? `Advice for person ${i + 1}.` : null)))
  })
})

describe('the model cannot finish: the plain doc', () => {
  it('a non-OK response is plain with model_<status>', async () => {
    const { run } = setup({ messages: scripted([{ res: { ok: false, status: 529 }, data: null }]) })
    const out = await run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'model_529', model: STUDIO_AGENT_MODEL, input_tokens: 0, cost_cents: 0 })
    expect(out.doc.plain).toBe(true)
  })

  it('a thrown network error is plain with model_unreachable', async () => {
    const messages = vi.fn(async () => { throw new Error('ECONNRESET') })
    const out = await setup({ messages }).run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'model_unreachable', model: STUDIO_AGENT_MODEL })
    expect(out.doc.plain).toBe(true)
    expect(logError).toHaveBeenCalled()
  })

  it('an OK response with no readable body is plain with model_unreachable', async () => {
    const out = await setup({ messages: scripted([{ res: okRes, data: null }]) }).run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'model_unreachable' })
  })

  it('the model stops without submitting: no_result, and what it cost is kept', async () => {
    const u = usage(900, 50)
    const out = await setup({ messages: scripted([reply([{ type: 'text', text: 'All good.' }], u, 'end_turn')]) }).run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'no_result', input_tokens: 900, output_tokens: 50 })
    expect(out.cost_cents).toBeCloseTo(estimateAnthropicCostCents(STUDIO_AGENT_MODEL, u))
    expect(out.doc.plain).toBe(true)
  })

  it('an invalid submit gets one error and one more try', async () => {
    const messages = scripted([reply([submit('s1', { summary: 'x' })]), reply([submit('s2')])])
    const out = await setup({ messages }).run()
    expect(out.status).toBe('ok')
    expect(out.doc.summary).toBe('A busy evening.')
    const back = messages.calls[1].body.messages[2].content
    expect(back).toHaveLength(1)
    expect(back[0]).toMatchObject({ type: 'tool_result', tool_use_id: 's1', is_error: true })
    expect(back[0].content).toMatch(/items/)
  })

  it('invalid twice is plain with invalid_result, and the model is not asked a third time', async () => {
    const messages = scripted([reply([submit('s1', { summary: 'x' })]), reply([submit('s2', { items: 'no' })])])
    const out = await setup({ messages }).run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'invalid_result', input_tokens: 2000, output_tokens: 200 })
    expect(out.doc.plain).toBe(true)
    expect(messages).toHaveBeenCalledTimes(2)
  })

  it('the ceiling reached mid-loop stops further model calls', async () => {
    // 199 of 200 cents already spent today; the first call costs more than the last cent.
    const big = usage(1_000_000, 0)
    const messages = scripted([reply([toolUse('t1', 'read_one', {})], big), reply([submit('s1')])])
    const { run } = setup({ messages, db: makeDb({ rows: [{ cost_cents: 199 }] }) })
    const out = await run()
    expect(estimateAnthropicCostCents(STUDIO_AGENT_MODEL, big)).toBeGreaterThan(1)
    expect(out).toMatchObject({ status: 'plain', error_code: 'daily_cap', input_tokens: 1_000_000 })
    expect(out.doc.plain).toBe(true)
    expect(messages).toHaveBeenCalledTimes(1)
  })

  it('stops at the turn limit', async () => {
    const messages = vi.fn(async () => reply([toolUse('t', 'read_one', {})], usage(10, 1)))
    const out = await setup({ messages }).run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'turn_limit' })
    expect(messages).toHaveBeenCalledTimes(MAX_MODEL_TURNS_PER_RUN)
  })

  it('stops at the deadline', async () => {
    let now = NOW
    const messages = vi.fn(async () => { now += RUN_DEADLINE_MS / 2; return reply([toolUse('t', 'read_one', {})], usage(10, 1)) })
    const out = await setup({ messages, deps: { clock: () => now } }).run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'deadline' })
    expect(messages).toHaveBeenCalledTimes(2)
  })

  it('a call cut off by the deadline is deadline, not model_unreachable', async () => {
    let now = NOW
    const messages = vi.fn(async () => { now += RUN_DEADLINE_MS; throw new Error('aborted') })
    const out = await setup({ messages, deps: { clock: () => now } }).run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'deadline' })
  })
})

describe('it never throws', () => {
  it('an unreadable agent is failed, run_error, and logged', async () => {
    const { run } = setup({ deps: { loadAgent: async () => { throw new Error('db down') } } })
    expect(await run()).toEqual({ status: 'failed', error_code: 'run_error', doc: null, ...NOTHING_SPENT })
    expect(logError).toHaveBeenCalled()
  })

  it('a gather that throws something else is failed, run_error', async () => {
    fake.gather = vi.fn(async () => { throw new TypeError('oops') })
    expect(await setup().run()).toEqual({ status: 'failed', error_code: 'run_error', doc: null, ...NOTHING_SPENT })
  })

  it('a throw after the model was paid for keeps the tokens and cost', async () => {
    const door = vi.fn(() => ({
      definitions: () => [],
      call: async () => { throw new Error('door broke') },
      callCount: () => 0,
    }))
    const out = await setup({ messages: scripted([reply([toolUse('t1', 'read_one', {})])]), door }).run()
    expect(out).toMatchObject({ status: 'failed', error_code: 'run_error', doc: null, model: STUDIO_AGENT_MODEL, input_tokens: 1000, output_tokens: 100 })
    expect(out.cost_cents).toBeGreaterThan(0)
  })
})

describe('the previous brief (SALESBRIEF.2)', () => {
  const PREVIOUS = { local_date: '2026-11-30', items: [{ id: 'c1:p1', group_id: 'c1' }] }
  const GROUPS = [{ id: 'c1', section_id: 'room', title: '07:00 Strength' }]
  const PEOPLE = [{ id: 'c1:p1', group_id: 'c1', title: 'Aoife Byrne', tags: ['Free trial'], alerts: ['Nothing booked after today'], meta: [] }]
  const LAYOUT = {
    headline: '1 to speak to today',
    stats: [{ value: 1, label: 'in the room today' }],
    sections: [{ id: 'room', title: 'In the room today', sub: 'Speak to these people at their class.' }],
  }

  beforeEach(() => {
    fake.usesPrevious = false
    fake.gather = vi.fn(async () => ({ facts: PEOPLE, groups: GROUPS, layout: LAYOUT }))
  })

  it('a kind that does not ask for it reads nothing and is handed null', async () => {
    const previousBrief = vi.fn(async () => PREVIOUS)
    await setup({ messages: scripted([reply([submit('s1', { summary: 's', items: [] })])]), deps: { previousBrief } }).run()
    expect(previousBrief).not.toHaveBeenCalled()
    expect(fake.gather.mock.calls[0][0].previous).toBeNull()
  })

  it('a kind that asks is handed the job\'s last brief before this run\'s day', async () => {
    fake.usesPrevious = true
    const previousBrief = vi.fn(async () => PREVIOUS)
    const { run, db } = setup({ messages: scripted([reply([submit('s1', { summary: 's', items: [] })])]), deps: { previousBrief } })
    await run()
    expect(previousBrief).toHaveBeenCalledWith(db, { jobId: JOB, localDate: DATE })
    expect(fake.gather.mock.calls[0][0].previous).toEqual(PREVIOUS)
  })

  it('stores the kind\'s layout on the doc, and shows the model a person\'s alerts', async () => {
    const messages = scripted([reply([submit('s1', { summary: 'One person.', items: [{ id: 'p1', advice: 'Book her next class.' }] })])])
    const out = await setup({ messages }).run()
    expect(out.doc).toMatchObject({ headline: LAYOUT.headline, stats: LAYOUT.stats, sections: LAYOUT.sections })
    expect(out.doc.items[0]).toMatchObject({ alerts: ['Nothing booked after today'], advice: 'Book her next class.' })
    const text = messages.calls[0].body.messages[0].content
    const sent = JSON.parse(text.slice(text.indexOf('{')))
    expect(sent.groups[0].people[0]).toEqual({
      id: 'p1', name: 'Aoife Byrne', reasons: ['Free trial'], alerts: ['Nothing booked after today'], facts: [],
    })
  })

  describe('readPreviousBrief', () => {
    function runsDb({ rows = [], error = null, boom = false } = {}) {
      const seen = { select: null, filters: [], limit: null }
      return {
        seen,
        from(table) {
          if (boom) throw new Error('no connection')
          if (table !== 'agent_runs') throw new Error(`unexpected table ${table}`)
          const q = {
            select(cols) { seen.select = cols; return q },
            eq(col, value) { seen.filters.push(['eq', col, value]); return q },
            lt(col, value) { seen.filters.push(['lt', col, value]); return q },
            in(col, value) { seen.filters.push(['in', col, value]); return q },
            not(col, op, value) { seen.filters.push(['not', col, op, value]); return q },
            order(col, opts) { seen.filters.push(['order', col, opts.ascending]); return q },
            limit(n) { seen.limit = n; return q },
            then(resolve, reject) { return Promise.resolve(error ? { data: null, error } : { data: rows, error: null }).then(resolve, reject) },
          }
          return q
        },
      }
    }

    it('reads this job\'s newest stored brief before the day, and only one that was delivered as a brief', async () => {
      const db = runsDb({
        rows: [{ id: RUN, local_date: '2026-11-30', started_at: 'x', result: { items: [{ id: 'c1:p1', group_id: 'c1', title: 'Name' }, { id: 'c9', group_id: 7 }, null, { title: 'no id' }] } }],
      })
      expect(await readPreviousBrief(db, { jobId: JOB, localDate: DATE })).toEqual({
        local_date: '2026-11-30',
        // Ids only: no name and no fact of an old brief travels on.
        items: [{ id: 'c1:p1', group_id: 'c1' }, { id: 'c9', group_id: null }],
      })
      expect(db.seen.filters).toEqual([
        ['eq', 'job_id', JOB],
        ['lt', 'local_date', DATE],
        ['in', 'status', ['ok', 'plain', 'skipped_cap']],
        ['not', 'result', 'is', null],
        ['order', 'local_date', false],
        ['order', 'started_at', false],
      ])
      expect(db.seen.limit).toBe(1)
    })

    it('is null when there is none, and when the stored value is not a brief', async () => {
      expect(await readPreviousBrief(runsDb(), { jobId: JOB, localDate: DATE })).toBeNull()
      expect(await readPreviousBrief(runsDb({ rows: [{ local_date: '2026-11-30', result: { items: 'x' } }] }), { jobId: JOB, localDate: DATE })).toBeNull()
    })

    it('a failed read is logged and answers null: a brief never fails for want of the one before it', async () => {
      logError.mockClear()
      expect(await readPreviousBrief(runsDb({ error: { message: 'down' } }), { jobId: JOB, localDate: DATE })).toBeNull()
      expect(await readPreviousBrief(runsDb({ boom: true }), { jobId: JOB, localDate: DATE })).toBeNull()
      expect(logError).toHaveBeenCalledTimes(2)
    })
  })
})


// BIZBRIEF.1 — a report kind hands over groups of numbers and no facts.
describe('a report (layout.report)', () => {
  const REPORT = {
    facts: [],
    groups: [
      { id: '_members', section_id: 'week', title: 'Members', stats: [{ value: 6, label: 'joined this week' }], lines: ['Active members: 183, up 3 on last week (180)'] },
      { id: '_notes', title: 'Not everything could be read today', note: 'Some numbers are missing.' },
    ],
    layout: { report: true, headline: '183 active members, up 3', stats: [{ value: 183, label: 'active members, up 3' }], sections: [{ id: 'week', title: 'Week' }] },
  }

  it('asks the model with the groups\' own numbers and lines, and stores its summary on a doc that is never empty', async () => {
    fake.gather = vi.fn(async () => REPORT)
    const messages = scripted([reply([submit('s1', { summary: 'Active members are up 3.', items: [] })])])
    const { run } = setup({ messages })
    const out = await run()

    expect(out.status).toBe('ok')
    const sent = messages.calls[0].body.messages[0].content
    expect(sent).toContain('Numbers by heading (JSON):')
    expect(JSON.parse(sent.split('(JSON):\n')[1])).toEqual({
      sections: [{ heading: 'Members', lines: ['6 joined this week', 'Active members: 183, up 3 on last week (180)'] }],
    })
    expect(out.doc).toMatchObject({ report: true, empty: false, plain: false, summary: 'Active members are up 3.', items: [], headline: '183 active members, up 3' })
  })

  it('when the model cannot finish, the run is plain and the doc keeps its numbers with no summary', async () => {
    fake.gather = vi.fn(async () => REPORT)
    const { run } = setup({ deps: { aiCap: vi.fn(async () => ({ capped: true })) } })
    const out = await run()
    expect(out).toMatchObject({ status: 'plain', error_code: 'org_ai_cap' })
    expect(out.doc).toMatchObject({ report: true, empty: false, plain: false, summary: null })
    expect(out.doc.groups[0].lines).toEqual(['Active members: 183, up 3 on last week (180)'])
  })

  it('a kind with no facts and no report layout still makes no model call', async () => {
    fake.gather = vi.fn(async () => ({ facts: [], groups: REPORT.groups, layout: { headline: 'x' } }))
    const messages = scripted([])
    const { run } = setup({ messages })
    const out = await run()
    expect(out.status).toBe('ok')
    expect(messages).not.toHaveBeenCalled()
    expect(out.doc.empty).toBe(true)
    expect(out.doc.report).toBeUndefined()
  })
})
