// @ts-check
// HIREFEE.1 — who hears about a venue hire fee charge: the host (receipt, or
// "could not be taken" with a link to Billing), the venue studio (sale alert,
// ops alert). The hourly charge run (host-hire-fee-run.js) and the host's Pay
// now route call these.
//
// Never throws: each side effect has its own try/catch, so a failed email
// cannot stop the sale alert or the ops alert, and a notifier can never change
// a fee's recorded state. Failures are logged with logWarn.

import { sendTransactionalEmail } from '@/lib/postmark'
import { assembleHostRecipients } from '@/lib/host-notifications'
import { resolveHostOrgBrand } from '@/lib/host-org-brand'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { notifyNewSale } from '@/lib/sale-alert'
import { sendOpsAlert } from '@/lib/ops-alerts'
import { getLocationZone, DEFAULT_TZ } from '@/lib/location-time'
import { logWarn } from '@/lib/log'
import {
  formatEventDate,
  hireFeeReceiptSubject,
  renderHireFeeReceiptEmail,
  hireFeeOutstandingSubject,
  renderHireFeeOutstandingEmail,
  buildHireFeeOpsAlert,
} from '@/lib/host-hire-fee-email'

const MODULE = 'host-hire-fee-notify'

/**
 * Run one side effect; log and swallow any failure.
 * @param {string} step
 * @param {any} fee
 * @param {() => Promise<any>} fn
 */
async function guarded(step, fee, fn) {
  try {
    return await fn()
  } catch (err) {
    logWarn(MODULE, `${step} failed`, { fee_id: fee?.id, error: /** @type {any} */ (err)?.message })
    return undefined
  }
}

/**
 * The event date in the venue studio's zone; '' when unknown.
 * @param {any} db @param {any} fee @param {any} event
 */
async function eventDateLabel(db, fee, event) {
  let zone = DEFAULT_TZ
  try {
    zone = await getLocationZone(db, fee?.venue_location_id)
  } catch (err) {
    logWarn(MODULE, 'zone read failed', { fee_id: fee?.id, error: /** @type {any} */ (err)?.message })
  }
  return formatEventDate(event?.race_date, zone)
}

/**
 * The charge run hands over a host row without name, email or anchor
 * location, so read them from event_hosts by id and merge them over what we
 * were given. A failed read is logged and we carry on with what we have.
 * @param {any} db @param {any} host
 */
async function loadHost(db, host) {
  if (!host?.id) return host || null
  try {
    const { data, error } = await db.from('event_hosts').select('name, email, anchor_location_id').eq('id', host.id).maybeSingle()
    if (error) {
      logWarn(MODULE, 'host read failed', { host_id: host.id, error: error.message })
      return host
    }
    return data ? { ...host, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v != null)) } : host
  } catch (err) {
    logWarn(MODULE, 'host read failed', { host_id: host.id, error: /** @type {any} */ (err)?.message })
    return host
  }
}

/**
 * The host's own email plus every linked host_users login.
 * @param {any} db @param {any} host
 */
async function hostRecipients(db, host) {
  if (!host?.id) return assembleHostRecipients(host, [])
  const { data, error } = await db.from('host_users').select('email').eq('host_id', host.id)
  if (error) logWarn(MODULE, 'host logins read failed', { host_id: host.id, error: error.message })
  return assembleHostRecipients(host, data || [])
}

/**
 * The fee was taken.
 * @param {import('@/lib/supabase').Db} db
 * @param {{ fee: any, event: any|null, host: any|null }} args
 * @returns {Promise<{ sent: boolean }>}
 */
export async function notifyHireFeeCharged(db, { fee, event, host: passedHost }) {
  const emailedCount = await guarded('receipt email', fee, async () => {
    const host = await loadHost(db, passedHost)
    const recipients = await hostRecipients(db, host)
    if (recipients.length === 0) return 0
    const brand = await resolveHostOrgBrand(db, host)
    const htmlBody = renderHireFeeReceiptEmail({
      hostName: host?.name,
      eventName: event?.name,
      eventDate: await eventDateLabel(db, fee, event),
      amountCents: fee.amount_cents,
      currency: fee.currency,
      brand,
    })
    const subject = hireFeeReceiptSubject(brand)
    let ok = 0
    for (const to of recipients) {
      const sent = await guarded('receipt email send', fee, async () => {
        await sendTransactionalEmail(/** @type {any} */ ({
          to, subject, htmlBody, locationId: fee.venue_location_id, tag: 'host-hire-fee-receipt',
        }))
        return true
      })
      if (sent) ok += 1
    }
    return ok
  })

  await guarded('sale alert', fee, () => notifyNewSale(db, /** @type {any} */ ({
    source: 'venue_hire',
    saleId: fee.id,
    locationId: fee.venue_location_id,
    itemName: `Venue hire: ${event?.name || 'event'}`,
    amountCents: fee.amount_cents,
  })))

  return { sent: (emailedCount || 0) > 0 }
}

/**
 * The fee could not be taken and now needs the host (or a person).
 * @param {import('@/lib/supabase').Db} db
 * @param {{ fee: any, event: any|null, host: any|null, reason: 'no_card'|'declined'|'in_doubt_timeout' }} args
 * @returns {Promise<{ sent: boolean }>}
 */
export async function notifyHireFeeOutstanding(db, { fee, event, host: passedHost, reason }) {
  const emailedCount = await guarded('outstanding email', fee, async () => {
    const host = await loadHost(db, passedHost)
    const recipients = await hostRecipients(db, host)
    if (recipients.length === 0) return 0
    const brand = await resolveHostOrgBrand(db, host)
    const baseUrl = await resolveCustomerBaseUrl(db, host?.anchor_location_id || fee.venue_location_id || null)
    const htmlBody = renderHireFeeOutstandingEmail({
      hostName: host?.name,
      eventName: event?.name,
      eventDate: await eventDateLabel(db, fee, event),
      amountCents: fee.amount_cents,
      currency: fee.currency,
      reason,
      billingUrl: `${baseUrl}/host/billing`,
      brand,
    })
    const subject = hireFeeOutstandingSubject(reason, brand)
    let ok = 0
    for (const to of recipients) {
      const sent = await guarded('outstanding email send', fee, async () => {
        await sendTransactionalEmail(/** @type {any} */ ({
          to, subject, htmlBody, locationId: fee.venue_location_id, tag: 'host-hire-fee-outstanding',
        }))
        return true
      })
      if (sent) ok += 1
    }
    return ok
  })

  await guarded('ops alert', fee, () => {
    const alert = buildHireFeeOpsAlert({
      eventName: event?.name,
      amountCents: fee.amount_cents,
      currency: fee.currency,
      reason,
      feeId: fee.id,
      failureMessage: fee.failure_message,
      hostEmailed: (emailedCount || 0) > 0,
    })
    return sendOpsAlert({
      organizationId: fee.organization_id,
      locationId: fee.venue_location_id,
      subject: alert.subject,
      htmlBody: alert.htmlBody,
      pushBody: alert.pushBody,
    }, { db })
  })

  return { sent: (emailedCount || 0) > 0 }
}
