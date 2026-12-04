// Event-host (payee) operator helpers (EVENTS-HOST.2). Non-auth utilities
// shared across the /api/hosts routes. The auth gate stays INLINE in each
// route (each must literally call getCurrentUser() for check:route-guards).

import { sanitizeDomainLabel } from '@/lib/postmark-domains'

export const HOST_COLS =
  'id, name, email, payment_provider, stripe_connected_account_id, ' +
  'charges_enabled, payouts_enabled, details_submitted, ' +
  'onboarding_completed_at, requirements_currently_due, platform_fee_cents, ' +
  'organization_id, created_at, ' +
  // W1.L3b — the host's anchor location decides the tenant host its links
  // (onboarding, review emails) are minted on; NULL floors to the CRM host.
  'anchor_location_id, ' +
  // Sender identity (HOST-EMAIL.2, mig 400) — the HostDetail "Email sending"
  // card + /api/hosts/[id]/email-domain routes read these off loadHostForOrg.
  'sender_domain, sender_email, sender_name, sender_domain_verified, ' +
  'postmark_domain_id, email_daily_send_cap, reply_to_email, slug, ' +
  // HOST-CONSENT.1 — the host's own Postmark Broadcasts stream (per-host suppression list).
  'postmark_stream_id, ' +
  // W1.L3c — the host's anchor location (mig 388): the host invite mints its
  // set-password link on this location's tenant host.
  'anchor_location_id, ' +
  // HIREFEE.1 (mig 893) — the venue hire fee, the saved card's DISPLAY fields
  // and the consent, for the staff host screen. Never stripe_customer_id or
  // hire_payment_method_id: this list reaches a client component.
  'venue_hire_fee_cents, hire_card_brand, hire_card_last4, hire_card_exp_month, hire_card_exp_year, ' +
  'hire_consent_at, hire_consent_version, hire_consent_by'

/**
 * Load a host scoped to the caller's org. Returns null when the id is unknown
 * OR belongs to another org — callers 404 either way (no IDOR enumeration).
 * @param {import('@supabase/supabase-js').SupabaseClient} db  service-role client
 * @param {string} id
 * @param {string} orgId
 * @returns {Promise<object|null>}
 */
export async function loadHostForOrg(db, id, orgId) {
  const { data } = await db.from('event_hosts').select(HOST_COLS).eq('id', id).maybeSingle()
  if (!data || data.organization_id !== orgId) return null
  return data
}

// Derive + persist event_hosts.slug from the host name when still null
// (mig 400 leaves it NULL — provisioning is the lazy-derivation point).
// UNIQUE violations get a numeric suffix (acme, acme-2, acme-3, …).
export async function ensureHostSlug(db, host) {
  if (host.slug) return host.slug
  const base = sanitizeDomainLabel(host.name) || 'host'
  for (let n = 0; n < 25; n++) {
    const candidate = n === 0 ? base : `${base}-${n + 1}`
    const { error } = await db.from('event_hosts').update({ slug: candidate }).eq('id', host.id)
    if (!error) return candidate
    if (error.code !== '23505') throw new Error(`slug persist failed: ${error.message}`)
  }
  throw new Error(`could not derive a unique slug from "${base}"`)
}
