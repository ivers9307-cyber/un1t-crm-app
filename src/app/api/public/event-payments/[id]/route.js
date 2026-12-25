// GET /api/public/event-payments/[id]
//
// Public — no auth. Read-only status of a single race_payments row.
// Used by:
//   - The embedded checkout page (/event-pay/[paymentId]) to render
//     the Revolut SDK, then poll after the buyer completes payment.
//   - The post-payment confirmation page (/race/[slug]/confirmed)
//     to show the right state if the buyer arrives before the
//     webhook lands.
//
// Privacy: returns ONLY the fields the browser needs to drive the
// checkout UI. No contact emails or phone numbers. The id itself is
// a UUID — knowing it shouldn't leak material information.

import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase'
import { refreshRacePaymentFromProvider } from '@/lib/race-payments'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { GAP_PAYMENT_KIND } from '@/lib/registration-entry'
import { pendingLapsed } from '@/lib/entry-policy'

export const runtime = 'nodejs'

export async function GET(request, props) {
  const params = await props.params;
  const db = createServerClient()

  // Id-enumeration guard (audit H2a). Keyed on IP alone — an enumerator varies
  // the UUID, so a per-id bucket would never fill (deposit-view convention).
  // The checkout page fetches this once per load (no poll loop), so 30-per-
  // 5-min is generous for a buyer reloading; it also caps the provider-refresh
  // side effect (each pending read may call Stripe/Revolut). Fails open inside
  // checkRateLimit so a limiter outage never blocks a real checkout.
  const ip = getClientIp(request)
  const limit = await checkRateLimit(db, `event-payment:${ip}`, { max: 30, windowMs: 5 * 60_000 })
  if (!limit.allowed) return rateLimitResponse(limit)

  const { data, error } = await db
    .from('race_payments')
    .select(`
      id, status, amount_cents, currency, kind, registration_move_id, metadata,
      payment_provider, payment_provider_ref,
      payment_checkout_token, payment_checkout_url, connected_account_id,
      application_fee_cents,
      race_event_id, race_registration_id,
      race:race_event_id ( id, name, slug, entry_policy ),
      registration:race_registration_id ( id, status, registered_at, team_id,
        teams:team_id ( name, size ) ),
      move:registration_move_id ( gap_settled_at, gap_settled_how )
    `)
    .eq('id', params.id)
    .maybeSingle()

  if (error || !data) {
    return NextResponse.json({ success: false, error: 'Payment not found' }, { status: 404 })
  }

  // If the front-end is asking and the payment is still pending,
  // refresh from the provider in case the webhook hasn't landed yet.
  // Side effect: markRacePaymentStatus may update the row inline. `kind` and
  // `registration_move_id` are selected above for it: a paid price
  // difference (EVENT-MOVE.5) must take its move_gap branch here too, never
  // the entry side effects.
  let row = data
  if (
    data.status === 'pending' &&
    (data.payment_provider === 'revolut' || data.payment_provider === 'stripe_connect') &&
    data.payment_provider_ref
  ) {
    try {
      const refreshed = await refreshRacePaymentFromProvider(db, data)
      if (refreshed) {
        // Re-fetch the joined view since refresh only returns the bare row.
        const { data: re } = await db
          .from('race_payments')
          .select(`
            id, status, amount_cents, currency, kind, registration_move_id, metadata,
            payment_provider, payment_provider_ref,
            payment_checkout_token, payment_checkout_url,
            race_event_id, race_registration_id,
            race:race_event_id ( id, name, slug, entry_policy ),
            registration:race_registration_id ( id, status, registered_at, team_id,
              teams:team_id ( name, size ) ),
            move:registration_move_id ( gap_settled_at, gap_settled_how )
          `)
          .eq('id', params.id)
          .maybeSingle()
        if (re) row = re
      }
    } catch {
      // Refresh failures shouldn't break the read.
    }
  }

  // EVENT-MOVE.5 — a difference link that can no longer be paid: expired
  // (the provider session lapsed, or it failed) or settled by hand. The
  // checkout shows a message instead of mounting a widget.
  const isGap = row.kind === GAP_PAYMENT_KIND
  const settled = isGap && !!row.move?.gap_settled_at

  // EVENT-MOVE.6 — a customer's own date change (metadata.pending_move). Only
  // the flag: the way back to the entry page travels in the pay link's
  // #back= fragment, so this payment-id route never hands out an entry token.
  const isDateChange = isGap && !!row.metadata?.pending_move

  // ENTRYPOLICY.1 — an unpaid entry past its hold is lapsed, by the one rule
  // the registration read and the entry page use (`pendingLapsed`). A lapsed
  // entry is never resumed, so the checkout must not take money for it. Only
  // the boolean leaves: the policy and the entry's date stay server-side.
  const entryLapsed = !isGap && !!row.registration && pendingLapsed(row.registration, Date.now(), row.race || null)

  return NextResponse.json({
    success: true,
    data: {
      id: row.id,
      status: row.status,
      entry_lapsed: entryLapsed,
      // EVENT-MOVE.5 — 'move_gap' is a moved entry's price difference: the
      // checkout labels it so and shows no roster.
      kind: row.kind || 'entry',
      expired: isGap && (row.status === 'abandoned' || row.status === 'failed'),
      settled,
      settled_how: settled ? (row.move.gap_settled_how || null) : null,
      // EVENT-MOVE.6 — a customer's own date change (no pending move echoed).
      is_date_change: isDateChange,
      amount_cents: row.amount_cents,
      // The per-ticket booking fee UN1T adds on top (0/null for Revolut and
      // internal events). Ticket subtotal = amount_cents − booking_fee_cents.
      // Lets the checkout page itemise "what you're paying for" without the
      // buyer having to expand Stripe's collapsed "View details".
      booking_fee_cents: row.application_fee_cents || 0,
      currency: row.currency,
      provider: row.payment_provider,
      checkout: {
        // For Stripe embedded, `token` carries the Checkout Session
        // client_secret and `connected_account_id` is the host acct the
        // browser must init Stripe.js against (direct charge). For Revolut,
        // `token` is the order token and connected_account_id is null.
        token: row.payment_checkout_token,
        url: row.payment_checkout_url,
        connected_account_id: row.connected_account_id || null,
      },
      race: row.race ? { id: row.race.id, name: row.race.name, slug: row.race.slug } : row.race,
      registration: row.registration
        ? {
            id: row.registration.id,
            status: row.registration.status,
            team_name: row.registration.teams?.name || null,
            team_size: row.registration.teams?.size || null,
          }
        : null,
    },
  })
}
