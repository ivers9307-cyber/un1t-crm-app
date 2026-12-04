'use client'

// OrderDetail — single-order drill-in (Phase 3 follow-up).
// Sections: header (status + amount + buyer), source summary
// (race or car), retry chain, event timeline.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2, AlertCircle, ArrowLeft, ExternalLink, Tag, Calendar, Users, Receipt, Clock, BadgeCheck, Car, Ban } from 'lucide-react'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { refundOutcomeText, refundOutcomeNeedsAction } from '@/lib/refund-booking-copy'

export default function OrderDetail({ orderId }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(() => {
    fetch(`/api/orders/${orderId}`)
      .then(r => r.json())
      .then(j => {
        if (!j.success) setError(j.error || 'Could not load order')
        else setData(j.data)
      })
      .catch(e => setError(e.message || 'Network error'))
  }, [orderId])

  useEffect(() => { load() }, [load])

  // ORDERS-CANCEL.1 — clear a pending order (e.g. a duplicate attempt).
  const [cancelConfirming, setCancelConfirming] = useState(false)
  const [cancelBusy, setCancelBusy] = useState(false)
  const [cancelError, setCancelError] = useState(null)
  const viewerZone = useViewerZone()

  async function handleCancel() {
    setCancelBusy(true)
    setCancelError(null)
    try {
      const r = await fetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setCancelError(j.error || `Cancel failed (${r.status})`)
        setCancelBusy(false)
        return
      }
      setCancelConfirming(false)
      setCancelBusy(false)
      load()
    } catch (e) {
      setCancelError(e.message || 'Network error')
      setCancelBusy(false)
    }
  }

  if (error) {
    return (
      <div className="bg-red-500/10 border border-red-500/30 text-red-700 text-sm rounded-md p-3 inline-flex items-start gap-2">
        <AlertCircle size={14} className="mt-0.5 shrink-0" /> {error}
      </div>
    )
  }
  if (!data) {
    return (
      <div className="text-sm text-un1t-subtle inline-flex items-center gap-2">
        <Loader2 size={14} className="animate-spin" /> Loading order…
      </div>
    )
  }

  const { order, retry_chain: chain, events, source } = data
  // TZ.16 (D3 = A) — every stamp on the order in its studio's zone (the route's
  // `timezone`), abbreviation only when the browser is elsewhere.
  const when = (iso) => fmtDateTime(iso, data.timezone, viewerZone)

  return (
    <div className="space-y-6">
      <Link href="/orders" className="inline-flex items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text">
        <ArrowLeft size={14} /> Back to Orders
      </Link>

      {/* Header card */}
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-un1t-subtle mb-1">
              {ORDER_SOURCE_LABELS[order.source_type] || order.source_type}
            </div>
            <div className="text-3xl font-bold text-un1t-text tabular-nums">
              {formatMoney(order.amount_cents, order.currency)}
            </div>
            <div className="mt-2"><StatusPill status={order.status} /></div>
            {order.status === 'pending' && (
              <div className="mt-3">
                {!cancelConfirming ? (
                  <button
                    type="button"
                    onClick={() => setCancelConfirming(true)}
                    className="text-xs text-un1t-subtle hover:text-red-700 inline-flex items-center gap-1"
                    title="Clear this pending order (e.g. a duplicate payment attempt)"
                  >
                    <Ban size={12} /> Cancel pending order
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-un1t-subtle">Clear this pending order?</span>
                    <button
                      type="button"
                      onClick={handleCancel}
                      disabled={cancelBusy}
                      className="text-xs bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      {cancelBusy ? <Loader2 size={11} className="animate-spin" /> : null}
                      {cancelBusy ? 'Cancelling…' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setCancelConfirming(false); setCancelError(null) }}
                      disabled={cancelBusy}
                      className="text-xs text-un1t-subtle hover:text-un1t-text"
                    >
                      Keep
                    </button>
                  </div>
                )}
                {cancelError && <div className="text-[11px] text-red-700 mt-1">{cancelError}</div>}
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="text-sm text-un1t-text">{order.contact_name || order.contact_email}</div>
            {order.contact_name && (
              <div className="text-xs text-un1t-subtle">{order.contact_email}</div>
            )}
            {order.contact_phone && (
              <div className="text-xs text-un1t-subtle">{order.contact_phone}</div>
            )}
            <div className="text-[11px] text-un1t-muted mt-2">
              Created {when(order.created_at)}
            </div>
            {order.completed_at && (
              <div className="text-[11px] text-un1t-muted">
                Completed {when(order.completed_at)}
              </div>
            )}
            {order.refunded_at && (
              <div className="text-[11px] text-purple-700">
                Refunded {when(order.refunded_at)}
              </div>
            )}
            {order.status === 'cancelled' && order.metadata?.cancelled_at && (
              <div className="text-[11px] text-slate-600">
                Cancelled {when(order.metadata.cancelled_at)}
              </div>
            )}
          </div>
        </div>
        <div className="mt-3 pt-3 border-t border-un1t-border text-[11px] text-un1t-subtle flex items-center gap-3 flex-wrap">
          {order.payment_provider && (
            <span className="inline-flex items-center gap-1">
              <Receipt size={11} /> {order.payment_provider}
            </span>
          )}
          {order.payment_provider_ref && (
            <span className="font-mono">{order.payment_provider_ref}</span>
          )}
          {order.metadata?.refund_reason && (
            <span className="text-purple-700">Reason: {order.metadata.refund_reason}</span>
          )}
        </div>
      </div>

      {/* Source summary */}
      <SourceSummary source={source} when={when} />

      {/* REFUNDCANCEL.1 — what each refund did to the booking. */}
      <RefundBookingHistory refunds={data.refunds} when={when} />

      {/* Retry chain — each pending line can be cancelled inline so an
          operator can clear out a buyer's duplicate attempts from here. */}
      {chain.length > 1 && (
        <section>
          <h3 className="text-sm font-semibold text-un1t-text mb-2 inline-flex items-center gap-2">
            <Tag size={14} /> Retry chain
          </h3>
          <div className="space-y-2">
            {chain.map((c) => (
              <ChainRow key={c.id} c={c} isCurrent={c.id === order.id} onCancelled={load} when={when} />
            ))}
          </div>
        </section>
      )}

      {/* Event timeline */}
      <section>
        <h3 className="text-sm font-semibold text-un1t-text mb-2 inline-flex items-center gap-2">
          <Clock size={14} /> Event timeline
        </h3>
        {events.length === 0 ? (
          <div className="text-xs text-un1t-subtle italic px-2 py-3">No events recorded yet.</div>
        ) : (
          <ol className="border-l border-un1t-border ml-2 space-y-2">
            {events.map((e) => (
              <li key={e.id} className="pl-4 relative">
                <span className="absolute -left-[5px] top-1.5 w-2 h-2 rounded-full bg-un1t-border" />
                <div className="flex items-baseline gap-2">
                  <span className="text-sm font-mono text-un1t-text">{e.event_type}</span>
                  <span className="text-[11px] text-un1t-subtle">{when(e.occurred_at)}</span>
                </div>
                {e.event_metadata && (
                  <div className="text-[11px] text-un1t-subtle mt-0.5 font-mono truncate max-w-full">
                    {JSON.stringify(e.event_metadata)}
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}

// One retry-chain row. The info area links to that order; a pending row
// also gets an inline Cancel (ORDERS-CANCEL.1) so the operator can clear
// duplicate attempts without opening each one. onCancelled refetches.
function ChainRow({ c, isCurrent, onCancelled, when }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)

  async function cancel() {
    if (busy) return
    if (typeof window !== 'undefined' && !window.confirm('Cancel this pending order? It moves to the Cancelled tab.')) return
    setBusy(true)
    setErr(null)
    try {
      const r = await fetch(`/api/orders/${c.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setErr(j.error || `Cancel failed (${r.status})`)
        setBusy(false)
        return
      }
      onCancelled?.()
    } catch (e) {
      setErr(e.message || 'Network error')
      setBusy(false)
    }
  }

  return (
    <div className={`bg-un1t-surface border rounded-md ${isCurrent ? 'border-un1t-text' : 'border-un1t-border'}`}>
      <div className="flex items-center justify-between gap-3 p-3">
        <Link href={`/orders/${c.id}`} className="flex items-center gap-3 flex-1 min-w-0 hover:opacity-80">
          <StatusPill status={c.status} />
          <span className="text-sm text-un1t-text tabular-nums">
            {formatMoney(c.amount_cents, c.currency)}
          </span>
          <span className="text-[11px] text-un1t-subtle">{when(c.created_at)}</span>
          {isCurrent && (
            <span className="text-[10px] uppercase tracking-wider text-un1t-muted">this order</span>
          )}
        </Link>
        <div className="flex items-center gap-3 shrink-0">
          {c.status === 'pending' && (
            <button
              type="button"
              onClick={cancel}
              disabled={busy}
              title="Cancel this pending order"
              className="text-[11px] text-un1t-subtle hover:text-red-700 inline-flex items-center gap-1 disabled:opacity-50"
            >
              {busy ? <Loader2 size={11} className="animate-spin" /> : <Ban size={11} />} Cancel
            </button>
          )}
          <Link href={`/orders/${c.id}`} className="text-un1t-subtle hover:text-un1t-text">
            <ExternalLink size={12} />
          </Link>
        </div>
      </div>
      {err && <div className="text-[11px] text-red-700 px-3 pb-2">{err}</div>}
    </div>
  )
}

// ORDERSTRIALS.1 — the header's name for each kind of order.
const ORDER_SOURCE_LABELS = {
  race_registration: 'Race signup',
  car_deposit: 'Car deposit',
  trial_purchase: 'Paid trial',
  offer_purchase: 'Offer',
  class_booking: 'Class booking',
  donation: 'Donation',
  staff_payment_link: 'Payment link',
  class_fee: 'Class fee',
}

// REFUNDCANCEL.1 — each refund that went through, and what it did to the
// booking: a refund of an upcoming event entry cancels it (always on a full
// refund, by choice on a partial one). The outcome is saved on the refund row.
export function RefundBookingHistory({ refunds, when }) {
  const done = (refunds || []).filter((r) => r.status === 'completed')
  if (!done.length) return null
  return (
    <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-2">
      <h3 className="text-sm font-semibold text-un1t-text">Refunds</h3>
      <ul className="space-y-2">
        {done.map((r) => {
          const outcome = refundOutcomeText(r)
          const warn = refundOutcomeNeedsAction(r.booking_outcome)
          return (
            <li key={r.id} className="text-[12px]">
              <div className="text-un1t-text">
                {formatMoney(r.amount_cents, r.currency)} <span className="text-un1t-subtle">refunded {when(r.created_at)}{r.actor_type === 'host' ? ` by host ${r.actor_label || ''}`.trimEnd() : ''}</span>
              </div>
              {outcome && <div className={warn ? 'text-amber-700' : 'text-emerald-700'}>{outcome}</div>}
              {r.booking_outcome === 'failed' && r.booking_error && <div className="text-un1t-subtle">Reason: {r.booking_error}</div>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// A refund of a trial or an offer moves money only (Richard's decision,
// 19 Nov 2026): what was bought stays, and staff undo it by hand.
function RefundUndoNote({ children }) {
  return (
    <p className="text-[11px] text-amber-700 pt-2 border-t border-un1t-border">
      A refund does not undo this purchase. {children}
    </p>
  )
}

function SourceSummary({ source, when }) {
  if (!source?.kind) return null
  if (source.kind === 'trial_purchase') {
    const t = source.trial
    return (
      <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold text-un1t-text inline-flex items-center gap-2">
          <Receipt size={14} /> Trial details
        </h3>
        <div className="text-sm text-un1t-text">{t?.product_name || '(unknown trial)'}</div>
        <div className="grid grid-cols-2 gap-2 text-[12px] text-un1t-subtle">
          {t?.status && <div>Status: <span className="text-un1t-text">{t.status.replaceAll('_', ' ')}</span></div>}
          {t?.duration_days != null && <div>Length: <span className="text-un1t-text">{t.duration_days} days</span></div>}
          {t?.paid_at && <div>Paid: <span className="text-un1t-text">{when(t.paid_at)}</span></div>}
          {t?.granted_at && <div>Granted: <span className="text-un1t-text">{when(t.granted_at)}</span></div>}
          {t?.class_name && <div>First class: <span className="text-un1t-text">{t.class_name}{t.class_starts_at ? `, ${when(t.class_starts_at)}` : ''}</span></div>}
        </div>
        <RefundUndoNote>If the trial should end, remove its credits or membership in the booking system.</RefundUndoNote>
      </section>
    )
  }
  if (source.kind === 'class_booking') {
    const b = source.booking
    return (
      <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold text-un1t-text inline-flex items-center gap-2">
          <Calendar size={14} /> Class booking
        </h3>
        <div className="text-sm text-un1t-text">{b?.class_name || '(unknown class)'}</div>
        <div className="grid grid-cols-2 gap-2 text-[12px] text-un1t-subtle">
          {b?.starts_at && <div>Class: <span className="text-un1t-text">{when(b.starts_at)}</span></div>}
          {b?.status && <div>Booking: <span className="text-un1t-text">{b.status.replaceAll('_', ' ')}</span></div>}
        </div>
        <RefundUndoNote>If the place should be released, cancel the booking in the booking system.</RefundUndoNote>
      </section>
    )
  }
  if (source.kind === 'donation') {
    const d = source.donation
    return (
      <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold text-un1t-text inline-flex items-center gap-2">
          <Receipt size={14} /> Donation
        </h3>
        <div className="text-sm text-un1t-text">{d?.race?.name || '(unknown event)'}</div>
        <div className="grid grid-cols-2 gap-2 text-[12px] text-un1t-subtle">
          {d?.status && <div>Status: <span className="text-un1t-text">{d.status.replaceAll('_', ' ')}</span></div>}
          {d?.paid_at && <div>Paid: <span className="text-un1t-text">{when(d.paid_at)}</span></div>}
          {d?.refunded_at && <div>Refunded: <span className="text-un1t-text">{when(d.refunded_at)}</span></div>}
        </div>
        <p className="text-[11px] text-un1t-subtle pt-2 border-t border-un1t-border">
          A full refund marks the donation refunded, so it leaves the event&apos;s total.
        </p>
      </section>
    )
  }
  if (source.kind === 'staff_payment_link') {
    const l = source.link
    return (
      <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold text-un1t-text inline-flex items-center gap-2">
          <Tag size={14} /> Payment link
        </h3>
        <div className="text-sm text-un1t-text">{l?.product_title || '(unknown product)'}</div>
        <div className="grid grid-cols-2 gap-2 text-[12px] text-un1t-subtle">
          {l?.created_at && <div>Sent: <span className="text-un1t-text">{when(l.created_at)}</span></div>}
          {l?.paid_at && <div>Paid: <span className="text-un1t-text">{when(l.paid_at)}</span></div>}
        </div>
        <RefundUndoNote>If what was bought should stop, cancel it in un1t.online.</RefundUndoNote>
      </section>
    )
  }
  if (source.kind === 'class_fee') {
    const f = source.fee
    return (
      <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold text-un1t-text inline-flex items-center gap-2">
          <Clock size={14} /> Class fee
        </h3>
        <div className="text-sm text-un1t-text">{f?.class_title || '(unknown class)'}</div>
        <div className="grid grid-cols-2 gap-2 text-[12px] text-un1t-subtle">
          {f?.kind && <div>For: <span className="text-un1t-text">{f.kind.replaceAll('_', ' ')}</span></div>}
          {f?.starts_at && <div>Class: <span className="text-un1t-text">{when(f.starts_at)}</span></div>}
          {f?.charged_at && <div>Charged: <span className="text-un1t-text">{when(f.charged_at)}</span></div>}
        </div>
        <p className="text-[11px] text-un1t-subtle pt-2 border-t border-un1t-border">
          A fee taken in error can also be waived from Class fees.
        </p>
      </section>
    )
  }
  if (source.kind === 'offer_purchase') {
    const p = source.purchase
    return (
      <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold text-un1t-text inline-flex items-center gap-2">
          <Tag size={14} /> Offer details
        </h3>
        <div className="text-sm text-un1t-text">{p?.offer?.name || '(unknown offer)'}</div>
        <div className="grid grid-cols-2 gap-2 text-[12px] text-un1t-subtle">
          {p?.offer?.category && <div>Type: <span className="text-un1t-text">{p.offer.category}</span></div>}
          {p?.paid_at && <div>Paid: <span className="text-un1t-text">{when(p.paid_at)}</span></div>}
          <div>Set up: <span className="text-un1t-text">{p?.fulfilled_at ? when(p.fulfilled_at) : 'not yet'}</span></div>
        </div>
        <RefundUndoNote>If the pack or membership should stop, cancel it in the booking system.</RefundUndoNote>
      </section>
    )
  }
  if (source.kind === 'race_registration') {
    const r = source.race_event
    const w = source.wave
    const t = source.team
    const reg = source.registration
    return (
      <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-3">
        <h3 className="text-sm font-semibold text-un1t-text inline-flex items-center gap-2">
          <Receipt size={14} /> Race details
        </h3>
        <div className="text-sm text-un1t-text">{r?.name || '(unknown race)'}</div>
        <div className="grid grid-cols-2 gap-2 text-[12px]">
          {r?.race_date && (
            <div className="inline-flex items-center gap-1.5 text-un1t-subtle">
              <Calendar size={12} /> {fmtDate(r.race_date)}
            </div>
          )}
          {w && (
            <div className="inline-flex items-center gap-1.5 text-un1t-subtle">
              <Clock size={12} /> {w.label ? `${w.label} · ` : ''}{(w.start_time || '').slice(0, 5)}
            </div>
          )}
          {t && (
            <div className="inline-flex items-center gap-1.5 text-un1t-subtle">
              <Users size={12} /> Team {t.name} ({t.size}-person)
            </div>
          )}
          {reg && (
            <div className="inline-flex items-center gap-1.5 text-un1t-subtle">
              <Tag size={12} /> {reg.team_composition?.replaceAll('_', ' ')}
            </div>
          )}
        </div>
        {t?.team_members?.length > 0 && (
          <div className="pt-2 border-t border-un1t-border">
            <div className="text-[11px] uppercase tracking-wider text-un1t-subtle mb-1">Roster</div>
            <ul className="text-[12px] text-un1t-text space-y-0.5">
              {t.team_members.map((m) => (
                <li key={m.id} className="inline-flex items-center gap-1.5 mr-3">
                  {m.name}
                  {m.role === 'captain' && <span className="text-amber-700 text-[10px]">★</span>}
                  {m.is_member && <BadgeCheck size={11} className="text-emerald-700" />}
                </li>
              ))}
            </ul>
          </div>
        )}
        {r?.slug && (
          <div className="pt-2">
            <Link href={`/events`} className="text-xs text-un1t-subtle hover:text-un1t-text inline-flex items-center gap-1">
              View race &rarr;
            </Link>
          </div>
        )}
      </section>
    )
  }
  if (source.kind === 'car_deposit') {
    const c = source.car
    return (
      <section className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-2">
        <h3 className="text-sm font-semibold text-un1t-text inline-flex items-center gap-2">
          <Car size={14} /> Car details
        </h3>
        <div className="text-sm text-un1t-text">
          {[c?.make, c?.model].filter(Boolean).join(' ') || '(unknown vehicle)'}
        </div>
        {c?.irish_reg && (
          <div className="text-[12px] text-un1t-subtle font-mono">{c.irish_reg}</div>
        )}
        <div className="grid grid-cols-2 gap-2 text-[12px] text-un1t-subtle pt-2 border-t border-un1t-border">
          {c?.deposit_status && (
            <div>Deposit status: <span className="text-un1t-text">{c.deposit_status}</span></div>
          )}
          {c?.deposit_amount != null && (
            <div>Deposit amount: <span className="text-un1t-text">€{Number(c.deposit_amount).toFixed(2)}</span></div>
          )}
          {c?.deposit_link_sent_at && (
            <div>Link sent: <span className="text-un1t-text">{when(c.deposit_link_sent_at)}</span></div>
          )}
          {c?.deposit_paid_at && (
            <div>Paid: <span className="text-un1t-text">{when(c.deposit_paid_at)}</span></div>
          )}
        </div>
        {c?.id && (
          <div className="pt-2">
            <Link href={`/cars/${c.id}`} className="text-xs text-un1t-subtle hover:text-un1t-text inline-flex items-center gap-1">
              View car &rarr;
            </Link>
          </div>
        )}
      </section>
    )
  }
  return null
}

function StatusPill({ status }) {
  const map = {
    completed: 'bg-emerald-500/15 text-emerald-700',
    pending: 'bg-amber-500/15 text-amber-700',
    failed: 'bg-red-500/15 text-red-700',
    abandoned: 'bg-gray-500/15 text-gray-600',
    recovered: 'bg-blue-500/15 text-blue-700',
    refunded: 'bg-purple-500/15 text-purple-700',
    cancelled: 'bg-slate-500/15 text-slate-600',
  }
  return (
    <span className={`text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-full ${map[status] || 'bg-un1t-border/30 text-un1t-subtle'}`}>
      {status}
    </span>
  )
}

function formatMoney(cents, currency) {
  if (!Number.isFinite(cents)) return ''
  const major = (cents / 100).toFixed(2)
  if (currency === 'EUR') return `€${major}`
  if (currency === 'GBP') return `£${major}`
  return `${major} ${currency || ''}`.trim()
}

export function fmtDateTime(iso, zone, viewerZone = null) {
  if (!iso) return ''
  try {
    return formatRecordTime(new Date(iso), zone, {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }, 'en-IE', viewerZone)
  } catch { return String(iso) }
}

function fmtDate(iso) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleDateString('en-IE', {
      day: 'numeric', month: 'short', year: 'numeric',
    })
  } catch { return String(iso) }
}
