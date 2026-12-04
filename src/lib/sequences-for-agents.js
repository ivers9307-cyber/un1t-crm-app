// MCPWRITES.2 part C — sequences for the staff MCP tools. Richard, 30 Nov
// 2026: Claude may READ sequences and their numbers, and BUILD OR CHANGE A
// DRAFT made of emails and waits. Switching one on, and anything on a live
// one, stays in the CRM's builder: that press is the approval.
//
// So the ONLY writes in this file are:
//   1. an INSERT of a sequence with status 'draft';
//   2. an UPDATE of name / description / draft_graph / trigger on a row pinned
//      to this studio AND `status = 'draft'`.
// Nothing here publishes (publishSequence, the publish_sequence_steps RPC),
// writes sequence_steps, sets a status, or enrols anyone.
// src/lib/sequences-for-agents.test.js pins that by reading this source, and
// the tool guard forbids these tables in src/lib/agent-tools/, so this file is
// the one place an agent's sequence access can be.
//
// A draft's graph does nothing by itself: the runner reads only published
// sequence_steps, and triggers fire only for status 'active'.
//
// MCPSEQTRIGGER.1 (Richard, 1 Dec 2026) — the trigger (what starts the
// sequence) may be set on a DRAFT, from a short fixed list only. Trigger config
// has no per-type validation anywhere in the engine, and a wrong one is silent,
// so the check against the studio's real tags and boards is
// resolveAgentTrigger (sequence-triggers-for-agents.js), and both writes here
// refuse an engine type outside AGENT_TRIGGER_ENGINE_TYPES whoever calls them.
// Any other trigger is chosen by a person in the builder.

import { parseGraphShape, TRIGGER_SOURCE_ID } from '@/lib/sequences/graph/schema'
import { validateGraph } from '@/lib/sequences/graph/validate'
import { resolveSequenceGraph } from '@/lib/sequences/graph/persist'
import { emailBodyText } from '@/lib/email-body-text'

export const SEQUENCE_LIST_CAP = 50
export const SEQUENCE_STEP_CAP = 30
export const STEP_TEXT_CAP = 4000
/** The node types an agent's draft may hold. */
export const AGENT_NODE_TYPES = Object.freeze(['email', 'wait'])
export const SEQUENCE_STATUSES = Object.freeze(['draft', 'active', 'paused', 'archived'])
/**
 * The engine trigger types an agent's write may store (the two paid-trial
 * ones are one choice to the agent, picked by the studio's own board).
 */
export const AGENT_TRIGGER_ENGINE_TYPES = Object.freeze([
  'manual', 'tag_added', 'pipeline_stage_change', 'contact_created', 'paid_trial_checkout_purchased', 'un1t_paid_trial_purchased',
])
const PAID_TRIAL_TYPES = AGENT_TRIGGER_ENGINE_TYPES.slice(4)
const MANUAL_TRIGGER = Object.freeze({ trigger_type: 'manual', trigger_config: {} })

/** The trigger columns for a write, or a throw: never a type outside the list. */
function triggerColumns(trigger) {
  const type = trigger?.trigger_type
  const config = trigger?.trigger_config
  if (!AGENT_TRIGGER_ENGINE_TYPES.includes(type)) throw new Error('This trigger is not one an agent may set.')
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('A trigger needs a config object.')
  return { type, config }
}

const LIST_COLUMNS = 'id, name, description, status, trigger_type, draft_graph, updated_at, sequence_steps(count)'
const DETAIL_COLUMNS = 'id, location_id, name, description, status, trigger_type, trigger_config, graph, draft_graph, updated_at, '
  + 'sequence_steps(id, step_order, step_type, graph_node_id, subject, html_content, template_id, delay_days, delay_hours, delay_minutes, config)'

/** The studio's sequences, most recently changed first: `{ sequences, capped }`. */
export async function listSequencesForAgent(db, locationId, { status } = {}) {
  let query = db.from('email_sequences').select(LIST_COLUMNS).eq('location_id', locationId)
  if (status) query = query.eq('status', status)
  const { data, error } = await query.order('updated_at', { ascending: false }).limit(SEQUENCE_LIST_CAP + 1)
  if (error) throw new Error(`Failed to load sequences: ${error.message}`)
  const rows = data || []
  return {
    capped: rows.length > SEQUENCE_LIST_CAP,
    sequences: rows.slice(0, SEQUENCE_LIST_CAP).map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description ?? null,
      status: r.status,
      // The two paid-trial types are one name to an agent (as get_email_sequence says it).
      trigger: PAID_TRIAL_TYPES.includes(r.trigger_type) ? 'paid_trial_purchased' : (r.trigger_type || 'manual'),
      published_steps: r.sequence_steps?.[0]?.count ?? 0,
      has_unpublished_draft: r.draft_graph != null,
    })),
  }
}

/** One sequence at THIS studio, or null (another studio's id and a random uuid answer the same). */
export async function loadSequenceForAgent(db, locationId, sequenceId) {
  const { data, error } = await db.from('email_sequences')
    .select(DETAIL_COLUMNS)
    .eq('id', sequenceId)
    .eq('location_id', locationId)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the sequence: ${error.message}`)
  return data ?? null
}

/**
 * Is this sequence a pipeline board's own follow-up? Those are changed in
 * Settings → Pipelines only. Fails closed: an unreadable check throws.
 */
export async function sequenceIsFollowupOwned(db, locationId, sequenceId) {
  const { data, error } = await db.from('pipeline_stage_followups')
    .select('id')
    .eq('sequence_id', sequenceId)
    .eq('location_id', locationId)
    .limit(1)
  if (error) throw new Error(`Failed to check who owns the sequence: ${error.message}`)
  return (data || []).length > 0
}

/**
 * A graph's nodes in the order they run, when it is a straight line from the
 * trigger; null when it branches, loops or has a stray node.
 */
export function linearNodes(graph) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : []
  const edges = Array.isArray(graph?.edges) ? graph.edges : []
  if (nodes.length === 0) return []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const next = new Map()
  for (const e of edges) {
    if (next.has(e.from)) return null
    next.set(e.from, e.to)
  }
  const out = []
  const seen = new Set()
  for (let cur = next.get(TRIGGER_SOURCE_ID); cur != null; cur = next.get(cur)) {
    if (seen.has(cur) || !byId.has(cur)) return null
    seen.add(cur)
    out.push(byId.get(cur))
  }
  return out.length === nodes.length ? out : null
}

/** True when an agent can rewrite this graph without losing anything: a straight line of emails and waits. */
export function graphIsAgentExpressible(graph) {
  if (!graph) return true
  const line = linearNodes(graph)
  return line != null && line.every((n) => AGENT_NODE_TYPES.includes(n.type))
}

function describeNode(node, position) {
  const c = node.config || {}
  const base = { step: position, type: node.type }
  if (node.type === 'wait') return { ...base, wait: { days: c.days ?? 0, hours: c.hours ?? 0, minutes: c.minutes ?? 0 } }
  if (node.type === 'email') {
    const body = c.html_content ? emailBodyText(c.html_content, { cap: STEP_TEXT_CAP }) : null
    return {
      ...base,
      subject: c.subject ?? null,
      template_id: c.template_id ?? null,
      // The blocks an agent wrote, when it wrote this step; else the wording as plain text.
      ...(c.agent_blocks?.blocks ? { blocks: c.agent_blocks.blocks } : {}),
      ...(body ? { body_text: body.text, body_text_truncated: body.truncated } : {}),
    }
  }
  // Anything else (WhatsApp, a branch, a tag, a task …) is named, not opened.
  return base
}

/**
 * A graph as a list an agent can read. `linear` false means it branches: the
 * steps are then listed in stored order, not run order.
 */
export function describeGraph(graph) {
  if (!graph) return null
  const line = linearNodes(graph)
  const nodes = line ?? (Array.isArray(graph.nodes) ? graph.nodes : [])
  return { linear: line != null, steps: nodes.map((n, i) => describeNode(n, i + 1)) }
}

/** What is live (published), ignoring any unpublished draft. */
export const publishedGraphOf = (sequence) => (
  sequence.graph || (sequence.sequence_steps || []).length ? resolveSequenceGraph(sequence, { preferDraft: false }) : null
)

/**
 * A straight-line graph from an agent's steps. Each step is
 * `{ type: 'wait', days, hours }` or `{ type: 'email', config }` where config
 * is already rendered and validated by the tool. The trigger is carried over
 * from the row untouched. Returns `{ ok, graph } | { ok: false, errors }`,
 * judged by the builder's own shape and publish validation, so a draft saved
 * here is one the builder can publish.
 */
export function buildLinearGraph(sequence, steps) {
  const nodes = steps.map((s, i) => ({ id: `n${i + 1}`, type: s.type, config: s.config }))
  const edges = nodes.map((n, i) => ({ from: i === 0 ? TRIGGER_SOURCE_ID : nodes[i - 1].id, to: n.id }))
  const graph = {
    version: 1,
    trigger: { type: sequence.trigger_type || 'manual', config: sequence.trigger_config && typeof sequence.trigger_config === 'object' && !Array.isArray(sequence.trigger_config) ? sequence.trigger_config : {} },
    nodes,
    edges,
  }
  const shape = parseGraphShape(graph)
  if (!shape.ok) return { ok: false, errors: [shape.error.message] }
  const checked = validateGraph(shape.data)
  if (!checked.ok) return { ok: false, errors: checked.errors.map((e) => e.message) }
  return { ok: true, graph: shape.data }
}

/**
 * WRITE 1 of 2 — a new sequence, always a draft. `trigger` is one
 * resolveAgentTrigger checked (`{ trigger_type, trigger_config }`); without
 * it, the manual trigger.
 */
export async function createDraftSequenceForAgent(db, { locationId, userId, name, description, trigger }) {
  const starts = triggerColumns(trigger ?? MANUAL_TRIGGER)
  const { data, error } = await db.from('email_sequences').insert({
    name,
    description: description ?? null,
    trigger_type: starts.type,
    trigger_config: starts.config,
    status: 'draft',
    location_id: locationId,
    created_by: userId,
  }).select('id, name, description, status, trigger_type, trigger_config').single()
  if (error || !data) throw new Error(`Failed to create the sequence: ${error?.message || 'no row returned'}`)
  return data
}

/**
 * WRITE 2 of 2 — name, description, the unpublished draft and the trigger (one
 * resolveAgentTrigger checked) of a sequence that is STILL A DRAFT at this studio. Pinned to `status = 'draft'` in the
 * write itself: a sequence switched on between the caller's read and this
 * write matches nothing and comes back null, never changed.
 *
 * @param {{ locationId: string, sequenceId: string, name?: string, description?: string|null, draftGraph?: object, trigger?: { trigger_type: string, trigger_config: object } }} args
 * @returns {Promise<{ id: string, name: string, status: string, trigger_type: string, trigger_config: object } | null>}
 */
export async function saveDraftSequenceForAgent(db, { locationId, sequenceId, name, description, draftGraph, trigger }) {
  const patch = {}
  if (name !== undefined) patch.name = name
  if (description !== undefined) patch.description = description
  if (draftGraph !== undefined) patch.draft_graph = draftGraph
  if (trigger !== undefined) {
    const starts = triggerColumns(trigger)
    patch.trigger_type = starts.type
    patch.trigger_config = starts.config
  }
  const { data, error } = await db.from('email_sequences')
    .update(patch)
    .eq('id', sequenceId)
    .eq('location_id', locationId)
    .eq('status', 'draft')
    .select('id, name, status, trigger_type, trigger_config')
  if (error) throw new Error(`Failed to save the sequence draft: ${error.message}`)
  return Array.isArray(data) && data.length ? data[0] : null
}
