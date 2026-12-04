'use client'

// OrdersTable — operator-facing list of every order. Mig 085.
//
// Tabs across the top: Completed / Pending / Failed / Abandoned /
// Recovered / Refunded — counts per tab pulled in the same payload.
// Filters: source type, date range, free-text email/name search.
// Per-row: contact, source link (race name or car reg), amount,
// status, date, retry-chain pill if applicable.

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, AlertCircle, Search, RefreshCw, X, Undo2, Check as CheckIcon } from 'lucide-react'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { refundBookingPrompt, refundOutcomeText, refundOutcomeNeedsAction, refundAmountNote, CHOICE_REQUIRED_TEXT, CANCEL_LABEL, KEEP_LABEL } from '@/lib/refund-booking-copy'

const STATUS_TABS = [
  { id: 'completed', label: 'Completed', accent: 'emerald' },
  { id: 'pending', label: 'Pending', accent: 'amber' },
  { id: 'failed', label: 'Failed', accent: 'red' },
  { id: 'abandoned', label: 'Abandoned', accent: 'gray' },
  { id: 'recovered', label: 'Recovered', accent: 'blue' },
  { id: 'refunded', label: 'Refunded', accent: 'purple' },
  { id: 'cancelled', label: 'Cancelled', accent: 'slate' },
]

export const SOURCE_LABELS = {
  race_registration: 'Race signup',
  car_deposit: 'Car deposit',
  trial_purchase: 'Paid trial',
  offer_purchase: 'Offer',
  class_booking: 'Class booking',
  donation: 'Donation',
  staff_payment_link: 'Payment link',
  class_fee: 'Class fee',
}

// What the second line of the Source cell says, from the order's metadata.
export function orderSourceDetail(row) {
  const meta = row.metadata || {}
  if (row.source_type === 'race_registration') return '' // race name lookup would require extra join
  if (row.source_type === 'trial_purchase') return meta.product_name || ''
  if (row.source_type === 'offer_purchase') return meta.offer_name || ''
  if (row.source_type === 'class_booking') return meta.class_name || ''
  if (row.source_type === 'donation') return ''
  if (row.source_type === 'staff_payment_link') return meta.product_title || ''
  if (row.source_type === 'class_fee') return meta.class_title || ''
  return [meta.car_make, meta.car_model, meta.irish_reg].filter(Boolean).join(' ')
}

// ORDERSTRIALS.1 — Revolut and Stripe refunds go back through the provider;
// a un1t.online sale is refunded by hand in un1t.online, and the CRM files a
// refund card for it instead of moving money.
export const REFUNDABLE_PROVIDERS = Object.freeze(['revolut', 'stripe_connect', 'un1t_online'])

export default function OrdersTable() {
  const [status, setStatus] = useState('completed')
  const [sourceType, setSourceType] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [q, setQ] = useState('')
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  // REFUNDCANCEL.1 — what the last refund did to its booking. Held here as
  // well as on the row, because a fully refunded row leaves the Completed tab.
  const [refundBanner, setRefundBanner] = useState(null)

  async function load() {
    setLoading(true)
    setLoadError(null)
    const params = new URLSearchParams({ status, page: String(page), limit: '50' })
    if (sourceType) params.set('source_type', sourceType)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    if (q) params.set('q', q)
    try {
      const r = await fetch(`/api/orders?${params.toString()}`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setLoadError(j.error || `Fetch failed (${r.status})`)
      } else {
        setData(j)
      }
    } catch (e) {
      setLoadError(e.message || 'Network error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, sourceType, from, to, q, page])

  const counts = data?.counts || {}
  const rows = data?.data || []
  const total = data?.total || 0
  const totalPages = Math.max(1, Math.ceil(total / (data?.limit || 50)))

  return (
    <div className="space-y-4">
      {loadError && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-700 text-sm rounded-md p-3 inline-flex items-start gap-2">
          <AlertCircle size={14} className="mt-0.5 shrink-0" /> {loadError}
        </div>
      )}

      {refundBanner && (
        <div className={`text-sm rounded-md p-3 flex items-start justify-between gap-3 border ${refundBanner.warn ? 'bg-amber-500/10 border-amber-500/30 text-amber-700' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700'}`} role="status">
          <span>{refundBanner.text}</span>
          <button type="button" onClick={() => setRefundBanner(null)} aria-label="Dismiss" className="shrink-0 hover:opacity-70"><X size={14} /></button>
        </div>
      )}

      {/* Status tabs with counts */}
      <div className="flex flex-wrap gap-2 border-b border-un1t-border pb-2">
        {STATUS_TABS.map((t) => {
          const active = status === t.id
          const count = counts[t.id] ?? 0
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => { setStatus(t.id); setPage(1) }}
              className={`text-sm px-3 py-1.5 rounded-md border transition-colors ${
                active
                  ? 'bg-un1t-text text-un1t-bg border-un1t-text'
                  : 'border-transparent text-un1t-subtle hover:text-un1t-text hover:bg-un1t-border/30'
              }`}
            >
              {t.label}
              <span className={`ml-2 text-xs ${active ? 'text-un1t-bg/60' : 'text-un1t-muted'}`}>
                {count}
              </span>
            </button>
          )
        })}
        <button
          type="button"
          onClick={load}
          className="ml-auto text-xs text-un1t-subtle hover:text-un1t-text inline-flex items-center gap-1"
          title="Refresh"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {/* Filter row */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-un1t-subtle" />
          <input
            type="text"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1) }}
            placeholder="Email or name…"
            className="pl-7 pr-3 py-1.5 text-sm bg-un1t-bg border border-un1t-border rounded-md text-un1t-text w-56"
          />
        </div>
        <select
          value={sourceType}
          onChange={(e) => { setSourceType(e.target.value); setPage(1) }}
          className="text-sm bg-un1t-bg border border-un1t-border rounded-md px-2 py-1.5 text-un1t-text"
        >
          <option value="">All sources</option>
          <option value="race_registration">Race signups</option>
          <option value="car_deposit">Car deposits</option>
          <option value="trial_purchase">Paid trials</option>
          <option value="offer_purchase">Offers</option>
          <option value="class_booking">Class bookings</option>
          <option value="donation">Donations</option>
          <option value="staff_payment_link">Payment links</option>
          <option value="class_fee">Class fees</option>
        </select>
        <input
          type="date"
          value={from}
          onChange={(e) => { setFrom(e.target.value); setPage(1) }}
          className="text-sm bg-un1t-bg border border-un1t-border rounded-md px-2 py-1.5 text-un1t-text"
          title="From"
        />
        <input
          type="date"
          value={to}
          onChange={(e) => { setTo(e.target.value); setPage(1) }}
          className="text-sm bg-un1t-bg border border-un1t-border rounded-md px-2 py-1.5 text-un1t-text"
          title="To"
        />
        {(sourceType || from || to || q) && (
          <button
            type="button"
            onClick={() => { setSourceType(''); setFrom(''); setTo(''); setQ(''); setPage(1) }}
            className="text-xs text-un1t-subtle hover:text-un1t-text inline-flex items-center gap-1"
          >
            <X size={12} /> Clear
          </button>
        )}
      </div>

      {/* Rows */}
      {loading && !data && (
        <div className="text-sm text-un1t-subtle inline-flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Loading orders…
        </div>
      )}

      {data && rows.length === 0 && (
        <div className="text-sm text-un1t-subtle italic px-2 py-8 text-center">
          No orders match the current filters.
        </div>
      )}

      {rows.length > 0 && (
        <>
          {/* Desktop table — hidden below md so phones don't have to
              horizontal-scroll a 6-column grid with inline refund UI. */}
          <div className="hidden md:block overflow-x-auto border border-un1t-border rounded-lg">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-un1t-subtle bg-un1t-border/20">
                  <th className="text-left px-3 py-2">Date</th>
                  <th className="text-left px-3 py-2">Contact</th>
                  <th className="text-left px-3 py-2">Source</th>
                  <th className="text-right px-3 py-2">Amount</th>
                  <th className="text-left px-3 py-2">Status</th>
                  <th className="text-right px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <OrderRow key={row.id} row={row} onChanged={(info) => { setRefundBanner(info?.text ? info : null); load() }} />
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile card list — same data without the inline refund
              widget. Tapping a card navigates to /orders/[id] which
              has the full refund flow. md:hidden so it's invisible
              from tablet upwards. */}
          <div className="md:hidden space-y-2">
            {rows.map((row) => (
              <OrderCard key={row.id} row={row} />
            ))}
          </div>
        </>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-un1t-subtle">
          <div>{total} order{total === 1 ? '' : 's'}</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="px-2 py-1 border border-un1t-border rounded-md disabled:opacity-30"
            >Prev</button>
            <span>{page} / {totalPages}</span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              className="px-2 py-1 border border-un1t-border rounded-md disabled:opacity-30"
            >Next</button>
          </div>
        </div>
      )}
    </div>
  )
}

// TZ.16 (D3 = A) — an order's created_at in ITS studio's zone (the list
// route's per-row `timezone`; a master's unscoped list spans studios), with
// the abbreviation only when the browser is elsewhere.
export function orderRowDate(createdAt, zone, viewerZone = null) {
  const dt = createdAt ? new Date(createdAt) : null
  return dt ? formatRecordTime(dt, zone, {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }, 'en-IE', viewerZone) : ''
}
export function orderCardDate(createdAt, zone, viewerZone = null) {
  const dt = createdAt ? new Date(createdAt) : null
  return dt ? formatRecordTime(dt, zone, {
    day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit',
  }, 'en-IE', viewerZone) : ''
}

export function OrderRow({ row, onChanged }) {
  const router = useRouter()
  const viewerZone = useViewerZone()
  const dateLabel = orderRowDate(row.created_at, row.timezone, viewerZone)
  const amount = formatMoney(row.amount_cents, row.currency)
  const sourceLabel = SOURCE_LABELS[row.source_type] || row.source_type
  const sourceDetail = orderSourceDetail(row)

  // Refunds go back through Revolut or the host's Stripe account; the server
  // also allows only owners and masters (REFUNDLEDGER.1). A un1t.online sale
  // files a refund card instead (ORDERSTRIALS.1).
  const canRefund = row.status === 'completed' && REFUNDABLE_PROVIDERS.includes(row.payment_provider)
  const isUn1t = row.payment_provider === 'un1t_online'
  const [refundNotice, setRefundNotice] = useState(null)
  // REFUNDCANCEL.1 — a refund of an upcoming event entry also cancels the
  // booking: always at the full amount, by staff's choice on a partial one.
  // null = not chosen yet (neither radio starts selected).
  const [cancelChoice, setCancelChoice] = useState(null)
  const [refundWarn, setRefundWarn] = useState(false)
  // The list did not know this order's booking (a failed or stale read) but
  // the server asked for the choice: offer it.
  const [serverWantsChoice, setServerWantsChoice] = useState(false)
  // The id of this refund REQUEST: a retry of the same amount carries the same
  // one, so a refund that already went through is never paid again (the claim
  // answers "already done", mig 888). A different amount is a different request.
  const requestRef = useRef({ cents: null, id: null })
  const effectiveBookingState = serverWantsChoice ? 'upcoming' : row.booking_state
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refundError, setRefundError] = useState(null)
  // What is left to refund, after any earlier partial refunds.
  const remainingCents = Math.max(0, (Number(row.amount_cents) || 0) - (Number(row.refunded_amount_cents) || 0))
  // Partial-refund amount in major units (€). Defaults to what is left;
  // operator can lower it before confirming.
  const [refundEuros, setRefundEuros] = useState(() => (remainingCents / 100).toFixed(2))
  const [refundReason, setRefundReason] = useState('')

  // Cancel is the housekeeping counterpart — only meaningful on a
  // PENDING order (ORDERS-CANCEL.1). Clears the pending clutter.
  const canCancel = row.status === 'pending'
  const [cancelConfirming, setCancelConfirming] = useState(false)
  const [cancelBusy, setCancelBusy] = useState(false)
  const [cancelError, setCancelError] = useState(null)

  function navigateToDetail(e) {
    // Don't navigate when the operator's interacting with the
    // refund / cancel control or any input/button inside the row.
    if (confirming || cancelConfirming) return
    if (e.target.closest('button, input')) return
    router.push(`/orders/${row.id}`)
  }

  async function handleCancel() {
    setCancelBusy(true)
    setCancelError(null)
    try {
      const r = await fetch(`/api/orders/${row.id}/cancel`, {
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
      onChanged?.()
    } catch (e) {
      setCancelError(e.message || 'Network error')
      setCancelBusy(false)
    }
  }

  async function handleRefund() {
    // Validate partial-refund amount client-side. Server re-checks
    // and rejects with refund_exceeds_order if needed.
    const major = Number(refundEuros)
    if (!Number.isFinite(major) || major <= 0) {
      setRefundError('Enter a positive amount.')
      return
    }
    const cents = Math.round(major * 100)
    if (cents > remainingCents) {
      setRefundError(`Cannot refund more than what is left (${formatMoney(remainingCents, row.currency)}).`)
      return
    }
    if (!refundReason.trim()) {
      setRefundError('Give a reason for the refund.')
      return
    }
    const isFull = cents === remainingCents
    const needsChoice = refundBookingPrompt({ bookingState: effectiveBookingState, isPartial: !isFull }).kind === 'choice'
    if (needsChoice && cancelChoice === null) {
      setRefundError(CHOICE_REQUIRED_TEXT)
      return
    }
    if (requestRef.current.cents !== cents || !requestRef.current.id) requestRef.current = { cents, id: crypto.randomUUID() }
    const request_id = requestRef.current.id
    setBusy(true)
    setRefundError(null)
    try {
      const r = await fetch(`/api/orders/${row.id}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Omit amount_cents on full refund — server treats missing
        // as "full" which is the safest semantic.
        // The cancel/keep choice rides only on a partial refund that asked for
        // it; the server always cancels on a full refund of an upcoming entry.
        body: JSON.stringify(isFull
          ? { reason: refundReason.trim(), request_id }
          : { amount_cents: cents, reason: refundReason.trim(), ...(needsChoice ? { cancel_booking: cancelChoice } : {}), request_id }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        if (j.code === 'booking_choice_required') setServerWantsChoice(true)
        setRefundError(j.error || `Refund failed (${r.status})`)
        setBusy(false)
        return
      }
      setConfirming(false)
      setBusy(false)
      if (j.data?.refund_card_id) {
        setRefundNotice('Refund card filed. Refund it in un1t.online, then approve the card.')
        return
      }
      // What happened to the booking. Shown on the row, and handed up so the
      // table can keep saying it once a fully refunded row leaves this tab.
      requestRef.current = { cents: null, id: null } // done: the next refund is a new request
      const base = refundOutcomeText(j.data)
      const amountNote = refundAmountNote(cents, j.data, (c) => formatMoney(c, row.currency))
      const outcomeText = base || amountNote ? `${base || 'Refunded.'}${amountNote}` : null
      const warn = refundOutcomeNeedsAction(j.data?.booking_outcome)
      setRefundWarn(warn)
      setRefundNotice(outcomeText)
      setCancelChoice(null)
      onChanged?.(outcomeText ? { text: outcomeText, warn } : undefined)
    } catch (e) {
      setRefundError(e.message || 'Network error')
      setBusy(false)
    }
  }

  // What the form says about the booking at the amount typed in right now.
  const typedCents = Math.round((Number(refundEuros) || 0) * 100)
  const bookingPrompt = refundBookingPrompt({ bookingState: effectiveBookingState, isPartial: typedCents > 0 && typedCents < remainingCents })

  return (
    <tr
      className="border-t border-un1t-border hover:bg-un1t-border/10 cursor-pointer"
      onClick={navigateToDetail}
    >
      <td className="px-3 py-2 text-un1t-subtle whitespace-nowrap">{dateLabel}</td>
      <td className="px-3 py-2">
        <div className="text-un1t-text">{row.contact_name || row.contact_email}</div>
        {row.contact_name && (
          <div className="text-[11px] text-un1t-subtle">{row.contact_email}</div>
        )}
      </td>
      <td className="px-3 py-2">
        <div className="text-un1t-text">{sourceLabel}</div>
        {sourceDetail && <div className="text-[11px] text-un1t-subtle">{sourceDetail}</div>}
        {row.retry_of_order_id && (
          <div className="text-[11px] text-blue-700 mt-0.5">
            ↻ Retry of an earlier failure
          </div>
        )}
      </td>
      <td className="px-3 py-2 text-right font-mono tabular-nums">{amount}</td>
      <td className="px-3 py-2">
        <StatusPill status={row.status} />
      </td>
      <td className="px-3 py-2 text-right whitespace-nowrap">
        {canRefund && !confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="text-[11px] text-un1t-subtle hover:text-purple-700 inline-flex items-center gap-1"
            title={isUn1t ? 'File a refund card: the refund itself is done in un1t.online' : 'Refund this order'}
          >
            <Undo2 size={11} /> {isUn1t ? 'Refund in un1t.online' : 'Refund'}
          </button>
        )}
        {canRefund && confirming && (
          <div className="inline-flex items-center gap-1.5">
            <span className="text-[11px] text-un1t-subtle">Refund €</span>
            <input
              type="number"
              min="0.01"
              step="0.01"
              max={remainingCents / 100}
              value={refundEuros}
              onChange={(e) => setRefundEuros(e.target.value)}
              aria-label="Refund amount"
              className="text-[11px] bg-un1t-bg border border-un1t-border rounded px-1.5 py-0.5 text-un1t-text w-20 tabular-nums"
              title={`Up to ${formatMoney(remainingCents, row.currency)}. Lower for a partial refund.`}
            />
            <input
              type="text"
              maxLength={500}
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Reason"
              aria-label="Refund reason"
              className="text-[11px] bg-un1t-bg border border-un1t-border rounded px-1.5 py-0.5 text-un1t-text w-32"
            />
            <button
              type="button"
              onClick={handleRefund}
              disabled={busy}
              className="text-[11px] bg-purple-600 hover:bg-purple-700 text-white px-2 py-0.5 rounded inline-flex items-center gap-1 disabled:opacity-40"
            >
              {busy ? <Loader2 size={10} className="animate-spin" /> : <CheckIcon size={10} />}
              {busy ? (isUn1t ? 'Filing…' : 'Refunding…') : (isUn1t ? 'File card' : 'Confirm')}
            </button>
            <button
              type="button"
              onClick={() => { setConfirming(false); setRefundError(null) }}
              disabled={busy}
              className="text-[11px] text-un1t-subtle hover:text-un1t-text"
            >
              Cancel
            </button>
          </div>
        )}
        {canRefund && confirming && !isUn1t && bookingPrompt.kind === 'note' && (
          <div className="text-[11px] text-un1t-subtle mt-1 max-w-[260px] ml-auto whitespace-normal">{bookingPrompt.text}</div>
        )}
        {canRefund && confirming && !isUn1t && bookingPrompt.kind === 'choice' && (
          <div role="radiogroup" aria-label="What happens to the booking" className="flex items-center justify-end gap-3 mt-1 text-[11px] text-un1t-text">
            <label className="inline-flex items-center gap-1">
              <input type="radio" name={`refund-booking-${row.id}`} checked={cancelChoice === true} onChange={() => { setCancelChoice(true); setRefundError(null) }} />
              {CANCEL_LABEL}
            </label>
            <label className="inline-flex items-center gap-1">
              <input type="radio" name={`refund-booking-${row.id}`} checked={cancelChoice === false} onChange={() => { setCancelChoice(false); setRefundError(null) }} />
              {KEEP_LABEL}
            </label>
          </div>
        )}
        {refundNotice && (
          <div className={`text-[11px] mt-1 max-w-[260px] ml-auto whitespace-normal ${refundWarn ? 'text-amber-700' : 'text-emerald-700'}`}>{refundNotice}</div>
        )}
        {refundError && (
          <div className="text-[11px] text-red-700 mt-1 max-w-[260px] ml-auto whitespace-normal" title={refundError}>
            {refundError}
          </div>
        )}
        {canCancel && !cancelConfirming && (
          <button
            type="button"
            onClick={() => setCancelConfirming(true)}
            className="text-[11px] text-un1t-subtle hover:text-red-700 inline-flex items-center gap-1"
            title="Clear this pending order (e.g. a duplicate attempt)"
          >
            <X size={11} /> Cancel
          </button>
        )}
        {canCancel && cancelConfirming && (
          <div className="inline-flex items-center gap-1.5">
            <span className="text-[11px] text-un1t-subtle">Clear this pending order?</span>
            <button
              type="button"
              onClick={handleCancel}
              disabled={cancelBusy}
              className="text-[11px] bg-red-600 hover:bg-red-700 text-white px-2 py-0.5 rounded inline-flex items-center gap-1 disabled:opacity-40"
            >
              {cancelBusy ? <Loader2 size={10} className="animate-spin" /> : <CheckIcon size={10} />}
              {cancelBusy ? 'Cancelling…' : 'Confirm'}
            </button>
            <button
              type="button"
              onClick={() => { setCancelConfirming(false); setCancelError(null) }}
              disabled={cancelBusy}
              className="text-[11px] text-un1t-subtle hover:text-un1t-text"
            >
              Keep
            </button>
          </div>
        )}
        {cancelError && (
          <div className="text-[11px] text-red-700 mt-1 max-w-[200px] truncate" title={cancelError}>
            {cancelError}
          </div>
        )}
      </td>
    </tr>
  )
}

// Mobile-only — same data as OrderRow minus the inline refund UI
// (refund still works from /orders/[id], just one extra tap). Tap
// the card to navigate to the detail page. Kept as a sibling of
// OrderRow rather than a CSS-only restyle because the row's
// "tr / td" structure can't reflow into a stacked card without
// breaking the table semantics.
function OrderCard({ row }) {
  const router = useRouter()
  const viewerZone = useViewerZone()
  const dateLabel = orderCardDate(row.created_at, row.timezone, viewerZone)
  const amount = formatMoney(row.amount_cents, row.currency)
  const sourceLabel = SOURCE_LABELS[row.source_type] || row.source_type
  const sourceDetail = orderSourceDetail(row)

  return (
    <button
      type="button"
      onClick={() => router.push(`/orders/${row.id}`)}
      className="w-full text-left bg-un1t-surface border border-un1t-border rounded-lg p-3 active:bg-un1t-border/30 transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium text-un1t-text truncate">
            {row.contact_name || row.contact_email || 'Unknown'}
          </div>
          {row.contact_name && row.contact_email && (
            <div className="text-[11px] text-un1t-subtle truncate">{row.contact_email}</div>
          )}
        </div>
        <div className="text-right shrink-0">
          <div className="font-mono tabular-nums text-un1t-text">{amount}</div>
          <div className="text-[10px] text-un1t-subtle">{dateLabel}</div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 mt-2">
        <div className="text-[11px] text-un1t-subtle truncate">
          {sourceLabel}
          {sourceDetail && <span className="text-un1t-muted"> · {sourceDetail}</span>}
          {row.retry_of_order_id && (
            <span className="text-blue-700"> · ↻ Retry</span>
          )}
        </div>
        <StatusPill status={row.status} />
      </div>
    </button>
  )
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

export function formatMoney(cents, currency) {
  if (!Number.isFinite(cents)) return ''
  const major = (cents / 100).toFixed(2)
  if (currency === 'EUR') return `€${major}`
  if (currency === 'GBP') return `£${major}`
  return `${major} ${currency || ''}`.trim()
}
