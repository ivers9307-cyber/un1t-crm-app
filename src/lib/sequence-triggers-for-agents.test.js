// MCPSEQTRIGGER.1 — the fixed list of triggers an agent may set on a DRAFT
// sequence, each checked against the studio's real tags and boards.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/pipeline-stage-coverage', () => ({
  loadStageCoverage: vi.fn(),
  ENTRY_TRIGGERS_BY_MODULE: { paid_trial: ['paid_trial_checkout_purchased'], paid_trial_un1t: ['un1t_paid_trial_purchased'] },
}))
vi.mock('@/lib/studio-tag-vocabulary', () => ({ studioTagVocabulary: vi.fn() }))

import { resolveAgentTrigger, describeAgentTrigger, agentTriggerTypeName, AGENT_TRIGGER_TYPES, AGENT_TRIGGER_HELP } from './sequence-triggers-for-agents.js'
import { AGENT_TRIGGER_ENGINE_TYPES } from './sequences-for-agents.js'
import { TRIGGER_TYPES } from './sequences/graph/schema.js'
import { loadStageCoverage } from '@/lib/pipeline-stage-coverage'
import { studioTagVocabulary } from '@/lib/studio-tag-vocabulary'

const LOC = 'loc-1'

/** A db whose only table is `pipelines`; records the filters. */
function makeDb(answer = { data: [], error: null }) {
  const calls = []
  const b = {}
  for (const m of ['select', 'eq', 'in', 'order', 'limit']) b[m] = (...a) => { calls.push([m, ...a]); return b }
  b.then = (res, rej) => Promise.resolve(answer).then(res, rej)
  return {
    calls,
    db: { from: (t) => { if (t !== 'pipelines') throw new Error(`unexpected table ${t}`); calls.push(['from', t]); return b } },
  }
}
const stage = (slug, name, over = {}) => ({ id: `st-${slug}`, slug, name, isPile: false, followupStates: [], followups: [], ...over })
const boards = (...list) => ({ ok: true, boards: list })
const board = (name, ...stages) => ({ id: `b-${name}`, key: name.toLowerCase(), name, stages })

beforeEach(() => {
  vi.clearAllMocks()
  studioTagVocabulary.mockResolvedValue([
    { tag: 'trial_expired', count: 12, inUse: true }, { tag: 'vip', count: 3, inUse: true }, { tag: 'glofox_lead', count: 0, inUse: false },
  ])
  loadStageCoverage.mockResolvedValue(boards(board('Leads', stage('new_lead', 'New Leads'), stage('first_class', '1st Class'))))
})

describe('the list', () => {
  it('is five types, every engine type it can write is one the engine knows, and the help names each', () => {
    expect(AGENT_TRIGGER_TYPES).toEqual(['manual', 'tag_added', 'pipeline_stage_change', 'contact_created', 'paid_trial_purchased'])
    for (const t of AGENT_TRIGGER_ENGINE_TYPES) expect(TRIGGER_TYPES, t).toContain(t)
    for (const t of AGENT_TRIGGER_TYPES) expect(AGENT_TRIGGER_HELP).toContain(t)
  })
})

describe('resolveAgentTrigger', () => {
  it('takes manual and contact_created with nothing to check and reads nothing', async () => {
    const { db, calls } = makeDb()
    expect(await resolveAgentTrigger(db, LOC, { type: 'manual' })).toEqual({ ok: true, trigger_type: 'manual', trigger_config: {}, warnings: [] })
    expect(await resolveAgentTrigger(db, LOC, { type: 'contact_created' })).toEqual({ ok: true, trigger_type: 'contact_created', trigger_config: {}, warnings: [] })
    expect(calls).toEqual([])
    expect(loadStageCoverage).not.toHaveBeenCalled()
    expect(studioTagVocabulary).not.toHaveBeenCalled()
  })

  it('refuses anything not on the list, naming the valid choices', async () => {
    const { db } = makeDb()
    for (const bad of [{ type: 'anniversary' }, { type: 'webhook' }, { type: 'audience_match' }, { type: 'paid_trial_checkout_purchased' }, {}, 'tag_added', null, ['manual']]) {
      const r = await resolveAgentTrigger(db, LOC, bad)
      expect(r.ok, JSON.stringify(bad)).toBe(false)
      for (const t of AGENT_TRIGGER_TYPES) expect(r.message).toContain(t)
    }
  })

  it('refuses a field the type does not take', async () => {
    const { db } = makeDb()
    for (const bad of [{ type: 'manual', tag: 'vip' }, { type: 'contact_created', status: 'active' }, { type: 'tag_added', tag: 'vip', enabled: true }, { type: 'pipeline_stage_change', to_stage: 'new_lead', to_status: 'x' }]) {
      const r = await resolveAgentTrigger(db, LOC, bad)
      expect(r.ok, JSON.stringify(bad)).toBe(false)
      expect(r.message).toMatch(/does not take/)
    }
  })

  it('takes a tag the studio knows, in use or built in, and asks for this studio only', async () => {
    const { db } = makeDb()
    expect(await resolveAgentTrigger(db, LOC, { type: 'tag_added', tag: ' vip ' })).toEqual({ ok: true, trigger_type: 'tag_added', trigger_config: { tag: 'vip' }, warnings: [] })
    expect((await resolveAgentTrigger(db, LOC, { type: 'tag_added', tag: 'glofox_lead' })).ok).toBe(true)
    expect(studioTagVocabulary).toHaveBeenCalledWith(db, LOC)
  })

  it('refuses a missing or unknown tag and names the studio\'s tags; case matters, as it does to the runner', async () => {
    const { db } = makeDb()
    for (const bad of [{ type: 'tag_added' }, { type: 'tag_added', tag: '' }, { type: 'tag_added', tag: 7 }, { type: 'tag_added', tag: 'VIP' }, { type: 'tag_added', tag: 'trial_expird' }]) {
      const r = await resolveAgentTrigger(db, LOC, bad)
      expect(r.ok, JSON.stringify(bad)).toBe(false)
      expect(r.message).toMatch(/trial_expired, vip/)
    }
  })

  it('takes a stage on a switched-on board, with an optional from stage', async () => {
    const { db } = makeDb()
    expect(await resolveAgentTrigger(db, LOC, { type: 'pipeline_stage_change', to_stage: 'first_class' }))
      .toEqual({ ok: true, trigger_type: 'pipeline_stage_change', trigger_config: { to_status: 'first_class' }, warnings: [] })
    expect(await resolveAgentTrigger(db, LOC, { type: 'pipeline_stage_change', to_stage: 'first_class', from_stage: 'new_lead' }))
      .toMatchObject({ ok: true, trigger_config: { to_status: 'first_class', from_status: 'new_lead' } })
    expect(loadStageCoverage).toHaveBeenCalledWith(db, LOC)
  })

  it('refuses no stage, an unknown stage, and the same stage twice, naming the real stages', async () => {
    const { db } = makeDb()
    for (const bad of [
      { type: 'pipeline_stage_change' },
      { type: 'pipeline_stage_change', to_stage: 'converted' },
      { type: 'pipeline_stage_change', to_stage: 'first_class', from_stage: 'nope' },
      { type: 'pipeline_stage_change', to_stage: 'first_class', from_stage: 'first_class' },
    ]) {
      const r = await resolveAgentTrigger(db, LOC, bad)
      expect(r.ok, JSON.stringify(bad)).toBe(false)
    }
    const r = await resolveAgentTrigger(db, LOC, { type: 'pipeline_stage_change', to_stage: 'converted' })
    expect(r.message).toContain('new_lead (Leads · New Leads)')
    expect(r.message).toContain('first_class (Leads · 1st Class)')
  })

  it('says so when the studio has no switched-on board at all', async () => {
    loadStageCoverage.mockResolvedValue(boards())
    const r = await resolveAgentTrigger(makeDb().db, LOC, { type: 'pipeline_stage_change', to_stage: 'new_lead' })
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/no switched-on pipeline board/)
  })

  it('saves and warns when the stage already has a follow-up or sits on two boards', async () => {
    loadStageCoverage.mockResolvedValue(boards(
      board('Leads', stage('new_lead', 'New Leads', { followupStates: [{ pack_key: 'p', state: 'live', version: 2 }], followups: [{ id: 's9', name: 'Old welcome', trigger: 'pipeline_stage_change' }] })),
      board('Trial', stage('new_lead', 'New')),
    ))
    const r = await resolveAgentTrigger(makeDb().db, LOC, { type: 'pipeline_stage_change', to_stage: 'new_lead' })
    expect(r.ok).toBe(true)
    expect(r.warnings).toHaveLength(3)
    expect(r.warnings.join(' ')).toMatch(/more than one board/)
    expect(r.warnings.join(' ')).toMatch(/board's own follow-up.*live/)
    expect(r.warnings.join(' ')).toMatch(/Old welcome/)
  })

  it('throws when the boards or the tags cannot be read: never "unknown, so allowed"', async () => {
    loadStageCoverage.mockResolvedValue({ ok: false, error: 'down' })
    await expect(resolveAgentTrigger(makeDb().db, LOC, { type: 'pipeline_stage_change', to_stage: 'new_lead' })).rejects.toThrow(/down/)
    studioTagVocabulary.mockRejectedValue(new Error('tags down'))
    await expect(resolveAgentTrigger(makeDb().db, LOC, { type: 'tag_added', tag: 'vip' })).rejects.toThrow(/tags down/)
    await expect(resolveAgentTrigger(makeDb({ data: null, error: { message: 'boards down' } }).db, LOC, { type: 'paid_trial_purchased' })).rejects.toThrow(/boards down/)
  })

  it('picks the paid-trial trigger from the studio\'s own switched-on board', async () => {
    const glofox = makeDb({ data: [{ id: 'p1', name: '€39 Trial', module: 'paid_trial' }], error: null })
    expect(await resolveAgentTrigger(glofox.db, LOC, { type: 'paid_trial_purchased' }))
      .toEqual({ ok: true, trigger_type: 'paid_trial_checkout_purchased', trigger_config: {}, warnings: [] })
    expect(glofox.calls).toContainEqual(['eq', 'location_id', LOC])
    expect(glofox.calls).toContainEqual(['eq', 'enabled', true])
    expect(glofox.calls).toContainEqual(['in', 'module', ['paid_trial', 'paid_trial_un1t']])

    const un1t = makeDb({ data: [{ id: 'p2', name: '€39 Trial', module: 'paid_trial_un1t' }], error: null })
    expect((await resolveAgentTrigger(un1t.db, LOC, { type: 'paid_trial_purchased' })).trigger_type).toBe('un1t_paid_trial_purchased')
  })

  it('refuses a paid-trial trigger where there is no paid-trial board, or both kinds', async () => {
    const none = await resolveAgentTrigger(makeDb().db, LOC, { type: 'paid_trial_purchased' })
    expect(none.ok).toBe(false)
    expect(none.message).toMatch(/no switched-on paid-trial board/)
    const both = await resolveAgentTrigger(makeDb({ data: [{ id: 'a', name: 'A', module: 'paid_trial' }, { id: 'b', name: 'B', module: 'paid_trial_un1t' }], error: null }).db, LOC, { type: 'paid_trial_purchased' })
    expect(both.ok).toBe(false)
    expect(both.message).toMatch(/both kinds/)
  })
})

describe('describeAgentTrigger', () => {
  it('gives back the shape the tools take', () => {
    expect(describeAgentTrigger({ trigger_type: null })).toEqual({ type: 'manual' })
    expect(describeAgentTrigger({ trigger_type: 'manual', trigger_config: {} })).toEqual({ type: 'manual' })
    expect(describeAgentTrigger({ trigger_type: 'tag_added', trigger_config: { tag: 'vip' } })).toEqual({ type: 'tag_added', tag: 'vip' })
    expect(describeAgentTrigger({ trigger_type: 'pipeline_stage_change', trigger_config: { to_status: 'a', from_status: 'b' } })).toEqual({ type: 'pipeline_stage_change', to_stage: 'a', from_stage: 'b' })
    expect(describeAgentTrigger({ trigger_type: 'pipeline_stage_change', trigger_config: null })).toEqual({ type: 'pipeline_stage_change', to_stage: null })
    expect(describeAgentTrigger({ trigger_type: 'contact_created' })).toEqual({ type: 'contact_created' })
    expect(describeAgentTrigger({ trigger_type: 'un1t_paid_trial_purchased' })).toEqual({ type: 'paid_trial_purchased' })
    expect(describeAgentTrigger({ trigger_type: 'paid_trial_checkout_purchased' })).toEqual({ type: 'paid_trial_purchased' })
  })

  it('names a trigger outside the list without opening its config', () => {
    expect(describeAgentTrigger({ trigger_type: 'webhook', trigger_config: { anything: 1 } })).toEqual({ type: 'set_in_crm', crm_trigger: 'webhook' })
    expect(agentTriggerTypeName('anniversary')).toBe('anniversary')
    expect(agentTriggerTypeName('un1t_paid_trial_purchased')).toBe('paid_trial_purchased')
    expect(agentTriggerTypeName(null)).toBe('manual')
  })
})
