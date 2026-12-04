// MCPWRITES.2 part C — the four sequence tools. Table access is in
// src/lib/sequences-for-agents.js (its own test); the reads and writes are
// mocked here and each tool is held to its gate, its refusals and what it
// hands the library. The graph helpers stay real.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/landing-media-library', () => ({ listLandingMediaForUser: vi.fn(async () => ({ items: [] })) }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'UN1T', logoUrl: null })) }))
vi.mock('@/lib/email-logo', () => ({ getEmailLogoUrl: vi.fn(async () => null) }))
vi.mock('@/lib/from-address', () => ({ describeFromAddress: vi.fn() }))
vi.mock('@/lib/sequences/stats', () => ({ loadSequenceStats: vi.fn() }))
vi.mock('@/lib/email-templates-for-agents', async (importActual) => ({ ...(await importActual()), loadMarketingTemplate: vi.fn() }))
vi.mock('@/lib/sequence-triggers-for-agents', async (importActual) => ({ ...(await importActual()), resolveAgentTrigger: vi.fn() }))
vi.mock('@/lib/sequences-for-agents', async (importActual) => ({
  ...(await importActual()),
  listSequencesForAgent: vi.fn(), loadSequenceForAgent: vi.fn(), sequenceIsFollowupOwned: vi.fn(),
  createDraftSequenceForAgent: vi.fn(), saveDraftSequenceForAgent: vi.fn(),
}))

import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import listEmailSequences from './list-email-sequences.js'
import getEmailSequence from './get-email-sequence.js'
import createEmailSequenceDraft from './create-email-sequence-draft.js'
import updateEmailSequenceDraft from './update-email-sequence-draft.js'
import {
  listSequencesForAgent, loadSequenceForAgent, sequenceIsFollowupOwned, createDraftSequenceForAgent, saveDraftSequenceForAgent,
} from '@/lib/sequences-for-agents'
import { loadSequenceStats } from '@/lib/sequences/stats'
import { resolveAgentTrigger } from '@/lib/sequence-triggers-for-agents'
import { loadMarketingTemplate } from '@/lib/email-templates-for-agents'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const SEQ = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1e01'
const TPL = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1e02'
const BLOCKS = [{ type: 'paragraph', text: 'Hello {{first_name}}' }]

function auth(role = 'manager', perms = { email: true }) {
  const locations = [{ id: DUB, name: 'Dublin Studio', timezone: 'Europe/Dublin', organization_id: 'org-1' }]
  return {
    token: 't', clientId: 'c', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role, isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: role },
        assignmentsByLocation: { [DUB]: { role, permissions: { mcp_access: true, ...perms } } },
      },
      enabledOrgIds: ['org-1'], mcpAccessAnywhere: true,
    },
  }
}
const db = { rpc: vi.fn(async () => ({ data: [], error: null })), from: vi.fn() }
const run = (tool, input, role, perms) => runTool(tool, input, auth(role, perms), { db, nowMs: Date.UTC(2031, 6, 15) })

const email = (id, config) => ({ id, type: 'email', config })
const line = (...nodes) => ({
  version: 1, trigger: { type: 'manual', config: {} }, nodes,
  edges: nodes.map((n, i) => ({ from: i === 0 ? 'trigger' : nodes[i - 1].id, to: n.id })),
})
const sequence = (over = {}) => ({
  id: SEQ, location_id: DUB, name: 'Welcome', description: null, status: 'draft', trigger_type: 'manual', trigger_config: {},
  graph: null, draft_graph: null, sequence_steps: [], ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  // The tools must not query a table themselves; only the call log may.
  db.from.mockImplementation((table) => {
    if (table !== 'mcp_tool_calls') throw new Error(`a sequence tool must not query ${table} itself`)
    return { insert: async () => ({ error: null }) }
  })
  loadSequenceForAgent.mockResolvedValue(sequence())
  sequenceIsFollowupOwned.mockResolvedValue(false)
  saveDraftSequenceForAgent.mockResolvedValue({ id: SEQ, name: 'Welcome', status: 'draft' })
  createDraftSequenceForAgent.mockResolvedValue({ id: SEQ, name: 'Welcome', status: 'draft' })
  listSequencesForAgent.mockResolvedValue({ sequences: [], capped: false })
  resolveAgentTrigger.mockResolvedValue({ ok: true, trigger_type: 'tag_added', trigger_config: { tag: 'vip' }, warnings: [] })
  loadSequenceStats.mockResolvedValue({ ok: true, enrolments: { total: 4, active: 1, completed: 2, exited: 1, paused: 0 }, exit_reasons: { unsubscribed: 1 }, per_step: { st1: { sent: 4, opened: 2, clicked: 1, bounced: 0, complained: 0, failed: 0 } } })
})

describe('the registry and the gate', () => {
  it('lists the four sequence tools once; only the two draft tools write', () => {
    const writes = { list_email_sequences: false, get_email_sequence: false, create_email_sequence_draft: true, update_email_sequence_draft: true }
    for (const [name, w] of Object.entries(writes)) {
      const found = TOOLS.filter((t) => t.name === name)
      expect(found, name).toHaveLength(1)
      expect(found[0].writes, name).toBe(w)
    }
    expect(TOOLS.map((t) => t.name).filter((n) => /publish|activate|enrol/.test(n))).toEqual([])
  })

  it('needs the Email permission for every one of them', async () => {
    for (const [tool, input] of [[listEmailSequences, {}], [getEmailSequence, { sequence_id: SEQ }], [createEmailSequenceDraft, { name: 'A' }], [updateEmailSequenceDraft, { sequence_id: SEQ, name: 'A' }]]) {
      expect(await run(tool, input, 'manager', { email: false, whatsapp: true }), tool.name).toMatchObject({ ok: false, code: 'forbidden' })
    }
  })
})

describe('list_email_sequences and create_email_sequence_draft', () => {
  it('lists at this studio with the status asked for', async () => {
    await run(listEmailSequences, { status: 'active' })
    expect(listSequencesForAgent).toHaveBeenCalledWith(db, DUB, { status: 'active' })
  })

  it('creates an empty draft for this studio and person and says where it is switched on; it takes no status or engine trigger', async () => {
    expect(Object.keys(createEmailSequenceDraft.inputSchema.shape).sort()).toEqual(['description', 'name', 'studio_id', 'trigger'])
    const r = await run(createEmailSequenceDraft, { name: 'Welcome', status: 'active', trigger_type: 'contact_created', enabled: true })
    expect(r.ok).toBe(true)
    expect(createDraftSequenceForAgent).toHaveBeenCalledWith(db, { locationId: DUB, userId: ME, name: 'Welcome', description: undefined })
    expect(resolveAgentTrigger).not.toHaveBeenCalled()
    expect(r.data.sequence.trigger).toEqual({ type: 'manual' })
    expect(r.data.note).toMatch(/switched on in the CRM/)
  })

  it('creates a draft with a checked trigger: checked at THIS studio, stored as the engine columns, still a draft', async () => {
    createDraftSequenceForAgent.mockResolvedValue({ id: SEQ, name: 'Welcome', status: 'draft', trigger_type: 'tag_added', trigger_config: { tag: 'vip' } })
    const r = await run(createEmailSequenceDraft, { name: 'Welcome', trigger: { type: 'tag_added', tag: 'vip' } })
    expect(r.ok).toBe(true)
    expect(resolveAgentTrigger).toHaveBeenCalledWith(db, DUB, { type: 'tag_added', tag: 'vip' })
    expect(createDraftSequenceForAgent).toHaveBeenCalledWith(db, {
      locationId: DUB, userId: ME, name: 'Welcome', description: undefined, trigger: { trigger_type: 'tag_added', trigger_config: { tag: 'vip' } },
    })
    expect(r.data.sequence).toEqual({ id: SEQ, name: 'Welcome', status: 'draft', trigger: { type: 'tag_added', tag: 'vip' } })
    expect(r.data.warnings).toBeUndefined()
  })

  it('refuses a trigger that fails the check as invalid_input with the check\'s own sentence, and creates nothing', async () => {
    resolveAgentTrigger.mockResolvedValue({ ok: false, message: 'That trigger cannot be set here. One of: manual, tag_added' })
    for (const trigger of [{ type: 'anniversary' }, 'webhook']) {
      const r = await run(createEmailSequenceDraft, { name: 'Welcome', trigger })
      expect(r).toMatchObject({ ok: false, code: 'invalid_input', message: 'That trigger cannot be set here. One of: manual, tag_added' })
    }
    expect(createDraftSequenceForAgent).not.toHaveBeenCalled()
  })

  it('fails the call, creating nothing, when the studio\'s tags or boards cannot be read', async () => {
    resolveAgentTrigger.mockRejectedValue(new Error('down'))
    const r = await run(createEmailSequenceDraft, { name: 'Welcome', trigger: { type: 'tag_added', tag: 'vip' } })
    expect(r).toMatchObject({ ok: false, code: 'tool_failed' })
    expect(createDraftSequenceForAgent).not.toHaveBeenCalled()
  })

  it('passes a stage-clash warning on with the saved draft', async () => {
    resolveAgentTrigger.mockResolvedValue({ ok: true, trigger_type: 'pipeline_stage_change', trigger_config: { to_status: 'first_class' }, warnings: ['Leads · 1st Class already has a live sequence aimed at it: Old welcome.'] })
    const r = await run(createEmailSequenceDraft, { name: 'Welcome', trigger: { type: 'pipeline_stage_change', to_stage: 'first_class' } })
    expect(r.ok).toBe(true)
    expect(r.data.sequence.trigger).toEqual({ type: 'pipeline_stage_change', to_stage: 'first_class' })
    expect(r.data.warnings).toEqual(['Leads · 1st Class already has a live sequence aimed at it: Old welcome.'])
  })
})

describe('get_email_sequence', () => {
  it('shows what is live and the draft, and numbers to a manager with each step named', async () => {
    loadSequenceForAgent.mockResolvedValue(sequence({
      status: 'active',
      graph: line(email('n1', { subject: 'Hi', html_content: '<p>Hello</p>' })),
      draft_graph: line(email('n1', { subject: 'Hi v2', html_content: '<p>Hello again</p>' })),
      sequence_steps: [{ id: 'st1', step_order: 0, subject: 'Hi' }],
    }))
    const { data } = await run(getEmailSequence, { sequence_id: SEQ })
    expect(loadSequenceForAgent).toHaveBeenCalledWith(db, DUB, SEQ)
    expect(data.live.steps[0]).toMatchObject({ subject: 'Hi', body_text: 'Hello' })
    expect(data.unpublished_draft.steps[0]).toMatchObject({ subject: 'Hi v2' })
    expect(data.editable_from_claude).toBe(false)
    expect(data.not_editable_because).toMatch(/is active/)
    expect(data.numbers.enrolments.total).toBe(4)
    expect(data.numbers.email_steps).toEqual([{ step_order: 0, subject: 'Hi', sent: 4, opened: 2, clicked: 1, bounced: 0, complained: 0, failed: 0 }])
    expect(JSON.stringify(data)).not.toMatch(/<p>|contact_id|@/)
  })

  it('keeps the numbers from someone who is not a manager, and does not load them', async () => {
    const { data } = await run(getEmailSequence, { sequence_id: SEQ }, 'staff')
    expect(data.numbers).toBeNull()
    expect(loadSequenceStats).not.toHaveBeenCalled()
  })

  it('answers not_found for a sequence that is not at this studio, and fails when the numbers cannot be read', async () => {
    loadSequenceForAgent.mockResolvedValue(null)
    expect(await run(getEmailSequence, { sequence_id: SEQ })).toMatchObject({ ok: false, code: 'not_found' })
    loadSequenceForAgent.mockResolvedValue(sequence())
    loadSequenceStats.mockResolvedValue({ ok: false, error: 'down' })
    expect(await run(getEmailSequence, { sequence_id: SEQ })).toMatchObject({ ok: false, code: 'tool_failed' })
  })
})

describe('update_email_sequence_draft', () => {
  const steps = [{ type: 'email', subject: 'Welcome {{first_name}}', blocks: BLOCKS }, { type: 'wait', days: 2 }, { type: 'email', template_id: TPL }]

  it('saves a straight line of emails and waits as the unpublished draft, bodies rendered on the server', async () => {
    loadMarketingTemplate.mockResolvedValue({ id: TPL, name: 'Promo', subject: 'Promo subject' })
    const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, steps })
    expect(r).toMatchObject({ ok: true, data: { steps_saved: 3 } })
    expect(r.data.note).toMatch(/Nothing is sent and nobody is enrolled/)
    const arg = saveDraftSequenceForAgent.mock.calls[0][1]
    expect(arg).toMatchObject({ locationId: DUB, sequenceId: SEQ })
    const g = arg.draftGraph
    expect(g.nodes.map((n) => n.type)).toEqual(['email', 'wait', 'email'])
    expect(g.nodes[0].config.html_content).toContain('Hello {{first_name}}')
    expect(g.nodes[0].config.agent_blocks.blocks).toEqual(BLOCKS)
    expect(g.nodes[1].config).toEqual({ days: 2, hours: 0, minutes: 0 })
    expect(g.nodes[2].config).toEqual({ subject: 'Promo subject', html_content: null, template_id: TPL })
    expect(g.trigger).toEqual({ type: 'manual', config: {} })
    expect(loadMarketingTemplate).toHaveBeenCalledWith(db, DUB, TPL)
  })

  it('refuses a sequence that is not a draft, whatever is asked, and writes nothing', async () => {
    for (const status of ['active', 'paused', 'archived']) {
      loadSequenceForAgent.mockResolvedValue(sequence({ status }))
      const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, name: 'New name' })
      expect(r, status).toMatchObject({ ok: false, code: 'conflict' })
      expect(r.message).toContain(status)
    }
    expect(saveDraftSequenceForAgent).not.toHaveBeenCalled()
  })

  it('reports a sequence switched on between the read and the write as a conflict', async () => {
    saveDraftSequenceForAgent.mockResolvedValue(null)
    const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, name: 'New name' })
    expect(r).toMatchObject({ ok: false, code: 'conflict' })
    expect(r.message).toMatch(/no longer a draft/)
  })

  it('refuses a pipeline board\'s follow-up, and an ownership check that cannot be read', async () => {
    sequenceIsFollowupOwned.mockResolvedValue(true)
    expect(await run(updateEmailSequenceDraft, { sequence_id: SEQ, name: 'X' })).toMatchObject({ ok: false, code: 'conflict' })
    sequenceIsFollowupOwned.mockRejectedValue(new Error('down'))
    expect(await run(updateEmailSequenceDraft, { sequence_id: SEQ, name: 'X' })).toMatchObject({ ok: false, code: 'tool_failed' })
    expect(saveDraftSequenceForAgent).not.toHaveBeenCalled()
  })

  it('never flattens a draft that holds a WhatsApp step or a branch, but still lets it be renamed', async () => {
    const withWhatsApp = line(email('n1', { subject: 'Hi', html_content: '<p>x</p>' }), { id: 'n2', type: 'whatsapp', config: { template_id: 'w' } })
    loadSequenceForAgent.mockResolvedValue(sequence({ draft_graph: withWhatsApp }))
    const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, steps: [{ type: 'email', subject: 'Hi', blocks: BLOCKS }] })
    expect(r).toMatchObject({ ok: false, code: 'conflict' })
    expect(r.message).toMatch(/would lose them/)
    expect(saveDraftSequenceForAgent).not.toHaveBeenCalled()
    expect((await run(updateEmailSequenceDraft, { sequence_id: SEQ, name: 'Renamed' })).ok).toBe(true)
    expect(saveDraftSequenceForAgent.mock.calls[0][1].draftGraph).toBeUndefined()
  })

  it('refuses bad steps with the step named, and writes nothing', async () => {
    loadMarketingTemplate.mockResolvedValue(null)
    const cases = [
      [[{ type: 'wait', days: 0, hours: 0 }], 'invalid_input'],
      [[{ type: 'email', subject: 'Hi' }], 'invalid_input'],
      [[{ type: 'email', subject: 'Hi', blocks: BLOCKS, template_id: TPL }], 'invalid_input'],
      [[{ type: 'email', blocks: BLOCKS }], 'invalid_input'],
      [[{ type: 'email', subject: 'Hi {{nope}}', blocks: BLOCKS }], 'invalid_input'],
      [[{ type: 'email', subject: 'Hi', blocks: [{ type: 'paragraph', text: '{{nope}}' }] }], 'invalid_input'],
      [[{ type: 'email', template_id: TPL }], 'not_found'],
      [[{ type: 'whatsapp', template_id: TPL }], 'invalid_input'],
      [[], 'invalid_input'],
    ]
    for (const [bad, code] of cases) {
      expect(await run(updateEmailSequenceDraft, { sequence_id: SEQ, steps: bad }), JSON.stringify(bad)).toMatchObject({ ok: false, code })
    }
    expect(await run(updateEmailSequenceDraft, { sequence_id: SEQ })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(saveDraftSequenceForAgent).not.toHaveBeenCalled()
  })

  it('takes no status or enrolment input at all', () => {
    expect(Object.keys(updateEmailSequenceDraft.inputSchema.shape).sort()).toEqual(['description', 'name', 'sequence_id', 'steps', 'studio_id', 'trigger'])
  })
})

describe('update_email_sequence_draft: the trigger (MCPSEQTRIGGER.1)', () => {
  const TAG = { type: 'tag_added', tag: 'vip' }
  const STORED = { trigger_type: 'tag_added', trigger_config: { tag: 'vip' } }

  it('sets a checked trigger alone through the draft-pinned write, and says it is still a draft', async () => {
    const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, trigger: TAG })
    expect(r.ok).toBe(true)
    expect(resolveAgentTrigger).toHaveBeenCalledWith(db, DUB, TAG)
    expect(saveDraftSequenceForAgent).toHaveBeenCalledWith(db, { locationId: DUB, sequenceId: SEQ, name: undefined, description: undefined, draftGraph: undefined, trigger: STORED })
    expect(r.data.sequence).toEqual({ id: SEQ, name: 'Welcome', status: 'draft', trigger: TAG })
    expect(r.data.steps_saved).toBeUndefined()
    expect(r.data.note).toMatch(/Nothing is sent and nobody is enrolled/)
  })

  it('carries the new trigger into the graph it builds from steps', async () => {
    const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, trigger: TAG, steps: [{ type: 'email', subject: 'Hi', blocks: BLOCKS }] })
    expect(r.ok).toBe(true)
    const saved = saveDraftSequenceForAgent.mock.calls[0][1]
    expect(saved.trigger).toEqual(STORED)
    expect(saved.draftGraph.trigger).toEqual({ type: 'tag_added', config: { tag: 'vip' } })
    expect(r.data.steps_saved).toBe(1)
  })

  it('keeps an unpublished draft\'s own trigger in step without touching its steps, WhatsApp ones included', async () => {
    const graph = line(email('n1', { subject: 'Hi', html_content: '<p>x</p>' }), { id: 'n2', type: 'whatsapp', config: { template_id: 't' } })
    loadSequenceForAgent.mockResolvedValue(sequence({ draft_graph: graph }))
    const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, trigger: TAG })
    expect(r.ok).toBe(true)
    const saved = saveDraftSequenceForAgent.mock.calls[0][1]
    expect(saved.draftGraph.trigger).toEqual({ type: 'tag_added', config: { tag: 'vip' } })
    expect(saved.draftGraph.nodes).toEqual(graph.nodes)
    expect(saved.draftGraph.edges).toEqual(graph.edges)
  })

  it('refuses a trigger on a sequence that is not a draft, before any check, and writes nothing', async () => {
    for (const status of ['active', 'paused', 'archived']) {
      loadSequenceForAgent.mockResolvedValue(sequence({ status }))
      const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, trigger: TAG })
      expect(r, status).toMatchObject({ ok: false, code: 'conflict' })
    }
    expect(resolveAgentTrigger).not.toHaveBeenCalled()
    expect(saveDraftSequenceForAgent).not.toHaveBeenCalled()
  })

  it('refuses a trigger on a pipeline board\'s own follow-up', async () => {
    sequenceIsFollowupOwned.mockResolvedValue(true)
    expect(await run(updateEmailSequenceDraft, { sequence_id: SEQ, trigger: TAG })).toMatchObject({ ok: false, code: 'conflict' })
    expect(saveDraftSequenceForAgent).not.toHaveBeenCalled()
  })

  it('reports a sequence switched on between the read and the write as a conflict', async () => {
    saveDraftSequenceForAgent.mockResolvedValue(null)
    expect(await run(updateEmailSequenceDraft, { sequence_id: SEQ, trigger: TAG })).toMatchObject({ ok: false, code: 'conflict' })
  })

  it('does not replace a trigger the CRM set to something outside the list', async () => {
    for (const trigger_type of ['webhook', 'audience_match', 'anniversary', 'paid_trial_checkout_abandoned']) {
      loadSequenceForAgent.mockResolvedValue(sequence({ trigger_type, trigger_config: { anything: 1 } }))
      const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, trigger: { type: 'manual' } })
      expect(r, trigger_type).toMatchObject({ ok: false, code: 'conflict' })
      expect(r.message).toContain(trigger_type)
    }
    expect(resolveAgentTrigger).not.toHaveBeenCalled()
    expect(saveDraftSequenceForAgent).not.toHaveBeenCalled()
    // …but its name can still change, and the trigger is left alone.
    expect((await run(updateEmailSequenceDraft, { sequence_id: SEQ, name: 'New' })).ok).toBe(true)
    expect(saveDraftSequenceForAgent.mock.calls[0][1].trigger).toBeUndefined()
  })

  it('refuses a trigger that fails the check as invalid_input, and writes nothing', async () => {
    resolveAgentTrigger.mockResolvedValue({ ok: false, message: '"vipp" is not a tag at this studio. Tags here: vip.' })
    const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, name: 'New', trigger: { type: 'tag_added', tag: 'vipp' } })
    expect(r).toMatchObject({ ok: false, code: 'invalid_input', message: '"vipp" is not a tag at this studio. Tags here: vip.' })
    expect(saveDraftSequenceForAgent).not.toHaveBeenCalled()
  })

  it('passes warnings on, and leaves the trigger alone when none is given', async () => {
    resolveAgentTrigger.mockResolvedValue({ ok: true, trigger_type: 'pipeline_stage_change', trigger_config: { to_status: 'first_class' }, warnings: ['clash'] })
    const r = await run(updateEmailSequenceDraft, { sequence_id: SEQ, trigger: { type: 'pipeline_stage_change', to_stage: 'first_class' } })
    expect(r.data.warnings).toEqual(['clash'])
    vi.clearAllMocks()
    saveDraftSequenceForAgent.mockResolvedValue({ id: SEQ, name: 'New', status: 'draft' })
    loadSequenceForAgent.mockResolvedValue(sequence({ trigger_type: 'contact_created' }))
    const renamed = await run(updateEmailSequenceDraft, { sequence_id: SEQ, name: 'New' })
    expect(resolveAgentTrigger).not.toHaveBeenCalled()
    expect(saveDraftSequenceForAgent.mock.calls[0][1].trigger).toBeUndefined()
    expect(renamed.data.sequence.trigger).toEqual({ type: 'contact_created' })
  })
})

describe('get_email_sequence: the trigger (MCPSEQTRIGGER.1)', () => {
  it('returns the trigger in the shape the draft tools take', async () => {
    loadSequenceForAgent.mockResolvedValue(sequence({ trigger_type: 'pipeline_stage_change', trigger_config: { to_status: 'first_class', from_status: 'new_lead' } }))
    const r = await run(getEmailSequence, { sequence_id: SEQ })
    expect(r.data.sequence.trigger).toEqual({ type: 'pipeline_stage_change', to_stage: 'first_class', from_stage: 'new_lead' })
    expect(r.data.trigger_settable_from_claude).toBe(true)
    loadSequenceForAgent.mockResolvedValue(sequence({ trigger_type: 'un1t_paid_trial_purchased' }))
    expect((await run(getEmailSequence, { sequence_id: SEQ })).data.sequence.trigger).toEqual({ type: 'paid_trial_purchased' })
  })

  it('names a CRM-only trigger without its config, and says a live or board-owned one cannot be set', async () => {
    loadSequenceForAgent.mockResolvedValue(sequence({ trigger_type: 'webhook', trigger_config: { secret: 'x' } }))
    const crm = await run(getEmailSequence, { sequence_id: SEQ })
    expect(crm.data.sequence.trigger).toEqual({ type: 'set_in_crm', crm_trigger: 'webhook' })
    expect(crm.data.trigger_settable_from_claude).toBe(false)
    loadSequenceForAgent.mockResolvedValue(sequence({ status: 'active', trigger_type: 'tag_added', trigger_config: { tag: 'vip' } }))
    expect((await run(getEmailSequence, { sequence_id: SEQ })).data.trigger_settable_from_claude).toBe(false)
    loadSequenceForAgent.mockResolvedValue(sequence())
    sequenceIsFollowupOwned.mockResolvedValue(true)
    expect((await run(getEmailSequence, { sequence_id: SEQ })).data.trigger_settable_from_claude).toBe(false)
  })
})
