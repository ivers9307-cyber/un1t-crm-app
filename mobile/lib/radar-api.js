// MOBILE-RADAR — the phone radar's calls, all through api() so the Bearer,
// x-impersonate-target and x-active-location headers cannot drift.
//
// Unlike most mobile data (which goes direct to Supabase, scoped by
// RLS), the radars are heavy server-side scans — a few thousand rows
// scored per call — so this goes through the /api wrapper.
//
// Two kinds of call:
//   - fetchRadarGlance: GET /api/mobile/radar, the headline counts, gated on
//     the MOBILE churn_radar key. Its `data.canAct` says whether this person
//     also holds the WEB churn_radar permission at the studio.
//   - MOBILE-RADAR.2, for a person the glance says may act: the member list
//     (GET /api/churn-radar), the outreach templates
//     (GET /api/radar-outreach/templates) and one action per call
//     (POST /api/churn-radar/action). These are the web radar's own routes,
//     gated on the WEB permission at the studio the call names; they judge
//     every call, whatever this file or the screen believes.
//
// Not on the phone: the free-text win-back, the permanent "not a member"
// dismissal, the quarantine, win-back and overdue tabs, the Glofox re-pull
// and the settings. postRadarAction refuses any action outside
// PHONE_RADAR_ACTIONS before a request is made.

import { api } from './api'
import { PHONE_RADAR_ACTIONS, SNOOZE_DAYS, radarListFromAnswer } from './radar-view'

/**
 * Fetch the radar glance summary for a location.
 *
 * Resolves to the standard { success, data?, error? } envelope. On
 * success, data is { churn: {...}|null, lead: null, canAct: boolean } — churn
 * is null at a studio with no membership data. data may also carry a
 * churnError string for a failed load.
 *
 * @param {object} [opts]
 * @param {string} [opts.locationId]  override the active location
 */
export function fetchRadarGlance({ locationId } = {}) {
  return api('/api/mobile/radar', { locationId })
}

/**
 * The at-risk member list for a studio, as the screen reads it (see
 * radarListFromAnswer): the scored rows highest risk first, the pinned
 * payment-failed rows where the studio has them, the snoozed count, the
 * studio's membership source and whether WhatsApp outreach is available.
 * Never throws; a refusal or a dropped connection is { success: false, error }.
 *
 * @param {object} [opts]
 * @param {string} [opts.locationId]
 */
export async function fetchRadarList({ locationId } = {}) {
  return radarListFromAnswer(await api('/api/churn-radar', { locationId }))
}

/**
 * The studio's approved WhatsApp UTILITY templates, each
 * { name, language, bodyText, varCount, sendable }. The picker lists the
 * sendable ones (sendableTemplates in radar-view).
 *
 * @param {object} [opts]
 * @param {string} [opts.locationId]
 * @returns {Promise<{ success: true, data: object[] } | { success: false, error: string, status?: number }>}
 */
export async function fetchOutreachTemplates({ locationId } = {}) {
  const res = await api('/api/radar-outreach/templates', { locationId })
  if (res?.success !== true) {
    return {
      success: false,
      error: (typeof res?.error === 'string' && res.error) || 'Could not load the templates. Try again.',
      ...(res?.status !== undefined ? { status: res.status } : {}),
    }
  }
  return { success: true, data: Array.isArray(res.data?.templates) ? res.data.templates : [] }
}

const refused = (error) => ({ success: false, error })

/**
 * Post one radar action for one member. Resolves to the route's own envelope
 * (read it with radarActionOutcome in radar-view): a payment reminder for a
 * member already being reminded answers success with
 * `data.already_enrolled: true`.
 *
 * Nothing is sent when the action is not one of PHONE_RADAR_ACTIONS, the
 * contact id is missing, or an outreach names no template.
 *
 * @param {object} args
 * @param {string} args.contactId
 * @param {'outreach_sent'|'contacted'|'task_assigned'|'payment_reminder'|'snoozed'} args.action
 * @param {string} [args.templateName]  required for outreach_sent
 * @param {string} [args.locationId]
 */
export async function postRadarAction({ contactId, action, templateName, locationId } = {}) {
  if (!PHONE_RADAR_ACTIONS.includes(action)) return refused('That action is not available on the phone.')
  const id = String(contactId ?? '').trim()
  if (!id) return refused('This member cannot be acted on from here.')
  const body = { contact_id: id, action }
  if (action === 'outreach_sent') {
    const name = typeof templateName === 'string' ? templateName.trim() : ''
    if (!name) return refused('Pick a template to send.')
    body.template_name = name
  }
  // Said out loud, so "Snooze 14 days" on the button is what the server does
  // whatever its default becomes.
  if (action === 'snoozed') body.snooze_days = SNOOZE_DAYS
  return api('/api/churn-radar/action', { method: 'POST', body, locationId })
}
