// connection-alerts.js — CONNALERT.1. Tell a person when a messaging
// connection is down.
//
// channel_connections.status has said 'error' for a broken connection since
// the registry was built, and the Integrations page shows it. Nothing told
// anybody. The Instagram connection's token was rejected and the row said so
// for weeks while no Instagram message reached the inbox: the only signal was
// a page nobody had a reason to open.
//
// The daily connection-health job now hands every graded row here. For a
// platform customers write to us on (ALERT_PLATFORMS), a row in 'error' sends
// the studio's owners and managers one alert the first day the job sees it,
// and one more each week it stays broken. The claim key carries the week, so
// "once" is per person per week; a send that reached nobody releases its
// claims (push-dedup), and tomorrow's run tries again.
//
// The alert names the channel and the studio. Never the stored error text
// (it can quote what the provider said) and never a customer.

import { notifyUsersAtRolesOnce } from '@/lib/push-dedup'
import { pushOutcome } from '@/lib/push-outcome'
import { logError, logWarn } from '@/lib/log'

/** Platforms customers write to us on: a dead one is lost messages. */
export const ALERT_PLATFORMS = Object.freeze({
  instagram: 'Instagram',
})

/** Who is told: the people who can reconnect it. */
export const ALERT_ROLES = Object.freeze(['owner', 'manager'])

const DAY_MS = 86_400_000

/** The Monday (UTC) of the week `nowMs` falls in, as YYYY-MM-DD. Pure. */
export function weekKey(nowMs) {
  const d = new Date(nowMs)
  const sinceMonday = (d.getUTCDay() + 6) % 7
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - sinceMonday * DAY_MS).toISOString().slice(0, 10)
}

/** Does this graded row call for an alert? Pure. */
export function isAlertable(row) {
  return Boolean(row)
    && row.is_active !== false
    && row.status === 'error'
    && Object.prototype.hasOwnProperty.call(ALERT_PLATFORMS, row.platform)
    && typeof row.location_id === 'string' && row.location_id.length > 0
}

/** The claim key: one alert per connection, person and week. Pure. */
export function connectionAlertKey(row, nowMs) {
  return `connection_down:${row.id}:${weekKey(nowMs)}`
}

/** What the alert says. Pure. */
export function connectionAlertPayload(row, studioName) {
  const channel = ALERT_PLATFORMS[row.platform]
  const where = String(studioName || '').trim().slice(0, 80)
  return {
    title: `${channel} is disconnected`,
    body: `${where ? `${where}: ` : ''}${channel} messages are not reaching the inbox. Reconnect ${channel} in Settings, Integrations.`,
    // The channel's own notification switch, as the WhatsApp health alerts
    // ride theirs. The type routes it to the alerts channel and the inbox.
    category: row.platform,
    data: { type: 'number_health', platform: row.platform },
  }
}

/**
 * Alert on every row that calls for one. Never throws.
 * @param {object} db service-role client
 * @param {Array<{id:string, platform:string, location_id:string, status:string, is_active?:boolean}>} rows graded rows
 * @param {{ nowMs?: number }} [opts]
 * @returns {Promise<{ alerted: number, failed: number }>}
 */
export async function sendConnectionAlerts(db, rows, { nowMs = Date.now() } = {}) {
  const out = { alerted: 0, failed: 0 }
  const due = (Array.isArray(rows) ? rows : []).filter(isAlertable)
  if (!due.length) return out

  // The studio's name is a courtesy: an alert without it still says what broke.
  const names = new Map()
  try {
    const { data, error } = await db.from('locations').select('id, name').in('id', [...new Set(due.map((r) => r.location_id))])
    if (error) logWarn('connection-alerts', 'studio names not read; alerts go without them', { code: error.code ?? null })
    for (const loc of data || []) names.set(loc.id, loc.name)
  } catch (err) {
    logWarn('connection-alerts', 'studio names read threw; alerts go without them', { err })
  }

  for (const row of due) {
    let result = null
    try {
      result = await notifyUsersAtRolesOnce(db, connectionAlertKey(row, nowMs), row.location_id, ALERT_ROLES, connectionAlertPayload(row, names.get(row.location_id)))
    } catch (err) {
      logError('connection-alerts', 'alert threw; retried on the next run', { connection_id: row.id, platform: row.platform, err })
    }
    const outcome = pushOutcome(result)
    if (outcome === 'delivered') out.alerted += 1
    else if (outcome === 'failed') {
      out.failed += 1
      logWarn('connection-alerts', 'alert reached nobody; retried on the next run', { connection_id: row.id, platform: row.platform })
    }
  }
  return out
}
