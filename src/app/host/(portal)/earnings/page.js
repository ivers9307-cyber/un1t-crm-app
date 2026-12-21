// Host earnings (HOSTPORTAL.1): revenue tiles, by-event money, Stripe balance,
// payouts and monthly statements in one place. Server-rendered + scoped to the
// signed-in host; the payouts block self-fetches once through the provider.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentHost } from '@/lib/host-auth'
import { getHostRevenue } from '@/lib/host-revenue'
import { createServerClient } from '@/lib/supabase'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { logWarn } from '@/lib/log'
import { formatHostMoney, eventMoneyCents, moneyLabel, netTitle, isStripeHost } from '@/lib/host-portal'
import { HostPayoutsProvider, HostBalance, HostPayoutList } from '@/components/host/HostPayouts'
import HostStatements from '@/components/host/HostStatements'
import { HOST_EYEBROW, HOST_H1, HOST_HINT, HOST_LIST, HOST_META, HOST_ROW } from '@/components/host/host-ui'

export const dynamic = 'force-dynamic'

export default async function HostEarningsPage() {
  const session = await getCurrentHost()
  if (!session) redirect('/host/login')

  const db = createServerClient()
  let revenue = null
  try {
    revenue = await getHostRevenue(db, session.host.id)
  } catch (e) {
    logWarn('host-earnings', 'revenue read failed', { err: e })
    revenue = null
  }
  const cur = revenue?.currency || 'EUR'

  // HOSTEARN.1 — every figure is one of five labelled lines from
  // host-revenue.js: gross ticket sales (the buyer's booking fee is not in
  // it), refunds, disputes held, payment processing fees and the net. A fee
  // that is not recorded is said to be not recorded, never shown as 0, and the
  // net then says it is before processing fees. A non-Stripe host is collected
  // for by the studio: no processing fee is ever recorded for them, so they
  // see sales, refunds and what is left after refunds.
  const isStripe = isStripeHost(session.host)
  const t = revenue?.totals || {}
  const feesKnown = t.fee_known_count || 0
  const feesExpected = t.fee_expected_count || 0
  const allFeesKnown = t.net_basis === 'after_fees'
  const money = (cents) => formatHostMoney(cents, cur)

  const tiles = !revenue
    ? []
    : [
        { label: 'Gross ticket sales', value: money(t.ticket_sales_cents) },
        { label: 'Refunds', value: money(t.refunds_cents) },
      ]
  // STRIPEDISPUTE.1 — money Stripe is holding or has kept after a card dispute.
  // Shown only when there is some, so most hosts never see the tile.
  const disputedCents = t.disputes_cents || 0
  if (disputedCents > 0) tiles.push({ label: 'Disputes held', value: money(disputedCents) })
  if (revenue && isStripe) {
    tiles.push({
      label: 'Payment processing fees',
      value: feesKnown > 0 || feesExpected === 0 ? money(t.processing_fee_cents) : 'Not recorded',
      sub: allFeesKnown || feesKnown === 0 ? null : `for ${feesKnown} of ${feesExpected} payments`,
    })
  }
  // One title for every host and state (netTitle): a partial net is "before
  // some processing fees", never "before processing fees".
  if (revenue) tiles.push({ label: netTitle(session.host, t), value: money(t.net_cents) })
  const tilesGridCls = tiles.length >= 4
    ? 'grid grid-cols-2 sm:grid-cols-4 gap-3'
    : 'grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-2xl'

  const hasSales = !!revenue && revenue.totals.paidCount > 0
  const perEvent = hasSales ? revenue.perEvent || [] : []

  return (
    <HostPayoutsProvider>
      <h1 className={HOST_H1}>Earnings</h1>

      {hasSales && (
        <p className={`${HOST_META} mt-2`}>
          {revenue.totals.paidCount} paid booking{revenue.totals.paidCount === 1 ? '' : 's'} ·{' '}
          {money(eventMoneyCents(session.host, t))} {moneyLabel(session.host, t)}
        </p>
      )}
      {isStripe && session.host.stripe_connected_account_id && (
        <p className="mt-3">
          <a href="https://dashboard.stripe.com" target="_blank" rel="noopener noreferrer"
             className="text-xs text-host-hint hover:text-host-text">Stripe dashboard →</a>
        </p>
      )}

      <HostBalance />

      <section className="mt-8">
        <h2 className={`${HOST_EYEBROW} mb-3`}>All time</h2>
        {revenue === null ? (
          <p className={HOST_HINT}>Revenue is unavailable right now.</p>
        ) : !hasSales ? (
          <p className={HOST_HINT}>No ticket sales yet.</p>
        ) : (
          <div className={tilesGridCls}>
            {tiles.map((tl) => (
              <div key={tl.label} className="rounded-xl border border-host-border bg-host-panel px-4 py-3">
                <p className={HOST_META}>{tl.label}</p>
                <p className="text-lg font-semibold mt-1 tabular-nums">{tl.value}</p>
                {tl.sub ? <p className={`${HOST_META} mt-0.5`}>{tl.sub}</p> : null}
              </div>
            ))}
          </div>
        )}
        {hasSales && isStripe && (
          <p className={`${HOST_HINT} mt-3`}>
            The booking fee is paid by the buyer on top of the ticket price and goes to {PLATFORM_NAME}. It is not in these figures.
            {allFeesKnown ? '' : ' Stripe takes its processing fee from each payment before it reaches your balance. That fee is not recorded here for every payment, so your Stripe dashboard has the exact payouts.'}
          </p>
        )}
        {hasSales && isStripe && (
          <p className={`${HOST_HINT} mt-2`}>
            These figures come from the bookings and refunds made here. A refund made directly in Stripe, and Stripe&apos;s own dispute fees, can differ. Your Stripe dashboard is the record of your payouts.
          </p>
        )}
      </section>

      {perEvent.length > 0 && (
        <section className="mt-8">
          <h2 className={`${HOST_EYEBROW} mb-3`}>By event</h2>
          <ul className={`${HOST_LIST} overflow-hidden`}>
            {perEvent.map((r) => (
              <li key={r.event_id}>
                <Link href={`/host/events/${r.event_id}`}
                      className={`${HOST_ROW} flex items-center justify-between gap-4`}>
                  <span className="min-w-0">
                    <span className="block font-medium truncate">{r.name}</span>
                    <span className={`block ${HOST_META}`}>{r.race_date || '—'} · {r.paidCount} sold</span>
                  </span>
                  <span className="shrink-0 text-sm tabular-nums" title={moneyLabel(session.host, r)}>
                    {formatHostMoney(eventMoneyCents(session.host, r), cur)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <HostPayoutList />

      <HostStatements />
    </HostPayoutsProvider>
  )
}
