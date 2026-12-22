// IGQUIET.1 — an Instagram connection that has gone quiet.
//
// Meta delivers a studio's Instagram messages by webhook, and nothing in the
// CRM can tell "nobody wrote" from "Meta stopped delivering": from 2 Nov to
// 22 Dec 2026 none arrived while Meta showed the subscription as On. The daily
// connection-health cron asks how long it has been. Before that outage the
// longest natural gap was under three days, so INSTAGRAM_QUIET_DAYS leaves a margin.
//
// Only a row the webhook wrote counts: an inbound message, or an echo of a
// reply sent in the Instagram app. A reply sent from the CRM uses the token
// and says nothing about delivery.

import { escapeHtml } from '@/lib/html-escape'

export const INSTAGRAM_QUIET_DAYS = 5
// While it stays quiet the alert is repeated weekly.
const REPEAT_DAYS = 7
const DAY_MS = 86400000
const QUIET_MESSAGE_RE = /^No Instagram messages have arrived since \d{4}-\d{2}-\d{2}\b/

const dayOf = (value) => new Date(value).toISOString().slice(0, 10)

/** Is this last_error the one this module writes (safe to clear)? Pure. */
export function isQuietMessage(msg) {
  return typeof msg === 'string' && QUIET_MESSAGE_RE.test(msg)
}

/**
 * When did the webhook last deliver a message for this studio?
 * Returns { at: ISO string | null, error }: a failed read is `error`, never
 * "nothing arrived".
 */
export async function lastInstagramDelivery(db, locationId) {
  const { data, error } = await db.from('instagram_messages')
    .select('created_at')
    .eq('location_id', locationId)
    .or('direction.eq.inbound,source.eq.instagram_app')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return { at: null, error }
  return { at: data?.created_at || null, error: null }
}

/**
 * Judge one connection. Pure.
 *
 * Silence is counted from the later of the last delivery and the day the
 * connection was made, so a new or remade connection starts afresh. It is
 * counted in whole UTC days: a daily job then sees each number exactly once,
 * which is what lets `alert` be decided with nothing stored.
 *
 * `patch` never replaces a more specific problem already on the row (a
 * rejected token), but `alert` is still raised for it.
 *
 * @param {{ status: string, last_error: string|null, created_at: string }} conn
 * @param {string|null} lastDeliveryAt
 * @returns {{ patch: object|null, alert: boolean, since: string|null, days: number }}
 */
export function decideInstagramQuiet(conn, lastDeliveryAt, now = new Date()) {
  const none = { patch: null, alert: false, since: null, days: 0 }
  if (!conn || conn.status === 'not_connected') return none
  const times = [lastDeliveryAt, conn.created_at].map((v) => Date.parse(v)).filter(Number.isFinite)
  if (!times.length) return none

  const since = dayOf(Math.max(...times))
  const days = Math.round((Date.parse(dayOf(now)) - Date.parse(since)) / DAY_MS)
  const ours = isQuietMessage(conn.last_error)

  if (days < INSTAGRAM_QUIET_DAYS) {
    if (!ours) return { ...none, since, days }
    const patch = { last_error: null }
    if (conn.status === 'action_needed') patch.status = 'connected'
    return { patch, alert: false, since, days }
  }

  const message = `No Instagram messages have arrived since ${since}. In the Meta app, switch the account's Webhook Subscription off and on, then send a test message.`
  const free = conn.status === 'connected' && !conn.last_error
  const patch = free || (ours && conn.last_error !== message)
    ? { status: conn.status === 'error' ? 'error' : 'action_needed', last_error: message }
    : null
  return { patch, alert: (days - INSTAGRAM_QUIET_DAYS) % REPEAT_DAYS === 0, since, days }
}

/** The ops alert for a quiet connection (sendOpsAlert's shape). Pure. */
export function buildQuietAlert({ location, since, days }) {
  return {
    organizationId: location.organization_id,
    locationId: location.id,
    subject: `No Instagram messages at ${location.name} for ${days} days`,
    htmlBody: `<p>No Instagram messages have reached the CRM for <strong>${escapeHtml(location.name)}</strong> since ${since}. That is unusually long, so Instagram may have stopped sending them.</p>
<p>To check:</p>
<ol>
<li>Send the studio a message from another Instagram account. If it appears in the inbox, all is well.</li>
<li>If it does not, open the app at developers.facebook.com, then Instagram, then "API setup with Instagram login". Under "Generate access tokens", switch the account's Webhook Subscription off and on again, even if it already says On.</li>
<li>Send another test message.</li>
</ol>
<p>Messages sent while it was not working stay in the Instagram app and do not appear in the CRM. This reminder repeats weekly until a message arrives.</p>`,
    pushBody: `Nothing has arrived since ${since}. Instagram may have stopped sending messages to the CRM.`,
  }
}
