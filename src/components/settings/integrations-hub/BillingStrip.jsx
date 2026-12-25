'use client'
import Link from 'next/link'
import { RetryButton, fmtDate, linkBtn } from './parts'

// ── Plan & wallet strip (INTEG-C4) ──

const eur = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
const fmtEurCents = (cents) => eur.format((Number(cents) || 0) / 100)

// Usage-vs-allowance bar: fill caps at 100%; past the allowance the
// numbers turn to the problem colour, with the "+N over · €X.XX drawn" suffix.
function PlanMeter({ label, used, allowance, overQty, overageDrawnCents }) {
  const pct = allowance > 0
    ? Math.min(100, Math.round((used / allowance) * 100))
    : (used > 0 ? 100 : 0)
  const over = overQty > 0
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
        <span className="min-w-0 text-un1t-subtle">{label}</span>
        <span className={`text-right ${over ? 'font-semibold text-un1t-danger' : 'text-un1t-subtle'}`}>
          {used.toLocaleString()} / {allowance.toLocaleString()}
          {over && <> · +{overQty.toLocaleString()} over · {fmtEurCents(overageDrawnCents)} drawn</>}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-un1t-control-hover">
        <div
          className={`h-full rounded-full ${over ? 'bg-un1t-danger' : 'bg-un1t-accent'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

// One pinned location's strip row: plan name/price · wallet balance
// with expiry (+ lapse warning) · the three meter bars. Read-only —
// mutations happen on the D1 billing page, reached via Manage plan.
function BillingStripRow({ row, locationName, showLocation, canManageBilling = false }) {
  const { plan, wallet, meters } = row
  return (
    <div className="flex flex-col gap-4 py-4 lg:flex-row lg:gap-8">
      <div className="lg:w-52 shrink-0">
        <div className="text-sm text-un1t-subtle">
          Plan{showLocation && locationName ? ` · ${locationName}` : ''}
        </div>
        <div className="mt-0.5 text-base font-semibold text-un1t-text">
          {plan.name}
          <span className="text-un1t-subtle font-normal"> · {fmtEurCents(plan.priceCents)}/mo</span>
        </div>
        <p className="mt-0.5 text-sm text-un1t-subtle">Pricing version effective {fmtDate(plan.effectiveFrom)}</p>
        {plan.addons?.length > 0 && (
          <p className="mt-0.5 text-sm text-un1t-subtle">
            + {plan.addons.map((a) => a.name).join(', ')}
          </p>
        )}
        {canManageBilling && (
          <div className="flex gap-2 pt-2">
            <Link href="/settings/billing" className={linkBtn()}>Manage plan</Link>
          </div>
        )}
      </div>
      <div className="lg:w-56 shrink-0">
        <div className="text-sm text-un1t-subtle">Wallet</div>
        <div className="mt-0.5 text-base font-semibold tabular-nums text-un1t-text">{fmtEurCents(wallet.balanceCents)}</div>
        <p className="mt-0.5 text-sm text-un1t-subtle">expires {fmtDate(wallet.expiresOn)}</p>
        {/* TZ.11a / D5 — the reset on the studio's clock, only when it differs. */}
        {wallet.resetsNote && <p className="mt-0.5 text-sm text-un1t-subtle">{wallet.resetsNote}</p>}
        {wallet.lapseWarning && (
          <p className="mt-1.5 rounded-lg bg-tone-apricot px-3 py-1.5 text-sm text-tone-apricot-ink">
            {fmtEurCents(wallet.balanceCents)} unused credit expires with the monthly reset.
          </p>
        )}
      </div>
      <div className="flex-1 grid gap-3 content-center">
        {meters.map((m) => (
          <PlanMeter
            key={m.key}
            label={m.label}
            used={m.used}
            allowance={m.allowance}
            overQty={m.overQty}
            overageDrawnCents={m.overageDrawnCents}
          />
        ))}
      </div>
    </div>
  )
}

export default function BillingStrip({ billing, scope, nameById, canManageBilling }) {
  const pinnedBilling = billing.filter((r) => r.plan)
  return (
    <>
      {/* ── Plan & wallet strip (INTEG-C4) — read-only, pinning-gated ──
          Manage-plan deep-links into the D1 billing page (/settings/billing,
          organisation admins only, C18 ORGROLE.1). C141 ORGROLE.2: billing
          rows exist only for locations of an organisation the viewer
          administers, so no rows in scope = no strip (never "No platform
          plan", a billing fact this viewer may not see). */}
      {billing.length > 0 && (
      <div className="mb-6 divide-y divide-un1t-border border-y border-un1t-border">
        {billing.some((r) => r.unreadable) ? (
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="text-sm text-tone-apricot-ink">Could not load the platform plan just now.</span>
            <div className="flex gap-2">
              <RetryButton id="billing" />
              {canManageBilling && <Link href="/settings/billing" className={linkBtn()}>Manage plan</Link>}
            </div>
          </div>
        ) : pinnedBilling.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="text-sm text-un1t-subtle">
              No platform plan{scope !== 'all' && nameById[scope] ? ` — ${nameById[scope]}` : ''}
            </span>
            {canManageBilling && <Link href="/settings/billing" className={linkBtn()}>Manage plan</Link>}
          </div>
        ) : pinnedBilling.map((row) => (
          <BillingStripRow
            key={row.locationId}
            row={row}
            locationName={nameById[row.locationId]}
            showLocation={scope === 'all'}
            canManageBilling={canManageBilling}
          />
        ))}
      </div>
      )}
    </>
  )
}
