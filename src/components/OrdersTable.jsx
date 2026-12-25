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
import Link from 'next/link'
import { RefreshCw, Search } from 'lucide-react'
import { Button, ConfirmDialog, EmptyState, Field, Loading, Modal } from '@/components/ui'
import { isRowActivation } from '@/components/ui/styles.js'
import { INPUT, chipClasses } from '@/components/field-classes'
import { Notice } from '@/components/contact/profile-ui'
import OrderStatusTag from '@/components/money/OrderStatusTag'
import ReadProblem from '@/components/money/ReadProblem'
import { NOT_KNOWN, changeProblem, readProblem } from '@/components/money/answers'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { refundBookingPrompt, refundOutcomeText, refundOutcomeNeedsAction, refundAmountNote, CHOICE_REQUIRED_TEXT, CANCEL_LABEL, KEEP_LABEL } from '@/lib/refund-booking-copy'

const STATUS_TABS = [
  { id: 'completed', label: 'Completed' },
  { id: 'pending', label: 'Pending' },
  { id: 'failed', label: 'Failed' },
  { id: 'abandoned', label: 'Abandoned' },
  { id: 'recovered', label: 'Recovered' },
  { id: 'refunded', label: 'Refunded' },
  { id: 'cancelled', label: 'Cancelled' },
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
      setLoadError(readProblem(e, 'the orders'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, sourceType, from, to, q, page])

  // A failed read says nothing about this tab: no count and no row is shown,
  // rather than 0 or the last tab's rows.
  const counts = (!loadError && data?.counts) || {}
  const rows = (!loadError && data?.data) || []
  const total = data?.total || 0
  const totalPages = Math.max(1, Math.ceil(total / (data?.limit || 50)))

  const filtered = !!(sourceType || from || to || q)

  return (
    <section aria-labelledby="orders-list" className="space-y-4">
      <h2 id="orders-list" className="sr-only">Orders</h2>
      {refundBanner && (
        <Notice tone={refundBanner.warn ? 'apricot' : 'mint'} role="status" className="flex items-center gap-3">
          <span className="min-w-0 flex-1">{refundBanner.text}</span>
          <Button variant="ghost" size="sm" className="max-md:min-h-[44px]" onClick={() => setRefundBanner(null)}>Dismiss</Button>
        </Notice>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Which orders to show" className="flex flex-wrap gap-2">
          {STATUS_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={status === t.id}
              onClick={() => { setStatus(t.id); setPage(1) }}
              className={chipClasses(status === t.id)}
            >
              {t.label}
              {counts[t.id] != null && <span className="tabular-nums">{counts[t.id]}</span>}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" onClick={load} loading={loading && !!data} icon={RefreshCw} className="ml-auto max-md:min-h-[44px]">Refresh</Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
        <div className="relative col-span-2 sm:w-64">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-un1t-subtle" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search by email or name"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1) }}
            placeholder="Email or name"
            className={`w-full !pl-9 ${INPUT}`}
          />
        </div>
        <select
          aria-label="Kind of order"
          value={sourceType}
          onChange={(e) => { setSourceType(e.target.value); setPage(1) }}
          className={`col-span-2 ${INPUT}`}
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
        <DateFilter label="From" value={from} onChange={(v) => { setFrom(v); setPage(1) }} />
        <DateFilter label="To" value={to} onChange={(v) => { setTo(v); setPage(1) }} />
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            className="max-md:min-h-[44px]"
            onClick={() => { setSourceType(''); setFrom(''); setTo(''); setQ(''); setPage(1) }}
          >
            Clear
          </Button>
        )}
      </div>

      {loadError && <ReadProblem title="The orders could not be loaded" onRetry={load} busy={loading}>{loadError}</ReadProblem>}

      {loading && !data && !loadError && <Loading label="Loading orders…" />}

      {data && !loadError && rows.length === 0 && (
        <EmptyState title="No orders here" description="No orders match the current filters." />
      )}

      {rows.length > 0 && (
        <>
          <div className="hidden overflow-x-auto border-y border-un1t-border md:block">
            <table className="w-full border-collapse text-sm tabular-nums green:text-[15px]">
              <thead>
                <tr className="border-b border-un1t-border text-left text-un1t-subtle">
                  <th scope="col" className="py-2 pr-3 font-medium">Contact</th>
                  <th scope="col" className="px-3 py-2 font-medium">For</th>
                  <th scope="col" className="px-3 py-2 font-medium">Date</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Amount</th>
                  <th scope="col" className="py-2 pl-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-un1t-border">
                {rows.map((row) => (
                  <OrderRow key={row.id} row={row} onChanged={(info) => { setRefundBanner(info?.text ? info : null); load() }} />
                ))}
              </tbody>
            </table>
          </div>

          {/* A phone gets the same rows without the refund and cancel buttons,
              as before. Each one opens the order. */}
          <ul className="divide-y divide-un1t-border border-y border-un1t-border md:hidden">
            {rows.map((row) => <OrderCard key={row.id} row={row} />)}
          </ul>
        </>
      )}

      {totalPages > 1 && !loadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm tabular-nums text-un1t-subtle">
          <div>{total} order{total === 1 ? '' : 's'}</div>
          <div className="flex items-center gap-3">
            <Button variant="secondary" size="sm" className="max-md:min-h-[44px]" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>Previous</Button>
            <span>Page {page} of {totalPages}</span>
            <Button variant="secondary" size="sm" className="max-md:min-h-[44px]" disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>Next</Button>
          </div>
        </div>
      )}
    </section>
  )
}

function DateFilter({ label, value, onChange }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm text-un1t-subtle sm:flex-row sm:items-center sm:gap-2">
      {label}
      <input type="date" value={value} onChange={(e) => onChange(e.target.value)} className={INPUT} />
    </label>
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
    if (e.target.closest('button, input, [role="dialog"]')) return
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
        setCancelError(j.error || NOT_KNOWN)
        setCancelBusy(false)
        return
      }
      setCancelConfirming(false)
      setCancelBusy(false)
      onChanged?.()
    } catch (e) {
      setCancelError(changeProblem(e))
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
        setRefundError(j.error || NOT_KNOWN)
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
      setRefundError(changeProblem(e))
      setBusy(false)
    }
  }

  // What the form says about the booking at the amount typed in right now.
  const typedCents = Math.round((Number(refundEuros) || 0) * 100)
  const bookingPrompt = refundBookingPrompt({ bookingState: effectiveBookingState, isPartial: typedCents > 0 && typedCents < remainingCents })

  const who = row.contact_name || row.contact_email
  const refundedCents = Number(row.refunded_amount_cents) || 0

  return (
    <tr
      className="cursor-pointer align-top hover:bg-un1t-control focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent"
      onClick={navigateToDetail}
      tabIndex={0}
      onKeyDown={(e) => { if (isRowActivation(e)) { e.preventDefault(); navigateToDetail(e) } }}
    >
      <td className="py-3 pr-3">
        <div className="font-semibold text-un1t-text">{who}</div>
        {row.contact_name && <div className="break-all text-sm text-un1t-subtle">{row.contact_email}</div>}
      </td>
      <td className="px-3 py-3">
        <div className="text-un1t-text">{sourceLabel}</div>
        {sourceDetail && <div className="text-sm text-un1t-subtle">{sourceDetail}</div>}
        {row.retry_of_order_id && <div className="text-sm text-un1t-subtle">Retry of an earlier failure</div>}
      </td>
      <td className="whitespace-nowrap px-3 py-3 text-un1t-subtle">{dateLabel}</td>
      <td className="px-3 py-3"><OrderStatusTag status={row.status} /></td>
      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold text-un1t-text">
        {amount}
        {row.status === 'completed' && refundedCents > 0 && (
          <div className="text-sm font-normal text-un1t-subtle">{formatMoney(refundedCents, row.currency)} refunded</div>
        )}
      </td>
      <td className="py-2 pl-3">
        <div className="text-right">
          {canRefund && (
            <Button
              variant="ghost"
              size="sm"
              className="whitespace-nowrap"
              onClick={() => setConfirming(true)}
              title={isUn1t ? 'File a refund card: the refund itself is done in un1t.online' : undefined}
            >
              {isUn1t ? 'Refund in un1t.online' : 'Refund'}
            </Button>
          )}
          {canCancel && (
            <Button variant="ghost" size="sm" className="whitespace-nowrap" onClick={() => setCancelConfirming(true)} title="Clear this pending order, such as a second attempt">
              Cancel
            </Button>
          )}
          {refundNotice && (
            <div role="status" className={`ml-auto mt-1 max-w-[280px] text-left text-sm ${refundWarn ? 'text-tone-apricot-ink' : 'text-tone-mint-ink'}`}>{refundNotice}</div>
          )}
        </div>

        <Modal
          open={canRefund && confirming}
          onClose={() => { setConfirming(false); setRefundError(null) }}
          title={isUn1t ? 'File a refund card' : 'Refund this order'}
          dismissable={!busy}
          dismissOnBackdrop={false}
          footer={(
            <>
              <Button variant="secondary" disabled={busy} onClick={() => { setConfirming(false); setRefundError(null) }}>Cancel</Button>
              <Button variant={isUn1t ? 'primary' : 'danger'} onClick={handleRefund} loading={busy}>
                {busy ? (isUn1t ? 'Filing…' : 'Refunding…') : (isUn1t ? 'File card' : `Refund ${formatMoney(typedCents, row.currency)}`)}
              </Button>
            </>
          )}
        >
          <div className="space-y-4">
            <p className="text-sm text-un1t-subtle">
              <span className="font-semibold text-un1t-text">{who}</span>, {sourceLabel.toLowerCase()}{sourceDetail ? `, ${sourceDetail}` : ''}. {formatMoney(remainingCents, row.currency)} can be refunded.
              {isUn1t && ' The refund itself is done in un1t.online.'}
            </p>
            <Field id={`refund-amount-${row.id}`} label="Refund amount" hint="Lower it for a partial refund.">
              {(p) => (
                <input {...p} type="number" min="0.01" step="0.01" max={remainingCents / 100} value={refundEuros} onChange={(e) => setRefundEuros(e.target.value)} className={`w-40 tabular-nums ${INPUT}`} />
              )}
            </Field>
            <Field id={`refund-reason-${row.id}`} label="Refund reason">
              {(p) => (
                <input {...p} type="text" maxLength={500} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} className={`w-full ${INPUT}`} />
              )}
            </Field>
            {!isUn1t && bookingPrompt.kind === 'note' && <Notice tone="apricot">{bookingPrompt.text}</Notice>}
            {!isUn1t && bookingPrompt.kind === 'choice' && (
              <div role="radiogroup" aria-label="What happens to the booking" className="text-sm text-un1t-text">
                {[[true, CANCEL_LABEL], [false, KEEP_LABEL]].map(([value, label]) => (
                  <label key={label} className="flex min-h-[44px] items-center gap-2 md:min-h-[34px]">
                    <input type="radio" name={`refund-booking-${row.id}`} checked={cancelChoice === value} onChange={() => { setCancelChoice(value); setRefundError(null) }} />
                    {label}
                  </label>
                ))}
              </div>
            )}
            {refundError && <Notice role="alert">{refundError}</Notice>}
          </div>
        </Modal>
        <ConfirmDialog
          open={canCancel && cancelConfirming}
          title="Clear this pending order?"
          confirmLabel="Clear order"
          cancelLabel="Keep"
          danger
          busy={cancelBusy}
          error={cancelError}
          onConfirm={handleCancel}
          onClose={() => { setCancelConfirming(false); setCancelError(null) }}
        >
          {who}, {amount}. It moves to the Cancelled tab.
        </ConfirmDialog>
      </td>
    </tr>
  )
}

function OrderCard({ row }) {
  const viewerZone = useViewerZone()
  const dateLabel = orderCardDate(row.created_at, row.timezone, viewerZone)
  const amount = formatMoney(row.amount_cents, row.currency)
  const sourceLabel = SOURCE_LABELS[row.source_type] || row.source_type
  const sourceDetail = orderSourceDetail(row)

  return (
    <li>
      <Link href={`/orders/${row.id}`} className="block py-3 text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-base font-semibold">{row.contact_name || row.contact_email || 'Unknown'}</span>
          <span className="shrink-0 text-base font-semibold tabular-nums">{amount}</span>
        </span>
        {row.contact_name && row.contact_email && <span className="block truncate text-sm text-un1t-subtle">{row.contact_email}</span>}
        <span className="mt-1 flex items-center justify-between gap-3">
          <span className="min-w-0 text-sm text-un1t-subtle">
            {sourceLabel}{sourceDetail ? `, ${sourceDetail}` : ''}{row.retry_of_order_id ? ', retry' : ''} · {dateLabel}
          </span>
          <OrderStatusTag status={row.status} />
        </span>
      </Link>
    </li>
  )
}

export function formatMoney(cents, currency) {
  if (!Number.isFinite(cents)) return ''
  const major = (cents / 100).toFixed(2)
  if (currency === 'EUR') return `€${major}`
  if (currency === 'GBP') return `£${major}`
  return `${major} ${currency || ''}`.trim()
}
