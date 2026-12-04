// MCPWABROADCAST.1 — what the WhatsApp broadcast tools share. Not a tool
// (tests/agent-tools-guard.test.js NOT_TOOLS).
//
// The gate is the WEB `whatsapp` key at the resolved studio, the key the
// broadcast routes check. Every table read and all three writes are in
// src/lib/whatsapp-broadcasts-for-agents.js; nothing here or in the tool files
// names a `whatsapp_*` table or imports a send helper. The one message a tool
// can send is a test to the person's own number, and that send lives in
// src/lib/whatsapp-broadcast-test-for-agents.js (send-whatsapp-broadcast-test.js
// is its only caller).

import { z } from 'zod'
import { hasPermissionForLocation } from '@/lib/permissions'
import { getAppUrl } from '@/lib/app-url'
import { formatInZone } from '@/lib/location-time'
import { parseSendAt } from '@/lib/campaign-test-email'
import { TYPED_VALUE_MAX } from '@/lib/whatsapp-variable-values'
import { ToolRefusal } from './registry.js'
import { resolveAudienceFilter } from './_email-campaign.js'
import {
  AGENT_VARIABLE_FIELDS, AGENT_ID_LIST_MAX, LINK_VALUE_MAX, PACE_PER_DAY_MAX, PACE_DEFAULT_WINDOW,
  BroadcastDraftProblem, agentAudienceFilter, loadBroadcastForAgent,
} from '@/lib/whatsapp-broadcasts-for-agents'

export const broadcastGate = (user, studioId) => hasPermissionForLocation(user, studioId, 'whatsapp')

/** Appended to every broadcast tool description. */
export const BROADCAST_RULES = ' No tool here can send a broadcast to customers, schedule one or resume one: a person opens the draft in the CRM, '
  + 'checks it and presses Send or Schedule there. The only message a tool can send is a test to your own number '
  + '(send_whatsapp_broadcast_test). Phone numbers are masked and no recipient list is returned. '
  + 'Needs the Inbox (WhatsApp) permission at the studio.'

export const VARIABLES_HELP = `Each body variable of the template (see list_whatsapp_templates) is given a value, keyed as the template writes it ("1", "2", or a name). `
  + `A value is a contact field, filled in per person: one of ${AGENT_VARIABLE_FIELDS.join(', ')} (location_name and company_name are the studio\'s brand name); `
  + `or text sent as written to everyone, given as { "text": "Saturday 7 December" } (one line, at most ${TYPED_VALUE_MAX} characters). `
  + 'Give every variable. The rest of the wording is the approved template\'s and cannot be changed. Read typed text back to the user before saving it.'

export const AUDIENCE_HELP = `Give exactly one of segment_id or filter ({ logic: "and"|"or", filters: [{ field, op, value }] }, at least one row; `
  + `fields and operators are listed on count_whatsapp_audience). A filter may name at most ${AGENT_ID_LIST_MAX} contacts by id.`

export const variablesField = z.record(
  z.string().min(1).max(64),
  z.union([z.enum(AGENT_VARIABLE_FIELDS), z.object({ text: z.string().min(1).max(TYPED_VALUE_MAX) }).strict()]),
).optional()

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)')
export const paceField = z.object({
  per_day: z.number().int().min(1).max(PACE_PER_DAY_MAX).describe('The most people to send to in a day.'),
  from: hhmm.optional().describe(`Start of the daily sending window on the studio's clock, HH:MM. Default ${PACE_DEFAULT_WINDOW.from}.`),
  to: hhmm.optional().describe(`End of the daily sending window, HH:MM. Default ${PACE_DEFAULT_WINDOW.to}.`),
}).strict()

export const PACE_HELP = 'pace spreads the broadcast over days instead of sending to everyone at once: { per_day, from, to } sends to at most '
  + 'per_day people a day, between from and to on the studio\'s clock. Use it only when the user asks for the broadcast to be paced or '
  + 'spread out. It still starts only when a person presses Send in the CRM.'

export const SEND_AT_HELP = 'send_at is the send time THE USER GAVE, as a studio date and time YYYY-MM-DDTHH:mm (in the future, at most 90 days out). '
  + 'Pass it only when the user named a date and time in their own words; never choose, suggest or default one yourself. '
  + 'Omit it when they said to send now or gave no time. It is kept on the draft and shown in the CRM, where the person presses '
  + 'Schedule to confirm it: no tool schedules or sends.'

/** The user's asked-for send time as an instant, or a refusal. */
export function requestedSendAt(value, { zone, nowMs }) {
  const parsed = parseSendAt(value, zone, nowMs)
  if (!parsed.ok) throw new ToolRefusal('invalid_input', parsed.message)
  return parsed.at.toISOString()
}

/** An asked-for send time for reading: the instant and how it reads on the studio's clock. */
export function askedSendTime(at, zone) {
  if (!at) return null
  const when = formatInZone(at, zone, {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  return { at: new Date(at).toISOString(), studio_time: `${when} (${zone})` }
}

export const linkValueField = z.string().trim().min(1).max(LINK_VALUE_MAX)

/** Run a lib call, turning its BroadcastDraftProblem into the tool's refusal. */
export async function refusing(fn) {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof BroadcastDraftProblem) throw new ToolRefusal(e.code, e.message)
    throw e
  }
}

/** The audience for a call: a saved segment at this studio or an inline filter, checked for an agent. */
export async function resolveBroadcastAudience(db, studio, user, input) {
  const filter = await resolveAudienceFilter(db, studio, user, input)
  return refusing(() => agentAudienceFilter(filter))
}

/** One broadcast at this studio; another studio's id and a random uuid are one not_found. */
export async function broadcastAtStudio(db, studio, broadcastId) {
  const broadcast = await loadBroadcastForAgent(db, studio.id, broadcastId)
  if (!broadcast) throw new ToolRefusal('not_found', 'Broadcast not found.')
  return broadcast
}

/** The signed-in CRM page where the person reviews a broadcast and presses Send. */
export const broadcastUrl = (broadcastId) => `${getAppUrl()}/communications/sent/whatsapp/${broadcastId}`

export const NEXT_STEP = 'Give the person the link. They open it signed in to the CRM, check the template, the variables and the audience, '
  + 'and press Send there. Nothing goes out until they do.'

/** What the person does next, naming the time they asked for when there is one. */
export function nextStep(asked) {
  if (!asked) return NEXT_STEP
  return `Give the person the link. They asked for ${asked.studio_time}: in the CRM they check the draft and press "Schedule" to confirm that time `
    + '(or Send to send it now). Nothing is scheduled or sent until they do.'
}
