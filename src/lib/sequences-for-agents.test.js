// MCPWRITES.2 part C — the one place an agent's sequence access lives. Two
// things are pinned: what the file can WRITE (by reading its source: a draft
// insert and a draft-pinned update, nothing else), and how it reads a graph.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { stripComments } from '../../tests/helpers/js-code.js'
import {
  linearNodes, graphIsAgentExpressible, describeGraph, buildLinearGraph, publishedGraphOf,
  listSequencesForAgent, loadSequenceForAgent, createDraftSequenceForAgent, saveDraftSequenceForAgent, sequenceIsFollowupOwned,
  AGENT_TRIGGER_ENGINE_TYPES,
} from './sequences-for-agents.js'

const FILE = path.resolve(import.meta.dirname, 'sequences-for-agents.js')
const code = stripComments(fs.readFileSync(FILE, 'utf8'), FILE)

const LOC = 'loc-1'
const email = (id, config = { subject: 'Hi', html_content: '<p>Hello</p>' }) => ({ id, type: 'email', config })
const wait = (id, config = { days: 2, hours: 0, minutes: 0 }) => ({ id, type: 'wait', config })
const line = (...nodes) => ({
  version: 1, trigger: { type: 'manual', config: {} }, nodes,
  edges: nodes.map((n, i) => ({ from: i === 0 ? 'trigger' : nodes[i - 1].id, to: n.id })),
})

/** Records every call; answers from `answer`. */
function makeDb(answer = { data: [], error: null }) {
  const calls = []
  const b = {}
  for (const m of ['select', 'insert', 'update', 'eq', 'order', 'limit']) b[m] = (...a) => { calls.push([m, ...a]); return b }
  b.single = async () => answer
  b.maybeSingle = async () => answer
  b.then = (res, rej) => Promise.resolve(answer).then(res, rej)
  return { db: { from: (t) => { calls.push(['from', t]); return b } }, calls }
}
const has = (calls, ...call) => calls.some((c) => JSON.stringify(c) === JSON.stringify(call))

describe('what this file can write (read from its source)', () => {
  it('has exactly one insert and one update, and no delete, upsert or rpc', () => {
    expect(code.match(/\.insert\(/g)).toHaveLength(1)
    expect(code.match(/\.update\(/g)).toHaveLength(1)
    expect(code).not.toMatch(/\.(delete|upsert|rpc)\(/)
  })

  it('never names a publish, an enrolment or the steps table as a write target', () => {
    expect(code).not.toMatch(/publishSequence|compileForPublish|planStepPublish|publish_sequence_steps|enrolContact/)
    expect(code).not.toMatch(/from\(\s*['"`](sequence_steps|sequence_enrollments)['"`]/)
  })

  it("writes no status but 'draft', and a trigger only through the allow-list check", () => {
    const statuses = [...code.matchAll(/status:\s*(['"`])(\w+)\1/g)].map((m) => m[2])
    expect(statuses).toEqual(['draft'])
    expect(code).not.toMatch(/patch\.(status|graph)\b/)
    // The only literal trigger is the default; every stored one comes out of triggerColumns().
    expect([...code.matchAll(/trigger_type:\s*(['"`])(\w+)\1/g)].map((m) => m[2])).toEqual(['manual'])
    expect([...code.matchAll(/trigger_type:\s*([\w.]+)/g)].map((m) => m[1])).toEqual(['starts.type'])
    expect([...code.matchAll(/patch\.trigger_type\s*=\s*([\w.]+)/g)].map((m) => m[1])).toEqual(['starts.type'])
    expect(code.match(/= triggerColumns\(/g)).toHaveLength(2)
  })

  it('the allow-list is the fixed six engine types, with no mass-enrolling or token-minting one', () => {
    expect(AGENT_TRIGGER_ENGINE_TYPES).toEqual(['manual', 'tag_added', 'pipeline_stage_change', 'contact_created', 'paid_trial_checkout_purchased', 'un1t_paid_trial_purchased'])
    expect(Object.isFrozen(AGENT_TRIGGER_ENGINE_TYPES)).toBe(true)
  })
})

describe('the two writes', () => {
  it('creates a draft with the manual trigger, stamped with the studio and the person', async () => {
    const { db, calls } = makeDb({ data: { id: 's1', name: 'Welcome', status: 'draft' }, error: null })
    await createDraftSequenceForAgent(db, { locationId: LOC, userId: 'u1', name: 'Welcome' })
    const row = calls.find((c) => c[0] === 'insert')[1]
    expect(row).toEqual({ name: 'Welcome', description: null, trigger_type: 'manual', trigger_config: {}, status: 'draft', location_id: LOC, created_by: 'u1' })
  })

  it('saves a draft pinned to the studio AND to status draft, touching only what it was given', async () => {
    const { db, calls } = makeDb({ data: [{ id: 's1', name: 'Welcome', status: 'draft' }], error: null })
    const graph = line(email('n1'))
    expect(await saveDraftSequenceForAgent(db, { locationId: LOC, sequenceId: 's1', draftGraph: graph })).toMatchObject({ id: 's1' })
    expect(calls.find((c) => c[0] === 'update')[1]).toEqual({ draft_graph: graph })
    expect(has(calls, 'eq', 'id', 's1')).toBe(true)
    expect(has(calls, 'eq', 'location_id', LOC)).toBe(true)
    expect(has(calls, 'eq', 'status', 'draft')).toBe(true)
  })

  it('answers null when the pinned write matched nothing (switched on in between), and throws on an error', async () => {
    expect(await saveDraftSequenceForAgent(makeDb({ data: [], error: null }).db, { locationId: LOC, sequenceId: 's1', name: 'X' })).toBeNull()
    await expect(saveDraftSequenceForAgent(makeDb({ data: null, error: { message: 'down' } }).db, { locationId: LOC, sequenceId: 's1', name: 'X' })).rejects.toThrow(/down/)
  })
})

describe('a trigger on the two writes (MCPSEQTRIGGER.1)', () => {
  it('stores a checked trigger on the new draft, still status draft', async () => {
    const { db, calls } = makeDb({ data: { id: 's1', name: 'Welcome', status: 'draft' }, error: null })
    await createDraftSequenceForAgent(db, { locationId: LOC, userId: 'u1', name: 'Welcome', trigger: { trigger_type: 'tag_added', trigger_config: { tag: 'vip' } } })
    expect(calls.find((c) => c[0] === 'insert')[1]).toMatchObject({ trigger_type: 'tag_added', trigger_config: { tag: 'vip' }, status: 'draft', location_id: LOC })
  })

  it('stores a checked trigger in the draft-pinned update, and nothing else', async () => {
    const { db, calls } = makeDb({ data: [{ id: 's1', name: 'Welcome', status: 'draft' }], error: null })
    await saveDraftSequenceForAgent(db, { locationId: LOC, sequenceId: 's1', trigger: { trigger_type: 'pipeline_stage_change', trigger_config: { to_status: 'first_class' } } })
    expect(calls.find((c) => c[0] === 'update')[1]).toEqual({ trigger_type: 'pipeline_stage_change', trigger_config: { to_status: 'first_class' } })
    expect(has(calls, 'eq', 'status', 'draft')).toBe(true)
    expect(has(calls, 'eq', 'location_id', LOC)).toBe(true)
  })

  it('refuses an engine type outside the list on both writes, before any query', async () => {
    for (const bad of ['audience_match', 'webhook', 'anniversary', 'segment_added', 'paid_trial_checkout_abandoned', undefined]) {
      const trigger = { trigger_type: bad, trigger_config: {} }
      const a = makeDb()
      await expect(createDraftSequenceForAgent(a.db, { locationId: LOC, userId: 'u1', name: 'X', trigger })).rejects.toThrow(/not one an agent may set/)
      await expect(saveDraftSequenceForAgent(a.db, { locationId: LOC, sequenceId: 's1', trigger })).rejects.toThrow(/not one an agent may set/)
      expect(a.calls).toEqual([])
    }
    const b = makeDb()
    await expect(saveDraftSequenceForAgent(b.db, { locationId: LOC, sequenceId: 's1', trigger: { trigger_type: 'tag_added', trigger_config: null } })).rejects.toThrow(/config/)
    expect(b.calls).toEqual([])
  })

  it('lists either paid-trial type under the one name the tools use', async () => {
    const { db } = makeDb({ data: [{ id: 'a', name: 'A', status: 'draft', trigger_type: 'un1t_paid_trial_purchased' }, { id: 'b', name: 'B', status: 'active', trigger_type: 'anniversary' }, { id: 'c', name: 'C', status: 'draft', trigger_type: null }], error: null })
    const r = await listSequencesForAgent(db, LOC)
    expect(r.sequences.map((s) => s.trigger)).toEqual(['paid_trial_purchased', 'anniversary', 'manual'])
  })
})

describe('reads', () => {
  it('lists and loads at the studio only, and never selects the webhook token or secret', async () => {
    const list = makeDb({ data: [{ id: 's1', name: 'A', status: 'active', trigger_type: 'tag_added', draft_graph: null, sequence_steps: [{ count: 3 }] }], error: null })
    const out = await listSequencesForAgent(list.db, LOC, { status: 'active' })
    expect(out.sequences).toEqual([{ id: 's1', name: 'A', description: null, status: 'active', trigger: 'tag_added', published_steps: 3, has_unpublished_draft: false }])
    expect(has(list.calls, 'eq', 'location_id', LOC)).toBe(true)
    expect(has(list.calls, 'eq', 'status', 'active')).toBe(true)
    const one = makeDb({ data: null, error: null })
    expect(await loadSequenceForAgent(one.db, LOC, 's1')).toBeNull()
    expect(has(one.calls, 'eq', 'location_id', LOC)).toBe(true)
    expect(code).not.toMatch(/webhook_token|webhook_secret/)
    await expect(listSequencesForAgent(makeDb({ data: null, error: { message: 'down' } }).db, LOC)).rejects.toThrow(/down/)
  })

  it('the ownership check fails closed', async () => {
    expect(await sequenceIsFollowupOwned(makeDb({ data: [{ id: 'f1' }], error: null }).db, LOC, 's1')).toBe(true)
    expect(await sequenceIsFollowupOwned(makeDb({ data: [], error: null }).db, LOC, 's1')).toBe(false)
    await expect(sequenceIsFollowupOwned(makeDb({ data: null, error: { message: 'down' } }).db, LOC, 's1')).rejects.toThrow(/down/)
  })
})

describe('graphs', () => {
  it('reads a straight line in run order, whatever order the nodes are stored in', () => {
    const g = line(email('a'), wait('b'), email('c'))
    g.nodes.reverse()
    expect(linearNodes(g).map((n) => n.id)).toEqual(['a', 'b', 'c'])
    expect(linearNodes({ nodes: [], edges: [] })).toEqual([])
  })

  it('says a branch, a stray node and a loop are not a straight line', () => {
    const branch = { nodes: [{ id: 'b', type: 'branch', config: {} }, email('y'), email('n')], edges: [{ from: 'trigger', to: 'b' }, { from: 'b', to: 'y', label: 'yes' }, { from: 'b', to: 'n', label: 'no' }] }
    expect(linearNodes(branch)).toBeNull()
    const stray = line(email('a'))
    stray.nodes.push(email('z'))
    expect(linearNodes(stray)).toBeNull()
    expect(linearNodes({ nodes: [email('a'), email('b')], edges: [{ from: 'trigger', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'a' }] })).toBeNull()
  })

  it('an agent can rewrite only a straight line of emails and waits', () => {
    expect(graphIsAgentExpressible(null)).toBe(true)
    expect(graphIsAgentExpressible(line(email('a'), wait('b')))).toBe(true)
    expect(graphIsAgentExpressible(line(email('a'), { id: 'w', type: 'whatsapp', config: { template_id: 't' } }))).toBe(false)
    expect(graphIsAgentExpressible(line({ id: 't', type: 'apply_tag', config: { tag: 'x' } }))).toBe(false)
  })

  it('describes steps as wording, never HTML, and names other step types without opening them', () => {
    const g = line(wait('w'), email('e', { subject: 'Hi', html_content: '<h1>Welcome</h1><p>See you &amp; soon</p>', agent_blocks: { blocks: [{ type: 'paragraph', text: 'x' }] } }), { id: 'wa', type: 'whatsapp', config: { template_id: 'secret-id', variables: { a: 'b' } } })
    const d = describeGraph(g)
    expect(d.linear).toBe(true)
    expect(d.steps[0]).toEqual({ step: 1, type: 'wait', wait: { days: 2, hours: 0, minutes: 0 } })
    expect(d.steps[1]).toMatchObject({ step: 2, type: 'email', subject: 'Hi', body_text: 'Welcome\nSee you & soon', blocks: [{ type: 'paragraph', text: 'x' }] })
    expect(d.steps[2]).toEqual({ step: 3, type: 'whatsapp' })
    expect(JSON.stringify(d)).not.toContain('<h1>')
    expect(describeGraph(null)).toBeNull()
  })

  it('builds a publishable straight-line graph and carries the row\'s trigger over untouched', () => {
    const seq = { trigger_type: 'tag_added', trigger_config: { tag: 'vip' } }
    const r = buildLinearGraph(seq, [{ type: 'email', config: { subject: 'Hi', html_content: '<p>x</p>' } }, { type: 'wait', config: { days: 1, hours: 0, minutes: 0 } }, { type: 'email', config: { subject: 'Again', template_id: 't1' } }])
    expect(r.ok).toBe(true)
    expect(r.graph.trigger).toEqual({ type: 'tag_added', config: { tag: 'vip' } })
    expect(r.graph.edges).toEqual([{ from: 'trigger', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }])
    expect(linearNodes(r.graph).map((n) => n.type)).toEqual(['email', 'wait', 'email'])
  })

  it('refuses steps the builder would refuse to publish', () => {
    const bad = buildLinearGraph({}, [{ type: 'wait', config: { days: 0, hours: 0, minutes: 0 } }, { type: 'email', config: {} }])
    expect(bad.ok).toBe(false)
    expect(bad.errors.join(' ')).toMatch(/wait needs a non-zero delay/)
    expect(bad.errors.join(' ')).toMatch(/email needs a subject or a template/)
  })

  it('what is live ignores an unpublished draft, and is null for a sequence never published', () => {
    const live = line(email('a'))
    expect(publishedGraphOf({ graph: live, draft_graph: line(email('a'), email('b')), sequence_steps: [] })).toBe(live)
    expect(publishedGraphOf({ graph: null, draft_graph: line(email('a')), sequence_steps: [] })).toBeNull()
  })
})
