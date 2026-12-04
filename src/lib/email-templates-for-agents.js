// MCPEMAIL.2 — the email templates Claude may see and use. `email_templates`
// holds marketing designs AND the booking/event confirmations and reminders
// the CRM sends on its own; only the marketing ones are offered. A template
// is withheld when its category is transactional/reminder, or when an event
// type (confirmation, per-reminder) or a race event (confirmation, reminder)
// at the studio points at it. A failed read of any of those links throws:
// never list templates on a guess about what is linked.

import { createHash } from 'node:crypto'
import { TRIAL_PURCHASE_EMAIL_TEMPLATES } from './trial-purchase-emails'
import { PURCHASE_EMAIL_TEMPLATES } from './offer-purchase-emails'
import { MEMBER_APP_SIGN_IN_TEMPLATE } from './member-app-sign-in-email'

export const EXCLUDED_TEMPLATE_CATEGORIES = ['transactional', 'reminder']
export const isExcludedTemplateCategory = (c) => EXCLUDED_TEMPLATE_CATEGORIES.includes(String(c ?? '').trim().toLowerCase())

// Templates the CRM's own automatic emails look up BY NAME at the studio.
export const EXCLUDED_TEMPLATE_NAMES = Object.freeze([
  ...Object.values(TRIAL_PURCHASE_EMAIL_TEMPLATES),
  ...Object.values(PURCHASE_EMAIL_TEMPLATES),
  MEMBER_APP_SIGN_IN_TEMPLATE,
])

const TEMPLATE_CAP = 50
const PAGE = 1000
const IN_CHUNK = 200

// Every row of a query, paged under PostgREST's 1,000-row cap (ordered by id).
async function allRows(build) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order('id').range(from, from + PAGE - 1)
    if (error) throw new Error(`Failed to read linked email templates: ${error.message}`)
    const rows = data || []
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

/** Every template id a confirmation or reminder column at the studio references. */
export async function usedTemplateIds(db, locationId) {
  const used = new Set()
  const add = (v) => { if (v) used.add(v) }

  const eventTypes = await allRows(() => db.from('event_types')
    .select('id, confirmation_email_template_id').eq('location_id', locationId))
  for (const r of eventTypes) add(r.confirmation_email_template_id)

  // event_type_reminders has no location_id: scope it by the studio's event types.
  const ids = eventTypes.map((r) => r.id)
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK)
    const rows = await allRows(() => db.from('event_type_reminders')
      .select('id, email_template_id').in('event_type_id', chunk))
    for (const r of rows) add(r.email_template_id)
  }

  const races = await allRows(() => db.from('race_events')
    .select('id, confirmation_email_template_id, reminder_email_template_id').eq('location_id', locationId))
  for (const r of races) { add(r.confirmation_email_template_id); add(r.reminder_email_template_id) }

  return used
}

const isExcludedCategory = (c) => EXCLUDED_TEMPLATE_CATEGORIES.includes(String(c ?? '').toLowerCase())
const isExcluded = (t) => isExcludedCategory(t.category) || EXCLUDED_TEMPLATE_NAMES.includes(t.name)

const sha256 = (html) => createHash('sha256').update(String(html ?? ''), 'utf8').digest('hex')

/** True when the stored body is exactly what an agent's blocks rendered to (nobody changed it in the CRM since). */
export function templateBodyIsAgents(row) {
  return !!row?.agent_blocks && sha256(row.html_content) === row.agent_blocks.html_sha256
}

/**
 * MCPWRITES.2 — a name the CRM's own automatic emails look a template up by
 * (purchase, trial, app sign-in). A template created with, or renamed to, one
 * of these would start going out on its own with no press, or make the lookup
 * ambiguous. Compared trimmed and case-insensitively.
 */
export function isReservedTemplateName(name) {
  const n = String(name ?? '').trim().toLowerCase()
  return EXCLUDED_TEMPLATE_NAMES.some((x) => String(x).trim().toLowerCase() === n)
}

/**
 * MCPWRITES.2 — every template id a SEQUENCE at the studio refers to, whatever
 * the sequence's status: a published step (sequence_steps.template_id) or an
 * email node of the published or the unpublished graph. The runner reads a
 * step's template LIVE at send time (src/lib/sequences/steps.js), so changing
 * one of these changes what an automatic sequence sends with nobody approving
 * it. A failed read throws: never judge "not in use" on a guess.
 */
export async function sequenceTemplateIds(db, locationId) {
  const used = new Set()
  const add = (v) => { if (v) used.add(v) }
  const sequences = await allRows(() => db.from('email_sequences')
    .select('id, graph, draft_graph').eq('location_id', locationId))
  for (const seq of sequences) {
    for (const graph of [seq.graph, seq.draft_graph]) {
      for (const node of (Array.isArray(graph?.nodes) ? graph.nodes : [])) add(node?.config?.template_id)
    }
  }
  const ids = sequences.map((r) => r.id)
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK)
    const rows = await allRows(() => db.from('sequence_steps')
      .select('id, template_id').in('sequence_id', chunk).not('template_id', 'is', null))
    for (const r of rows) add(r.template_id)
  }
  return used
}

/** The studio's marketing templates, by name: `{ templates (at most 50), capped }`. */
export async function listMarketingTemplates(db, locationId) {
  const used = await usedTemplateIds(db, locationId)
  const inSequence = await sequenceTemplateIds(db, locationId)
  const rows = await allRows(() => db.from('email_templates')
    .select('id, name, subject, category, description, html_content, agent_blocks').eq('location_id', locationId))
  const kept = rows
    .filter((t) => !isExcluded(t) && !used.has(t.id))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)))
  return {
    capped: kept.length > TEMPLATE_CAP,
    templates: kept.slice(0, TEMPLATE_CAP).map((t) => ({
      id: t.id, name: t.name, subject: t.subject ?? null, category: t.category ?? null, description: t.description ?? null,
      // MCPWRITES.2 — update_email_template refuses a template a sequence uses;
      // a body an agent did not write is replaced whole (replace_body), never edited.
      editable_from_claude: !inSequence.has(t.id),
      ...(inSequence.has(t.id) ? { not_editable_because: 'A sequence uses this template. Edit it in the CRM.' } : {}),
      body_written_by_claude: templateBodyIsAgents(t),
    })),
  }
}

/** One marketing template at the studio, or null (other studio, excluded, or linked). */
export async function loadMarketingTemplate(db, locationId, templateId) {
  const { data, error } = await db.from('email_templates')
    .select('id, name, subject, category, description, html_content, design_json, agent_blocks')
    .eq('id', templateId).eq('location_id', locationId).maybeSingle()
  if (error) throw new Error(`Failed to load the email template: ${error.message}`)
  if (!data || isExcluded(data)) return null
  const used = await usedTemplateIds(db, locationId)
  if (used.has(data.id)) return null
  return {
    id: data.id, name: data.name, subject: data.subject ?? null, html_content: data.html_content ?? '', design_json: data.design_json ?? null,
    category: data.category ?? null, description: data.description ?? null,
    // The blocks only while they still describe the stored body.
    agent_blocks: templateBodyIsAgents(data) ? data.agent_blocks : null,
  }
}

const TEMPLATE_RESULT = 'id, name, subject, category, description'

/**
 * MCPWRITES.2 — create a studio template for an agent. The caller has rendered
 * the body from validated blocks and refused a reserved name and an excluded
 * category. design_json stays null: the body is code, not a visual design.
 */
export async function createAgentTemplate(db, { locationId, userId, name, description, category, subject, html_content, agent_blocks }) {
  const { data, error } = await db.from('email_templates').insert({
    location_id: locationId,
    created_by: userId,
    name,
    description: description ?? null,
    category: category || 'general',
    subject: subject ?? null,
    design_json: null,
    html_content,
    agent_blocks,
  }).select(TEMPLATE_RESULT).single()
  if (error || !data) throw new Error(`Failed to create the email template: ${error?.message || 'no row returned'}`)
  return data
}

/**
 * MCPWRITES.2 — update a studio template for an agent, pinned to the studio.
 * The caller has loaded it with loadMarketingTemplate (so it is a marketing
 * template here) and checked sequenceTemplateIds. Zero rows is `null`.
 */
export async function updateAgentTemplate(db, { locationId, templateId, patch }) {
  const { data, error } = await db.from('email_templates')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', templateId)
    .eq('location_id', locationId)
    .select(TEMPLATE_RESULT)
  if (error) throw new Error(`Failed to update the email template: ${error.message}`)
  return Array.isArray(data) && data.length ? data[0] : null
}
