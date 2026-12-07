// MCPSEQTRIGGER.1 — what may start a sequence an agent drafts. Richard, 1 Dec
// 2026: a short FIXED list, each checked against the studio's real data; he
// rejected "any trigger the CRM offers". The engine has no per-type check of
// trigger config and a wrong one is silent (the sequence goes live and enrols
// nobody), so the check is here, before anything is written.
//
//   agent shape                                   engine columns
//   { type: 'manual' }                            manual, {}
//   { type: 'tag_added', tag }                    tag_added, { tag }
//   { type: 'pipeline_stage_change', to_stage,    pipeline_stage_change,
//     from_stage? }                                 { to_status, from_status? }
//   { type: 'contact_created' }                   contact_created, {}
//   { type: 'paid_trial_purchased' }              paid_trial_checkout_purchased
//                                                 or un1t_paid_trial_purchased, {}
//
// The config keys are the ones src/lib/sequences/triggers.js reads. A trigger
// on a draft does nothing: every trigger reads `status = 'active'` only, and a
// person switches the sequence on in the CRM.
//
// This file only READS (the studio's tags and boards). The writes stay in
// sequences-for-agents.js, which refuses an engine type outside the list.

import { loadStageCoverage, ENTRY_TRIGGERS_BY_MODULE } from '@/lib/pipeline-stage-coverage'
import { studioTagVocabulary } from '@/lib/studio-tag-vocabulary'
import { AGENT_TRIGGER_ENGINE_TYPES } from '@/lib/sequences-for-agents'

/** The types an agent may name, in the order the help lists them. */
export const AGENT_TRIGGER_TYPES = Object.freeze(['manual', 'tag_added', 'pipeline_stage_change', 'contact_created', 'paid_trial_purchased'])

export const AGENT_TRIGGER_HELP = 'What starts the sequence once a person switches it on. One of: '
  + '{ "type": "manual" } (nobody, until a person enrols them); '
  + '{ "type": "tag_added", "tag": "<a tag this studio already uses>" } (the exact tag is added to a contact); '
  + '{ "type": "pipeline_stage_change", "to_stage": "<stage slug from list_pipeline>", "from_stage": "<optional stage slug>" } '
  + '(a contact moves into that stage; someone created straight onto a board\'s first stage has not moved); '
  + '{ "type": "contact_created" } (a new lead made by staff, the website form, an agent tool or Glofox; never an import); '
  + '{ "type": "paid_trial_purchased" } (someone pays for the paid trial at a studio with a paid-trial board).'

const ALLOWED_KEYS = Object.freeze({
  manual: ['type'],
  tag_added: ['type', 'tag'],
  pipeline_stage_change: ['type', 'to_stage', 'from_stage'],
  contact_created: ['type'],
  paid_trial_purchased: ['type'],
})
const PAID_TRIAL_MODULES = Object.freeze(['paid_trial', 'paid_trial_un1t'])
const PAID_TRIAL_ENGINE_TYPES = PAID_TRIAL_MODULES.map((m) => ENTRY_TRIGGERS_BY_MODULE[m][0])
const NAMED_CAP = 40

const refuse = (message) => ({ ok: false, message })
const accept = (trigger_type, trigger_config = {}, warnings = []) => {
  // Belt and braces: the list and the write's own allow-list must agree.
  if (!AGENT_TRIGGER_ENGINE_TYPES.includes(trigger_type)) throw new Error(`Trigger type ${trigger_type} is not one an agent may set.`)
  return { ok: true, trigger_type, trigger_config, warnings }
}
const text = (v) => (typeof v === 'string' ? v.trim() : '')
const some = (list) => (list.length > NAMED_CAP ? `${list.slice(0, NAMED_CAP).join(', ')} and ${list.length - NAMED_CAP} more` : list.join(', '))

async function resolveTag(db, locationId, trigger) {
  // Throws when the tags cannot be read: a failed call, never "allowed".
  const vocabulary = await studioTagVocabulary(db, locationId)
  const known = vocabulary.map((v) => v.tag)
  const tag = text(trigger.tag)
  if (tag && known.includes(tag)) return accept('tag_added', { tag })
  const said = tag ? `"${tag}" is not a tag at this studio` : 'tag_added needs a tag'
  return refuse(`${said}. It must match exactly, capitals included. Tags here: ${some(known) || 'none yet'}.`)
}

async function resolveStage(db, locationId, trigger) {
  const coverage = await loadStageCoverage(db, locationId)
  if (!coverage.ok) throw new Error(`Failed to read the studio's pipeline stages: ${coverage.error}`)
  /** slug -> [{ board, stage }] */
  const bySlug = new Map()
  for (const board of coverage.boards) {
    for (const stage of board.stages) bySlug.set(stage.slug, [...(bySlug.get(stage.slug) || []), { board, stage }])
  }
  if (bySlug.size === 0) return refuse('This studio has no switched-on pipeline board, so no stage can start a sequence here.')
  const real = `Stages here: ${some([...bySlug].map(([slug, at]) => `${slug} (${at.map((a) => `${a.board.name} · ${a.stage.name}`).join(', ')})`))}.`

  const to = text(trigger.to_stage)
  if (!to) return refuse(`pipeline_stage_change needs to_stage, the slug of the stage a contact moves into. ${real}`)
  if (!bySlug.has(to)) return refuse(`"${to}" is not a stage on a switched-on board at this studio. ${real}`)
  const hasFrom = trigger.from_stage !== undefined && trigger.from_stage !== null
  const from = text(trigger.from_stage)
  if (hasFrom && !bySlug.has(from)) return refuse(`from_stage "${from}" is not a stage on a switched-on board at this studio. ${real}`)
  if (hasFrom && from === to) return refuse('from_stage and to_stage are the same stage, so nobody would ever move from one to the other.')

  // Richard, 1 Dec 2026: a stage that already has a follow-up is saved, with a warning.
  const warnings = []
  const at = bySlug.get(to)
  if (at.length > 1) {
    warnings.push(`The stage "${to}" is on more than one board (${at.map((a) => a.board.name).join(', ')}); a move into it on any of them starts this sequence.`)
  }
  for (const { board, stage } of at) {
    if (stage.followupStates.length) {
      warnings.push(`${board.name} · ${stage.name} already has the board's own follow-up (${[...new Set(stage.followupStates.map((f) => f.state))].join(', ')}). Switched on, this sequence would run as well.`)
    }
    if (stage.followups.length) {
      warnings.push(`${board.name} · ${stage.name} already has a live sequence aimed at it: ${stage.followups.map((f) => f.name).join(', ')}. Switched on, this sequence would run as well.`)
    }
  }
  return accept('pipeline_stage_change', { to_status: to, ...(hasFrom ? { from_status: from } : {}) }, warnings)
}

async function resolvePaidTrial(db, locationId) {
  const { data, error } = await db.from('pipelines')
    .select('id, name, module')
    .eq('location_id', locationId)
    .eq('enabled', true)
    .in('module', PAID_TRIAL_MODULES)
    .order('name', { ascending: true })
    .limit(20)
  if (error) throw new Error(`Failed to read the studio's pipeline boards: ${error.message}`)
  const modules = [...new Set((data || []).map((b) => b.module))]
  if (modules.length === 0) {
    return refuse('This studio has no switched-on paid-trial board, so a paid-trial purchase cannot start a sequence here. Choose another trigger, or set it in the CRM.')
  }
  if (modules.length > 1) {
    return refuse('This studio has both kinds of paid-trial board (its own checkout and un1t.online), so which purchase starts the sequence has to be chosen in the CRM.')
  }
  return accept(ENTRY_TRIGGERS_BY_MODULE[modules[0]][0])
}

/**
 * Check an agent's trigger against this studio and translate it to the
 * engine's columns.
 *
 * @returns {Promise<{ ok: true, trigger_type: string, trigger_config: object, warnings: string[] } | { ok: false, message: string }>}
 *   `ok: false` is the person's to fix (invalid_input). A studio read that
 *   fails THROWS: it is a failed call, never "unknown, so allowed".
 */
export async function resolveAgentTrigger(db, locationId, trigger) {
  const isObject = trigger && typeof trigger === 'object' && !Array.isArray(trigger)
  if (!isObject || !AGENT_TRIGGER_TYPES.includes(trigger.type)) {
    return refuse(`That trigger cannot be set here; any other is chosen in the CRM. ${AGENT_TRIGGER_HELP}`)
  }
  const extra = Object.keys(trigger).filter((k) => !ALLOWED_KEYS[trigger.type].includes(k))
  if (extra.length) {
    return refuse(`A ${trigger.type} trigger does not take ${extra.join(', ')}. ${AGENT_TRIGGER_HELP}`)
  }
  switch (trigger.type) {
    case 'manual': return accept('manual')
    case 'contact_created': return accept('contact_created')
    case 'tag_added': return resolveTag(db, locationId, trigger)
    case 'pipeline_stage_change': return resolveStage(db, locationId, trigger)
    default: return resolvePaidTrial(db, locationId)
  }
}

/** The engine's type under the name the tools use; a type outside the list keeps its own. */
export function agentTriggerTypeName(engineType) {
  if (!engineType) return 'manual'
  return PAID_TRIAL_ENGINE_TYPES.includes(engineType) ? 'paid_trial_purchased' : engineType
}

/** True when an agent may replace this row's trigger: it is one of the list's own. */
export const triggerIsAgentSettable = (row) => AGENT_TRIGGER_ENGINE_TYPES.includes(row?.trigger_type || 'manual')

/**
 * A row's trigger in the shape the tools take. A trigger outside the list is
 * named, not opened: `{ type: 'set_in_crm', crm_trigger }`.
 */
export function describeAgentTrigger(row) {
  const engineType = row?.trigger_type || 'manual'
  const cfg = row?.trigger_config && typeof row.trigger_config === 'object' && !Array.isArray(row.trigger_config) ? row.trigger_config : {}
  if (!AGENT_TRIGGER_ENGINE_TYPES.includes(engineType)) return { type: 'set_in_crm', crm_trigger: engineType }
  const type = agentTriggerTypeName(engineType)
  if (type === 'tag_added') return { type, tag: cfg.tag ?? null }
  if (type === 'pipeline_stage_change') return { type, to_stage: cfg.to_status ?? null, ...(cfg.from_status ? { from_stage: cfg.from_status } : {}) }
  return { type }
}
