// @ts-check
// SUPPLIERMATCH.1 — keep supplier matching current without a paid read.
//
// Two jobs, both run by the invoice sweeper (process-invoice-analysis):
//
//   refreshStaleSupplierList  The CRM's copy of a studio's Xero contacts was
//     only refreshed by hand, and went months stale. Once a day per connected
//     studio it is pulled again. One studio per call, claimed by a
//     compare-and-set on contacts_sync_tried_at: two overlapping pulls would
//     each sweep the other's rows as stale and empty the list. The claim is a
//     TRY, never a sync: only pullContacts stamps contacts_last_synced_at, once
//     the list is really in (XEROHONEST.1).
//
//   rematchUnmatchedSuppliers  A row flagged "New supplier" or "No VAT rate" is
//     looked at again when something that could clear it has changed since it
//     was last checked: the studio's contact list or tax rates were refreshed,
//     or the studio sent a bill to Xero (a person picked a supplier, which teaches the name). The
//     row's prepared_at is re-stamped, so each change costs one look per row.
//     Rows that were never prepared on arrival (prepared_at null) are left
//     alone.
//
// Neither reads a file, calls the reader or sends anything to Xero.

import { logWarn } from '@/lib/log'
import { pullContacts } from '@/lib/xero/contacts-sync'
import { recheckInvoiceRow } from '@/lib/invoices-queue/prepare'

const MODULE = 'supplier-refresh'
export const SUPPLIER_LIST_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const REMATCH_LIMIT = 25

/**
 * When a studio's list was last pulled or last tried, whichever is later (0: never).
 * @param {{ contacts_last_synced_at: string|null, contacts_sync_tried_at: string|null }} c
 */
const lastLookMs = (c) => Math.max(Date.parse(c.contacts_last_synced_at || '') || 0, Date.parse(c.contacts_sync_tried_at || '') || 0)
// The reasons a later look can clear without a person: the supplier may now be
// matched, and (VATRATE.1) the VAT rate may now be derived.
const RECHECKED_REASONS = ['new_supplier', 'no_vat_rate']

/** @param {any} e */
const messageOf = (e) => (e instanceof Error ? e.message : String(e))

/**
 * Refresh the Xero contact list of at most one connected studio whose copy is
 * older than a day. Never throws.
 *
 * @param {import('@/lib/supabase').Db} db  service-role client
 * @param {{ now?: () => Date, pull?: (locationId: string) => Promise<any> }} [deps]
 * @returns {Promise<{ refreshed: string|null }>} the studio refreshed, if any
 */
export async function refreshStaleSupplierList(db, deps = {}) {
  try {
    const now = (deps.now || (() => new Date()))()
    const cutoff = now.getTime() - SUPPLIER_LIST_MAX_AGE_MS
    const { data, error } = await db
      .from('xero_connections')
      .select('location_id, contacts_last_synced_at, contacts_sync_tried_at')
      .order('location_id', { ascending: true })
    if (error || !Array.isArray(data)) return { refreshed: null }

    const stale = data
      .filter((c) => c.location_id && lastLookMs(c) < cutoff)
      // Never looked at first, then the oldest.
      .sort((a, b) => lastLookMs(a) - lastLookMs(b))
    const target = stale[0]
    if (!target) return { refreshed: null }

    // Claim: only the tick that moves the stamp off the value it read pulls.
    let claim = db
      .from('xero_connections')
      .update({ contacts_sync_tried_at: now.toISOString() })
      .eq('location_id', target.location_id)
    claim = target.contacts_sync_tried_at
      ? claim.eq('contacts_sync_tried_at', target.contacts_sync_tried_at)
      : claim.is('contacts_sync_tried_at', null)
    const { data: claimed, error: claimErr } = await claim.select('location_id')
    if (claimErr || !Array.isArray(claimed) || claimed.length === 0) return { refreshed: null }

    try {
      await (deps.pull || pullContacts)(target.location_id)
      return { refreshed: target.location_id }
    } catch (e) {
      // The try stays stamped, so a broken connection is tried once a day, not every tick.
      logWarn(MODULE, 'could not refresh the Xero contact list', { location_id: target.location_id, error: messageOf(e) })
      return { refreshed: null }
    }
  } catch (e) {
    logWarn(MODULE, 'supplier list refresh failed', { error: messageOf(e) })
    return { refreshed: null }
  }
}

/**
 * Look again for the supplier of rows flagged "New supplier", where the
 * studio's contact list or its sent bills changed since the row was checked.
 * Never throws.
 *
 * @param {import('@/lib/supabase').Db} db  service-role client
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<{ checked: number, matched: number }>}
 */
export async function rematchUnmatchedSuppliers(db, opts = {}) {
  const limit = opts.limit ?? REMATCH_LIMIT
  let checked = 0
  let matched = 0
  try {
    const { data: connections, error } = await db
      .from('xero_connections')
      .select('location_id, contacts_last_synced_at, tax_rates_last_synced_at')
      .order('location_id', { ascending: true })
    if (error || !Array.isArray(connections)) return { checked, matched }

    for (const c of connections) {
      if (checked >= limit || !c.location_id) continue

      const { data: lastSent } = await db
        .from('invoices_queue')
        .select('forwarded_at')
        .eq('location_id', c.location_id)
        .eq('status', 'forwarded')
        .not('forwarded_at', 'is', null)
        .order('forwarded_at', { ascending: false })
        .limit(1)
      const changedAt = [c.contacts_last_synced_at, c.tax_rates_last_synced_at, lastSent?.[0]?.forwarded_at]
        .filter((t) => typeof t === 'string')
        .map(String)
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0]
      if (!changedAt) continue

      const { data: rows, error: rowsErr } = await db
        .from('invoices_queue')
        .select('*')
        .eq('location_id', c.location_id)
        .eq('status', 'extracted')
        .overlaps('review_reasons', RECHECKED_REASONS)
        .lt('prepared_at', changedAt)
        .order('prepared_at', { ascending: true })
        .limit(limit - checked)
      if (rowsErr || !Array.isArray(rows)) continue

      for (const row of rows) {
        const { reasons } = await recheckInvoiceRow(db, row, { rematchSupplier: true })
        checked++
        // Counted when a reason this pass can clear has gone.
        if (RECHECKED_REASONS.some((r) => row.review_reasons?.includes(r) && !reasons.includes(r))) matched++
      }
    }
  } catch (e) {
    logWarn(MODULE, 'supplier rematch failed', { error: messageOf(e) })
  }
  return { checked, matched }
}
