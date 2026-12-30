// SAAS4-O2 — per-tenant ops-alert routing (SaaS machinery plan §4).
//
// Ops/billing notices (cap warnings, sync-stale, and future
// token-expiring / queue-backlog events) route to the ORG's configured
// recipient emails (org_settings.ops_alert_emails, mig 424 — editable
// beside the hard caps on /settings/usage). No recipients configured →
// the pre-O2 behaviour stays: an uncategorised push to the location's
// masters, owners and managers with push on. So shipping this
// changes nothing until a tenant sets recipients.
//
// Design note: the plan sketched this on locations.notification_config,
// but that registry is lead-time/role shaped and per-location, while
// the live ops notices are org-level (caps) — org_settings emails are
// the simpler truth. Per-location granularity can layer later.
//
// Always best-effort: an alert-delivery failure must never fail the
// cron that raised it.

import { createServerClient } from '@/lib/supabase'
import { sendTransactionalEmail } from '@/lib/postmark'
import { sendPushToRolesAtLocation } from '@/lib/push'
import { ADMIN_ROLES } from '@/lib/schemas'
import { logWarn } from '@/lib/log'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** Normalise a comma-separated string or TEXT[] into clean emails. */
export function parseOpsAlertEmails(input) {
  const parts = Array.isArray(input) ? input : String(input || '').split(',')
  const out = []
  for (const raw of parts) {
    const email = String(raw || '').trim().toLowerCase()
    if (email && EMAIL_RE.test(email) && !out.includes(email)) out.push(email)
  }
  return out
}

/**
 * Deliver one ops alert for an org. Email to configured recipients; when
 * none, an uncategorised push to the location's admins (see below). Never throws.
 *
 * @param {{ organizationId: string, locationId?: string|null,
 *           subject: string, htmlBody: string, pushBody?: string,
 *           pushFallback?: boolean }} alert (pushFallback:false = email only)
 *   locationId is used for email attribution/branding and as the push
 *   fallback target.
 * @param {{ db?: object, sendEmail?: Function, sendPush?: Function }} [deps]
 * @returns {Promise<{ channel: 'email'|'push_fallback'|'none', recipients?: number }>}
 */
export async function sendOpsAlert(alert, { db, sendEmail, sendPush } = {}) {
  try {
    const client = db || createServerClient()
    const email = sendEmail || sendTransactionalEmail
    const push = sendPush || sendPushToRolesAtLocation

    const { data: settings } = await client
      .from('org_settings')
      .select('ops_alert_emails')
      .eq('organization_id', alert.organizationId)
      .maybeSingle()
    const recipients = parseOpsAlertEmails(settings?.ops_alert_emails)

    if (recipients.length === 0) {
      // Pre-O2 behaviour: a push fallback. No notify_* category fits an ops
      // notice, so it is sent UNCATEGORISED, which does NOT mean master-only:
      // readPushAllowedIds then gates only on the master switch
      // (push_notifications), so it reaches every active master, owner and
      // manager (ADMIN_ROLES) at the location who has push on (C31 PUSHNITS.1).
      // `pushFallback: false` opts a call out (the paid-offer alert has its own
      // categorised sale push); every other caller keeps the fallback.
      if (alert.locationId && alert.pushFallback !== false) {
        await push(alert.locationId, ADMIN_ROLES, {
          title: alert.subject,
          body: alert.pushBody || alert.subject,
          list: { title: 'Studio alert', body: 'Something at the studio needs an owner or manager to look at it.' },
        })
      }
      return alert.pushFallback === false ? { channel: 'none' } : { channel: 'push_fallback' }
    }

    for (const to of recipients) {
      try {
        await email({
          to,
          subject: alert.subject,
          htmlBody: alert.htmlBody,
          locationId: alert.locationId ?? null,
          tag: 'ops-alert',
        })
      } catch (e) {
        logWarn('ops-alerts', 'send failed', { to, err: e?.message || e })
      }
    }
    return { channel: 'email', recipients: recipients.length }
  } catch (e) {
    logWarn('ops-alerts', 'sendOpsAlert swallowed', { err: e?.message || e })
    return { channel: 'none' }
  }
}
