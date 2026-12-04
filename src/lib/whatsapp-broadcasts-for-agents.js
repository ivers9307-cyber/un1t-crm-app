// MCPWABROADCAST.1 — what an agent may do with WhatsApp broadcasts: PREPARE.
// Richard, 30 Nov 2026: Claude drafts, a person presses Send in the CRM.
//
// Every query the staff MCP tools make on `whatsapp_templates`,
// `whatsapp_broadcasts` and `whatsapp_broadcast_recipients` lives here, so
// there is one file to audit; the tool files in src/lib/agent-tools/ never
// name a `whatsapp_*` table (tests/agent-tools-guard.test.js) and never import
// `@/lib/whatsapp`.
//
// The fence, policed by tests/whatsapp-broadcasts-for-agents-guard.test.js:
//   - The ONLY writes are (1) an INSERT of a broadcast with status 'draft',
//     no scheduled time, marked `created_via: 'mcp'`; (2) an UPDATE of name /
//     template / variables / audience / the reply-handling flag / the pace /
//     the asked-for send time on a row pinned in the write to this studio,
//     `status = 'draft'` and `paused_at IS NULL`; (3) the DISCARD: an UPDATE
//     to `status: 'cancelled'` pinned the same way AND to `created_via =
//     'mcp'`, so only an unsent draft an agent made can be discarded.
//     No delete, upsert or rpc. No status but 'draft' and 'cancelled' is ever
//     written, and `scheduled_at` is only ever written as null.
//   - The send time a person asked for is kept in `requested_send_at` (mig
//     883), which NOTHING sends on: the cron reads status + scheduled_at. A
//     person schedules the broadcast in the CRM. The pace (a drip's daily
//     cap and window) is draft content like the rest: a drip starts only
//     when a person presses Send.
//   - Nothing here sends, starts, schedules, resumes, pauses, cancels or
//     signs off: no send helper is imported. From `@/lib/whatsapp` it takes
//     only the audience builders, the body renderer and one pure check (the
//     guard pins the exact names).
//   - A draft may point only at an APPROVED template OF THE SAME STUDIO that a
//     broadcast can fill in. The wording is the template's. A variable is one
//     of four contact fields (AGENT_VARIABLE_FIELDS) or a TYPED value
//     (`{ text }`, src/lib/whatsapp-variable-values.js): one line, at most 200
//     characters, sent as written and never read as a contact column. The CRM
//     editor shows a typed value in the variable's own box, so the person
//     pressing Send sees it. A bare string that is not one of the four fields
//     is refused: it would be read as a contact column.
//   - An `id in` list is carried on the request URL by the send path (it is
//     not one of the virtual fields the AUDIENCEIDS.1 rebase covers), so a
//     filter holding more than MAX_UUIDS_PER_URL ids is refused here, before
//     it is counted or saved.
//   - Broadcasts and templates are read with `.eq('location_id', …)` in the
//     same chain, by named columns. No recipient row is ever returned: a
//     sample is a first name, a masked number and a stage; results are counts.
//   - The WhatsApp number's token is never read into a result (the number is
//     reached only through whatsapp-config's own resolver, for its quality
//     rating and tier).
//
// A draft does nothing by itself: the cron picks up only 'scheduled' and
// 'sending' rows, and the one way out of 'draft' is the signed-in Send or
// Schedule in the CRM (POST /api/whatsapp/broadcasts/[id]/send, PUT …/[id]),
// with their own checks (sign-off, number quality, wallet, Meta's daily
// limit, the frequency cap). The CRM editor saves its own state before it
// sends, so what goes out is what the person saw on the page.

import { maskPhone } from '@/lib/audience-preview'
import {
  MAX_UUIDS_PER_URL, stripUnsetFilterRows, isGroupRow, validateAudienceFilter, InvalidAudienceFilterError,
} from '@/lib/audience-filter'
import {
  computeWhatsAppReachabilitySummary, buildWhatsAppAudienceAsync, renderTemplateBody, broadcastQualityBlockError,
} from '@/lib/whatsapp'
import { getLocationNumberForWaba } from '@/lib/whatsapp-config'
import { getSendBudget, blastBudgetBlockError } from '@/lib/whatsapp-budget'
import { getLocationFrequencyCap, capCutoffIso } from '@/lib/frequency-cap'
import { readSignoffLocation, signoffWindow, signoffMessage, isOrganizationAdminFor } from '@/lib/whatsapp-blast-signoff'
import { dynamicUrlButtonIndex, URL_BUTTON_MAPPING_KEY } from '@/lib/whatsapp-template-buttons'
import { isTypedValue, typedValue, typedValueProblem, variableValueLabel, hasVariableValue } from '@/lib/whatsapp-variable-values'
import { estimateDripDays } from '@/lib/whatsapp-drip'
import { extractNamedVariables } from '@/lib/whatsapp-template-samples'
import { loadWhatsappBroadcastRecipientStats, whatsappBroadcastDisplayStats } from '@/lib/whatsapp-broadcast-stats'
import { getLocationBranding } from '@/lib/location-branding'
import { bodyVariableSlots } from '@shared/wa-template-send'

export const BROADCAST_LIST_CAP = 50
export const TEMPLATE_LIST_CAP = 100
export const SAMPLE_CAP = 50
export const LINK_VALUE_MAX = 100
/** The most contact ids an agent's audience may name (see the header). */
export const AGENT_ID_LIST_MAX = MAX_UUIDS_PER_URL

/**
 * The contact fields an agent may put in a template variable. Each is in the
 * CRM editor's own picker, so the person reviewing the draft sees it.
 */
export const AGENT_VARIABLE_FIELDS = Object.freeze(['first_name', 'name', 'location_name', 'company_name'])

/** The broadcast statuses, for the list filter. */
export const BROADCAST_STATUSES = Object.freeze(['draft', 'scheduled', 'sending', 'sent', 'cancelled'])

const TEMPLATE_COLS = 'id, location_id, name, language, category, status, components, header_media_url, '
  + 'quality_rating, display_group, business_account_id'
const BROADCAST_COLS = 'id, location_id, name, template_id, variable_mapping, header_media_url, audience_filter, status, '
  + 'scheduled_at, requested_send_at, sent_at, paused_at, delivery_mode, daily_cap, send_window_start, send_window_end, '
  + 'send_window_tz, handle_replies_manually, signed_off_by, created_via, total_recipients, '
  + 'total_sent, total_delivered, total_read, total_failed, created_at, updated_at'
const LIST_COLS = 'id, name, status, scheduled_at, requested_send_at, sent_at, delivery_mode, created_via, total_recipients, '
  + 'total_sent, total_delivered, total_read, total_failed, created_at, whatsapp_templates(name, category, status)'
const SAMPLE_COLS = 'id, name, first_name, wa_phone, pipeline_stage_slug'

// The signed content of a broadcast (whatsapp-blast-signoff.js): a change to
// any of these withdraws an organisation admin's sign-off.
const SIGNED_FIELDS = ['template_id', 'variable_mapping', 'header_media_url', 'audience_filter', 'delivery_mode', 'daily_cap']
const EDITABLE_FIELDS = ['name', 'template_id', 'variable_mapping', 'header_media_url', 'audience_filter', 'handle_replies_manually', 'requested_send_at', 'delivery_mode', 'daily_cap', 'send_window_start', 'send_window_end', 'send_window_tz']

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LINK_VALUE = /^[A-Za-z0-9._~%/?=&+-]+$/
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/
export const PACE_PER_DAY_MAX = 100000
/** The window a paced broadcast sends in when none is given (the CRM's own default). */
export const PACE_DEFAULT_WINDOW = Object.freeze({ from: '09:00', to: '20:00' })
const MEDIA_HEADERS = ['IMAGE', 'VIDEO', 'DOCUMENT']

/**
 * An answer the person can act on (a template that is not approved, an id
 * list that is too long). The tools turn it into a refusal with this code;
 * any other throw from this file is a failed call.
 */
export class BroadcastDraftProblem extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'BroadcastDraftProblem'
    this.code = code
  }
}
const problem = (code, message) => new BroadcastDraftProblem(code, message)

// ── templates ───────────────────────────────────────────────────────────────

const upper = (v) => String(v || '').toUpperCase()
const componentOf = (template, type) => (Array.isArray(template?.components) ? template.components : [])
  .find((c) => upper(c?.type) === type) || null
const buttonsOf = (template) => {
  const list = componentOf(template, 'BUTTONS')?.buttons
  return Array.isArray(list) ? list : []
}

/** The body variables a draft must fill: `{ named, keys }` (keys as strings). */
export function templateVariableKeys(template) {
  const named = extractNamedVariables(componentOf(template, 'BODY')?.text || '')
  if (named.length) return { named: true, keys: named }
  return { named: false, keys: bodyVariableSlots(template).map(String) }
}

/** Why an agent's draft cannot use this template, or null when it can. */
export function templateBlock(template) {
  if (!template) return 'Template not found.'
  if (template.status !== 'APPROVED') {
    return `This template is ${template.status || 'not submitted'} at Meta, not APPROVED, so it cannot be used in a broadcast.`
  }
  if (upper(template.category) === 'AUTHENTICATION') return 'A login-code template cannot be used in a broadcast.'
  const header = componentOf(template, 'HEADER')
  const format = upper(header?.format)
  if (format === 'TEXT' && /\{\{/.test(String(header?.text || ''))) {
    return 'Its header has a variable, which a broadcast cannot fill in.'
  }
  if (MEDIA_HEADERS.includes(format) && !template.header_media_url) {
    return 'Its picture, video or document header has no stored file. Upload it again on the template in the CRM first.'
  }
  if (buttonsOf(template).some((b) => ['COPY_CODE', 'OTP'].includes(upper(b?.type)))) {
    return 'It has a code button, which a broadcast cannot fill in.'
  }
  return null
}

/** One template as an agent sees it: its text, its variables, and whether a draft can use it. */
export function describeTemplate(template) {
  const header = componentOf(template, 'HEADER')
  const { named, keys } = templateVariableKeys(template)
  const linkIdx = dynamicUrlButtonIndex(template?.components)
  const block = templateBlock(template)
  return {
    id: template.id,
    name: template.name,
    language: template.language ?? null,
    category: template.category ?? null,
    status: template.status ?? null,
    group: template.display_group ?? null,
    header: header ? { format: upper(header.format) || null, text: header.text ?? null } : null,
    body: componentOf(template, 'BODY')?.text ?? null,
    footer: componentOf(template, 'FOOTER')?.text ?? null,
    buttons: buttonsOf(template).map((b, i) => ({
      type: upper(b?.type) || null,
      text: b?.text ?? null,
      ...(b?.url ? { url: b.url } : {}),
      ...(i === linkIdx ? { needs_link_value: true } : {}),
    })),
    // Each key needs a contact field in `variables`, except a named variable
    // that is itself one of the fields (it fills itself).
    variables: keys.map((key) => ({ key, fills_itself: named && AGENT_VARIABLE_FIELDS.includes(key) })),
    usable: block === null,
    ...(block ? { not_usable_because: block } : {}),
  }
}

/** The studio's templates, by name: `{ templates, capped }`. Every status, so a pending one can be named. */
export async function listTemplatesForAgent(db, locationId) {
  const { data, error } = await db.from('whatsapp_templates')
    .select(TEMPLATE_COLS)
    .eq('location_id', locationId)
    .order('name', { ascending: true })
    .order('id', { ascending: true })
    .limit(TEMPLATE_LIST_CAP + 1)
  if (error) throw new Error(`Failed to load WhatsApp templates: ${error.message}`)
  const rows = data || []
  return { capped: rows.length > TEMPLATE_LIST_CAP, templates: rows.slice(0, TEMPLATE_LIST_CAP) }
}

/** One template at THIS studio, or null (another studio's id and a random uuid answer the same). */
export async function loadTemplateForAgent(db, locationId, templateId) {
  const { data, error } = await db.from('whatsapp_templates')
    .select(TEMPLATE_COLS)
    .eq('id', templateId)
    .eq('location_id', locationId)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the WhatsApp template: ${error.message}`)
  return data ?? null
}

/** A template of this studio that a draft may use, or a BroadcastDraftProblem. */
export async function usableTemplateForAgent(db, locationId, templateId) {
  const template = await loadTemplateForAgent(db, locationId, templateId)
  if (!template) throw problem('not_found', 'Template not found.')
  const block = templateBlock(template)
  if (block) throw problem('conflict', block)
  return template
}

/**
 * The stored `variable_mapping` for a draft: every body variable on one of
 * AGENT_VARIABLE_FIELDS or a typed value (`{ text }`), plus the button's link
 * ending when one is given.
 * `linkValueMissing` is true when the template needs a link value and none is
 * set: the draft is still saved, and the CRM's Send refuses until it is.
 *
 * @param {object} template a usable template
 * @param {{ variables?: Record<string, string>, linkValue?: string|null, keepLinkValue?: string|null }} input
 */
export function buildAgentMapping(template, { variables, linkValue, keepLinkValue = null } = {}) {
  const { named, keys } = templateVariableKeys(template)
  const given = variables || {}
  const listed = keys.length ? keys.map((k) => `{{${k}}}`).join(', ') : 'none'
  for (const key of Object.keys(given)) {
    if (!keys.includes(key)) throw problem('invalid_input', `This template has no variable {{${key}}}. Its variables: ${listed}.`)
  }
  const mapping = {}
  for (const key of keys) {
    const field = given[key]
    if (field == null) {
      // A named variable that IS a field fills itself (the send path's default).
      if (named && AGENT_VARIABLE_FIELDS.includes(key)) continue
      throw problem('invalid_input', `Variable {{${key}}} needs a value: a contact field (one of ${AGENT_VARIABLE_FIELDS.join(', ')}) or { "text": "…" }.`)
    }
    if (isTypedValue(field)) {
      const why = typedValueProblem(field.text)
      if (why) throw problem('invalid_input', `Variable {{${key}}}: ${why}`)
      mapping[key] = typedValue(field.text)
      continue
    }
    if (typeof field !== 'string' || !AGENT_VARIABLE_FIELDS.includes(field)) {
      throw problem('invalid_input', `Variable {{${key}}} can only be a contact field (one of ${AGENT_VARIABLE_FIELDS.join(', ')}) `
        + 'or text to send as written, given as { "text": "…" }. A bare word would be read as a contact column.')
    }
    mapping[key] = field
  }

  return withLinkValue(template, mapping, linkValue === undefined ? undefined : linkValue, keepLinkValue)
}

/**
 * `mapping` with the dynamic button's link ending set, kept or removed:
 * a string sets it (checked, stored as a typed value so it is never read as a
 * contact column), null removes it, undefined keeps `keepLinkValue` (a value
 * already on the draft is the person's own and is not judged again).
 * Returns `{ mapping, linkValueMissing }`.
 */
export function withLinkValue(template, mapping, linkValue, keepLinkValue = null) {
  const out = { ...(mapping || {}) }
  delete out[URL_BUTTON_MAPPING_KEY]
  const needsLink = dynamicUrlButtonIndex(template?.components) >= 0
  if (linkValue != null && linkValue !== '') {
    if (!needsLink) throw problem('invalid_input', 'This template has no button whose link takes a value.')
    const problemText = linkValueProblem(linkValue)
    if (problemText) throw problem('invalid_input', problemText)
    out[URL_BUTTON_MAPPING_KEY] = typedValue(linkValue)
  } else if (linkValue === undefined && needsLink && hasVariableValue(keepLinkValue)) {
    out[URL_BUTTON_MAPPING_KEY] = keepLinkValue
  }
  return { mapping: out, linkValueMissing: needsLink && !hasVariableValue(out[URL_BUTTON_MAPPING_KEY]) }
}

/**
 * The mapping for a CHANGE to a draft. A new template or new `variables`
 * rebuild it whole (buildAgentMapping); a link value alone is set on the
 * mapping the draft already has, which may be one a person made in the CRM.
 */
export function changedAgentMapping(template, existingMapping, { variables, linkValue, templateChanged = false } = {}) {
  const kept = templateChanged ? null : (existingMapping || {})[URL_BUTTON_MAPPING_KEY] || null
  if (templateChanged || variables !== undefined) {
    return buildAgentMapping(template, { variables, linkValue, keepLinkValue: kept })
  }
  return withLinkValue(template, existingMapping, linkValue, kept)
}

/** A draft's stored mapping split for reading: `{ variables, button_link_value }`. */
export function splitMapping(mapping) {
  const { [URL_BUTTON_MAPPING_KEY]: link, ...variables } = mapping || {}
  return { variables, button_link_value: hasVariableValue(link) ? variableValueLabel(link) : null }
}

/** Why a typed link ending is refused, or null. */
export function linkValueProblem(value) {
  const v = String(value ?? '')
  if (!v || v.length > LINK_VALUE_MAX || !LINK_VALUE.test(v)) {
    return `The button link value must be 1 to ${LINK_VALUE_MAX} characters with no spaces: letters, digits and . _ ~ % / ? = & + -`
  }
  return null
}

// ── send time and pace ──────────────────────────────────────────────────────

/**
 * The columns for a pace. `null` is a blast (everyone at once, within Meta's
 * daily limit); an object is a drip: up to `per_day` people a day, inside a
 * daily window on the studio's clock. Returns {} for undefined (leave as is).
 */
export function paceColumns(pace, zone) {
  if (pace === undefined) return {}
  if (pace === null) return { delivery_mode: 'blast' }
  const perDay = Number(pace.per_day)
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > PACE_PER_DAY_MAX) {
    throw problem('invalid_input', `pace.per_day must be a whole number from 1 to ${PACE_PER_DAY_MAX}.`)
  }
  const from = pace.from ?? PACE_DEFAULT_WINDOW.from
  const to = pace.to ?? PACE_DEFAULT_WINDOW.to
  if (!TIME_OF_DAY.test(from) || !TIME_OF_DAY.test(to) || from >= to) {
    throw problem('invalid_input', 'pace.from and pace.to must be times of day as HH:MM on the studio\'s clock, with from before to.')
  }
  if (!zone) throw new Error('A paced broadcast needs the studio\'s timezone')
  return { delivery_mode: 'drip', daily_cap: perDay, send_window_start: from, send_window_end: to, send_window_tz: zone }
}

/** A broadcast row's pace for reading: null for a blast. */
export function paceOf(broadcast) {
  if (broadcast?.delivery_mode !== 'drip') return null
  return {
    per_day: broadcast.daily_cap ?? null,
    from: String(broadcast.send_window_start ?? '').slice(0, 5) || null,
    to: String(broadcast.send_window_end ?? '').slice(0, 5) || null,
    timezone: broadcast.send_window_tz ?? null,
  }
}

// ── audience ────────────────────────────────────────────────────────────────

function idRowsOf(filter) {
  const rows = []
  for (const f of filter?.filters || []) {
    if (isGroupRow(f)) rows.push(...(f.group.filters || []).filter((r) => r?.field === 'id'))
    else if (f?.field === 'id') rows.push(f)
  }
  return rows
}

/**
 * An audience filter an agent may count, sample or save: unset rows dropped,
 * valid, at least one real row (so "everyone" is never reached by leaving it
 * empty), and no id list longer than the send path can carry. Returns the
 * cleaned filter or throws a BroadcastDraftProblem.
 *
 * `allowEveryone` is for READING a broadcast a person saved in the CRM with no
 * filter rows (everyone reachable at the studio): it can be counted and shown,
 * and is never accepted on a write.
 */
export function agentAudienceFilter(filter, { allowEveryone = false } = {}) {
  const cleaned = stripUnsetFilterRows(filter) ?? { logic: 'and', filters: [] }
  try {
    validateAudienceFilter(cleaned)
  } catch (e) {
    if (e instanceof InvalidAudienceFilterError) throw problem('invalid_input', e.message)
    throw e
  }
  if (!allowEveryone && (!Array.isArray(cleaned?.filters) || cleaned.filters.length < 1)) {
    throw problem('invalid_input', 'The audience filter needs at least one filter row.')
  }
  const ids = new Set()
  for (const row of idRowsOf(cleaned)) {
    if (!Array.isArray(row.value)) throw problem('invalid_input', 'An id filter needs a list of contact ids.')
    for (const id of row.value) {
      if (typeof id !== 'string' || !UUID.test(id)) throw problem('invalid_input', 'An id filter holds something that is not a contact id.')
      ids.add(id.toLowerCase())
    }
  }
  if (ids.size > AGENT_ID_LIST_MAX) {
    throw problem('invalid_input',
      `This audience names ${ids.size} contacts by id, and a list of more than ${AGENT_ID_LIST_MAX} cannot be carried safely `
      + '(a longer one has hung the count and the send). Describe the audience with filter fields or a saved segment instead '
      + '(a tag, a stage, dates), or use a saved list of people (the contact_list field; see list_contact_lists).')
  }
  return cleaned
}

/** True when a saved filter has no real row: in a broadcast that means everyone reachable at the studio. */
export function audienceIsEveryone(filter) {
  const cleaned = stripUnsetFilterRows(filter)
  return !Array.isArray(cleaned?.filters) || cleaned.filters.length === 0
}

/** A saved filter for an agent to read: an id list is shown as a count, never as the ids. */
export function describeAudienceFilter(filter) {
  const cleaned = stripUnsetFilterRows(filter) ?? { logic: 'and', filters: [] }
  const row = (f) => (f?.field === 'id'
    ? { field: 'id', op: f.op, contacts_named: Array.isArray(f.value) ? f.value.length : 0 }
    : f)
  return {
    logic: cleaned.logic ?? 'and',
    filters: (cleaned.filters || []).map((f) => (isGroupRow(f)
      ? { group: { ...f.group, filters: (f.group.filters || []).map(row) } }
      : row(f))),
  }
}

// A head count through the SEND builder. A failed count throws: never a silent zero.
async function sendableCount(db, filter, locationId, refine) {
  const { query } = await buildWhatsAppAudienceAsync(db, filter, locationId, {
    columns: 'id', selectOpts: { count: 'exact', head: true },
  })
  const { count, error } = await (refine ? refine(query) : query)
  if (error) throw new Error(`WhatsApp audience count failed: ${error.message || 'no message'}`)
  return count || 0
}

/**
 * Who a filter would reach by WhatsApp at this studio, by the send path's own
 * rules: matched, reachable (would be sent to), why the rest fall out, and how
 * many of the reachable the studio's frequency cap would hold back right now.
 */
export async function whatsappAudienceCountsForAgent(db, { filter, locationId, nowMs = Date.now(), allowEveryone = false }) {
  const cleaned = agentAudienceFilter(filter, { allowEveryone })
  try {
    const reachable = await sendableCount(db, cleaned, locationId)
    const summary = await computeWhatsAppReachabilitySummary(db, cleaned, locationId)
    const cap = await getLocationFrequencyCap(db, locationId)
    const heldBack = cap.enabled && reachable > 0
      ? await sendableCount(db, cleaned, locationId, (q) => q.gte('last_marketing_touch_at', capCutoffIso(cap, new Date(nowMs))))
      : 0
    return {
      matched: Math.max(summary.matched, reachable),
      reachable,
      excluded: summary.excluded,
      frequency_cap: { on: cap.enabled, hours: cap.minHoursBetween, held_back_now: heldBack },
    }
  } catch (e) {
    if (e instanceof InvalidAudienceFilterError) throw problem('invalid_input', e.message)
    throw e
  }
}

const looksLikeNumber = (s) => String(s).replace(/\D/g, '').length >= 7
function firstNameOf(row) {
  const first = String(row?.first_name ?? '').trim() || String(row?.name ?? '').trim().split(/\s+/)[0]
  return first && !looksLikeNumber(first) ? first : null
}

/** Up to SAMPLE_CAP of the people a filter would be sent to: first name, masked number, stage. */
export async function whatsappAudienceSampleForAgent(db, { filter, locationId, allowEveryone = false }) {
  const cleaned = agentAudienceFilter(filter, { allowEveryone })
  let res
  try {
    const { query } = await buildWhatsAppAudienceAsync(db, cleaned, locationId, { columns: SAMPLE_COLS })
    res = await query.order('id', { ascending: true }).range(0, SAMPLE_CAP - 1)
  } catch (e) {
    if (e instanceof InvalidAudienceFilterError) throw problem('invalid_input', e.message)
    throw e
  }
  if (res.error) throw new Error(`Failed to sample the WhatsApp audience: ${res.error.message || 'no message'}`)
  return (res.data || []).map((r) => ({
    first_name: firstNameOf(r),
    phone: maskPhone(r.wa_phone),
    stage: r.pipeline_stage_slug ?? null,
  }))
}

// ── what the CRM's Send would say ───────────────────────────────────────────

/**
 * The number this studio would send the template from, as facts: connected,
 * quality rating, tier and what is left of Meta's daily limit. A failed read
 * is `known: false`, never "no number".
 */
export async function sendingNumberForAgent(db, { locationId, wabaId = null }) {
  let config
  try {
    config = await getLocationNumberForWaba(locationId, wabaId)
  } catch {
    return { known: false }
  }
  if (!config) return { known: true, connected: false }
  let budget = null
  let limitKnown = true
  try {
    budget = await getSendBudget(db, { numberId: config.id, locationId, tier: config.messagingLimitTier })
  } catch {
    limitKnown = false
  }
  return {
    known: true,
    connected: true,
    quality: config.qualityRating ?? null,
    tier: config.messagingLimitTier ?? null,
    daily_limit_known: limitKnown,
    daily_limit: budget ? { limit: budget.limit, used_last_24h: budget.used, remaining: budget.remaining } : null,
    budget,
  }
}

/**
 * The reasons the CRM's Send would refuse or hold this draft right now, in
 * plain sentences. Advisory: the CRM runs its own checks when Send is pressed.
 */
export async function sendWarningsForAgent(db, { studio, user, template, reachable, linkValueMissing = false, pace = null }) {
  const warnings = []
  const number = await sendingNumberForAgent(db, { locationId: studio.id, wabaId: template?.business_account_id || null })
  if (!number.known) {
    warnings.push("The studio's WhatsApp number could not be checked just now.")
  } else if (!number.connected) {
    warnings.push(`No WhatsApp number is switched on at ${studio.name || 'this studio'} for this template, so Send is refused until one is.`)
  } else {
    const quality = broadcastQualityBlockError(number.quality)
    if (quality) warnings.push(quality)
    // A paced broadcast is held to Meta's limit tick by tick, never refused whole.
    const overLimit = !pace && typeof reachable === 'number' ? blastBudgetBlockError(number.budget, reachable) : null
    if (overLimit) warnings.push(overLimit)
    if (!number.daily_limit_known) warnings.push("Meta's daily sending limit could not be checked just now.")
  }
  try {
    const location = await readSignoffLocation(db, studio.id)
    const win = signoffWindow(location)
    if (win && !isOrganizationAdminFor(user, location?.organization_id)) {
      warnings.push(`${signoffMessage(location?.name, win.until)} An organisation admin signs it off in the CRM before it can go out.`)
    }
  } catch {
    warnings.push('Whether broadcasts at this studio need sign-off could not be checked just now.')
  }
  if (linkValueMissing) {
    warnings.push('The button link has no value yet. Set it on the draft (button_link_value) or in the CRM: Send is refused without it.')
  }
  const { budget: _budget, ...sendingNumber } = number
  const days = pace && typeof reachable === 'number' && pace.per_day ? estimateDripDays(reachable, pace.per_day) : null
  return { warnings, sending_number: sendingNumber, ...(days ? { paced_over_days: days } : {}) }
}

/** The message as it would read for a made-up person, so the wording can be checked before Send. */
export async function previewForAgent(db, { studio, template, mapping }) {
  const branding = await getLocationBranding(db, studio.id)
  const sample = { first_name: 'Sam', name: 'Sam Example' }
  const header = componentOf(template, 'HEADER')
  return {
    header: header ? (upper(header.format) === 'TEXT' ? header.text ?? null : `[${upper(header.format).toLowerCase()}]`) : null,
    body: renderTemplateBody(template, sample, mapping || {}, {
      companyName: branding?.companyName, locationName: branding?.locationName,
    }),
    footer: componentOf(template, 'FOOTER')?.text ?? null,
    buttons: buttonsOf(template).map((b) => b?.text).filter(Boolean),
    note: 'Shown for a made-up person called Sam Example.',
  }
}

// ── broadcasts ──────────────────────────────────────────────────────────────

/** The studio's broadcasts, newest first: `{ broadcasts, capped }`. */
export async function listBroadcastsForAgent(db, locationId, { status } = {}) {
  let query = db.from('whatsapp_broadcasts').select(LIST_COLS).eq('location_id', locationId)
  if (status) query = query.eq('status', status)
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(BROADCAST_LIST_CAP + 1)
  if (error) throw new Error(`Failed to load WhatsApp broadcasts: ${error.message}`)
  const rows = data || []
  return { capped: rows.length > BROADCAST_LIST_CAP, broadcasts: rows.slice(0, BROADCAST_LIST_CAP) }
}

/** One broadcast at THIS studio, or null (another studio's id and a random uuid answer the same). */
export async function loadBroadcastForAgent(db, locationId, broadcastId) {
  const { data, error } = await db.from('whatsapp_broadcasts')
    .select(BROADCAST_COLS)
    .eq('id', broadcastId)
    .eq('location_id', locationId)
    .maybeSingle()
  if (error) throw new Error(`Failed to load the WhatsApp broadcast: ${error.message}`)
  return data ?? null
}

/** How many recipient rows a broadcast (already resolved at the studio) has. Throws on a failed read. */
export async function broadcastRecipientCount(db, broadcastId) {
  const { count, error } = await db.from('whatsapp_broadcast_recipients')
    .select('id', { count: 'exact', head: true })
    .eq('broadcast_id', broadcastId)
  if (error) throw new Error(`Failed to count the broadcast's recipients: ${error.message}`)
  return count || 0
}

/**
 * Why an agent may not edit this broadcast, or null. Only a draft nothing has
 * been sent from: a blast stopped part-way goes BACK to 'draft' with its
 * recipients recorded (blastAbortPatch), and that one is the CRM's to resume.
 */
export async function draftEditBlock(db, broadcast) {
  if (broadcast.status !== 'draft') {
    return `This broadcast is ${broadcast.status}, so it cannot be changed here. Only a draft can.`
  }
  if (broadcast.paused_at || (await broadcastRecipientCount(db, broadcast.id)) > 0) {
    return 'This broadcast has already started sending and was stopped part-way, so it cannot be changed here. Open it in the CRM.'
  }
  return null
}

/** The counts of a broadcast that has gone out (or started to). Never a recipient. */
export async function broadcastResultsForAgent(db, broadcast) {
  const shown = whatsappBroadcastDisplayStats(broadcast, await loadWhatsappBroadcastRecipientStats(db, broadcast.id))
  return {
    audience: shown.audience,
    sent: shown.sent,
    delivered: shown.delivered,
    read: shown.read,
    failed: shown.failed,
    held_by_meta_frequency_cap: shown.capped,
    not_attempted: shown.unaccounted + shown.neverQueued,
    stopped_short: shown.stoppedShort,
  }
}

/**
 * WRITE 1 of 3 — a new broadcast, as a DRAFT with no scheduled time, marked
 * as made by an agent.
 * `template` must be one usableTemplateForAgent returned for this studio and
 * `mapping` one buildAgentMapping built; the filter is checked again here.
 */
export async function createBroadcastDraftForAgent(db, {
  locationId, userId, name, template, mapping, filter, handleRepliesManually = false, requestedSendAt = null, pace = null, zone = null,
}) {
  if (!template || template.location_id !== locationId || templateBlock(template)) {
    throw problem('conflict', templateBlock(template) || 'Template not found.')
  }
  const row = {
    location_id: locationId,
    created_by: userId,
    status: 'draft',
    scheduled_at: null,
    created_via: 'mcp',
    // The time the PERSON asked for, if any. Nothing sends on it (see the header).
    requested_send_at: requestedSendAt ?? null,
    ...paceColumns(pace ?? null, zone),
    name,
    template_id: template.id,
    variable_mapping: mapping || {},
    header_media_url: null,
    audience_filter: agentAudienceFilter(filter),
    handle_replies_manually: handleRepliesManually === true,
  }
  const { data, error } = await db.from('whatsapp_broadcasts').insert(row).select('id, name, status').single()
  if (error || !data) throw new Error(`Failed to create the broadcast draft: ${error?.message || 'no row returned'}`)
  return data
}

/**
 * WRITE 2 of 3 — change a draft. Pinned in the write to this studio, to
 * `status = 'draft'` and to a broadcast that has not been stopped part-way,
 * so one a person started between the read and this write is not changed
 * (then it returns false). A change to what goes out withdraws an
 * organisation admin's sign-off, as an edit in the CRM does.
 */
export async function saveBroadcastDraftForAgent(db, { locationId, broadcastId, changes }) {
  const patch = {}
  for (const key of EDITABLE_FIELDS) if (changes?.[key] !== undefined) patch[key] = changes[key]
  if (patch.header_media_url != null) throw new Error('An agent never sets a header file on a broadcast')
  if (patch.delivery_mode !== undefined && !['blast', 'drip'].includes(patch.delivery_mode)) throw new Error('Unknown delivery mode')
  if (patch.daily_cap !== undefined && !(Number.isInteger(patch.daily_cap) && patch.daily_cap >= 1 && patch.daily_cap <= PACE_PER_DAY_MAX)) {
    throw new Error('daily_cap out of range')
  }
  for (const key of ['send_window_start', 'send_window_end']) {
    if (patch[key] !== undefined && !TIME_OF_DAY.test(String(patch[key]))) throw new Error(`${key} must be HH:MM`)
  }
  if (patch.requested_send_at != null && Number.isNaN(Date.parse(patch.requested_send_at))) throw new Error('requested_send_at must be an instant')
  if (patch.audience_filter !== undefined) patch.audience_filter = agentAudienceFilter(patch.audience_filter)
  if (SIGNED_FIELDS.some((f) => patch[f] !== undefined)) Object.assign(patch, { signed_off_by: null, signed_off_at: null })
  if (Object.keys(patch).length === 0) return false
  const { data, error } = await db.from('whatsapp_broadcasts')
    .update(patch)
    .eq('id', broadcastId)
    .eq('location_id', locationId)
    .eq('status', 'draft')
    .is('paused_at', null)
    .select('id')
  if (error) throw new Error(`Failed to save the broadcast draft: ${error.message}`)
  return Array.isArray(data) && data.length > 0
}

/**
 * WRITE 3 of 3 — discard a draft AN AGENT MADE. Sets it 'cancelled' (never a
 * delete: the row stays, and a person can still delete it in the CRM). Pinned
 * in the write to this studio, `status = 'draft'`, not stopped part-way, and
 * `created_via = 'mcp'`, so a person's draft and anything scheduled, sending
 * or sent cannot be touched whatever the caller passes. Returns false when
 * nothing matched.
 */
export async function discardBroadcastDraftForAgent(db, { locationId, broadcastId }) {
  const { data, error } = await db.from('whatsapp_broadcasts')
    .update({ status: 'cancelled' })
    .eq('id', broadcastId)
    .eq('location_id', locationId)
    .eq('status', 'draft')
    .eq('created_via', 'mcp')
    .is('paused_at', null)
    .select('id')
  if (error) throw new Error(`Failed to discard the broadcast draft: ${error.message}`)
  return Array.isArray(data) && data.length > 0
}
