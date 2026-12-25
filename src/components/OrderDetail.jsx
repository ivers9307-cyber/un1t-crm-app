'use client'

// OrderDetail — single-order drill-in (Phase 3 follow-up).
// Sections: header (status + amount + buyer), source summary
// (race or car), retry chain, event timeline.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button, ConfirmDialog, Loading, PageHeader, Tag } from '@/components/ui'
import BackLink from '@/components/BackLink'
import FormSection from '@/components/FormSection'
import { TEXT_LINK } from '@/components/field-classes'
import { Notice } from '@/components/contact/profile-ui'
import OrderStatusTag from '@/components/money/OrderStatusTag'
import ReadProblem from '@/components/money/ReadProblem'
import { NOT_KNOWN, changeProblem, readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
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
      .catch(e => setError(readProblem(e, 'the order')))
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
        setCancelError(j.error || NOT_KNOWN)
        setCancelBusy(false)
        return
      }
      setCancelConfirming(false)
      setCancelBusy(false)
      load()
    } catch (e) {
      setCancelError(changeProblem(e))
      setCancelBusy(false)
    }
  }

  if (error) {
    return (
      <>
        <BackLink href="/orders">Orders</BackLink>
        <ReadProblem title="The order could not be loaded" onRetry={() => { setError(null); load() }}>{error}</ReadProblem>
      </>
    )
  }
  if (!data) return <Loading label="Loading order…" />

  const { order, retry_chain: chain, events, source } = data
  // TZ.16 (D3 = A) — every stamp on the order in its studio's zone (the route's
  // `timezone`), abbreviation only when the browser is elsewhere.
  const when = (iso) => fmtDateTime(iso, data.timezone, viewerZone)

  const who = order.contact_name || order.contact_email

  return (
    <>
      <BackLink href="/orders">Orders</BackLink>
      <PageHeader
        title={<span className="tabular-nums">{formatMoney(order.amount_cents, order.currency)}</span>}
        context={`${ORDER_SOURCE_LABELS[order.source_type] || order.source_type}, ${who}`}
        action={order.status === 'pending' && (
          <Button
            variant="secondary"
            className="max-md:min-h-[44px]"
            onClick={() => setCancelConfirming(true)}
            title="Clear this pending order, such as a second payment attempt"
          >
            Cancel pending order
          </Button>
        )}
      >
        <OrderStatusTag status={order.status} />
      </PageHeader>
      <ConfirmDialog
        open={order.status === 'pending' && cancelConfirming}
        title="Clear this pending order?"
        confirmLabel="Clear order"
        cancelLabel="Keep"
        danger
        busy={cancelBusy}
        error={cancelError}
        onConfirm={handleCancel}
        onClose={() => { setCancelConfirming(false); setCancelError(null) }}
      >
        {who}, {formatMoney(order.amount_cents, order.currency)}. It moves to the Cancelled tab.
      </ConfirmDialog>

      <div className="space-y-5">
        <FormSection title="Payment">
          <Facts items={[
            ['Name', order.contact_name],
            ['Email', order.contact_email],
            ['Phone', order.contact_phone],
            ['Created', when(order.created_at)],
            ['Completed', order.completed_at && when(order.completed_at)],
            ['Refunded', order.refunded_at && when(order.refunded_at)],
            ['Cancelled', order.status === 'cancelled' && order.metadata?.cancelled_at && when(order.metadata.cancelled_at)],
            ['Refund reason', order.metadata?.refund_reason],
            ['Paid through', order.payment_provider],
            ['Payment reference', order.payment_provider_ref],
          ]} />
        </FormSection>

        <SourceSummary source={source} when={when} />

        {/* REFUNDCANCEL.1 — what each refund did to the booking. */}
        <RefundBookingHistory refunds={data.refunds} when={when} />

        {/* Retry chain — each pending line can be cancelled inline so an
            operator can clear out a buyer's duplicate attempts from here. */}
        {chain.length > 1 && (
          <FormSection title="Payment attempts" hint="Every try at this same payment.">
            <ul className="divide-y divide-un1t-border">
              {chain.map((c) => (
                <ChainRow key={c.id} c={c} isCurrent={c.id === order.id} onCancelled={load} when={when} />
              ))}
            </ul>
          </FormSection>
        )}

        <FormSection title="What happened">
          {events.length === 0 ? (
            <p className="text-sm text-un1t-subtle">No events recorded yet.</p>
          ) : (
            <ol className="divide-y divide-un1t-border">
              {events.map((e) => (
                <li key={e.id} className="py-2.5 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-medium text-un1t-text">{sentence(e.event_type)}</span>
                    <span className="tabular-nums text-un1t-subtle">{when(e.occurred_at)}</span>
                  </div>
                  {Object.keys(e.event_metadata || {}).length > 0 && (
                    <div className="truncate text-un1t-subtle">{JSON.stringify(e.event_metadata)}</div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </FormSection>
      </div>
    </>
  )
}

const sentence = (code) => {
  const words = String(code || '').replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// Label and value pairs, two across from `sm` up. A pair with nothing in it is
// left out.
function Facts({ items }) {
  const shown = items.filter(([, value]) => value != null && value !== '' && value !== false)
  if (!shown.length) return null
  return (
    <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
      {shown.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3 sm:block">
          <dt className="shrink-0 text-un1t-subtle">{label}</dt>
          <dd className="min-w-0 break-words text-right text-un1t-text sm:text-left">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

// One retry-chain row. The info area links to that order; a pending row
// also gets an inline Cancel (ORDERS-CANCEL.1) so the operator can clear
// duplicate attempts without opening each one. onCancelled refetches.
function ChainRow({ c, isCurrent, onCancelled, when }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [ask, askDialog] = useAsk()

  async function cancel() {
    if (busy) return
    if (!(await ask({
      title: 'Cancel this pending order?',
      body: `${formatMoney(c.amount_cents, c.currency)}, ${when(c.created_at)}. It moves to the Cancelled tab.`,
      confirmLabel: 'Clear order',
      cancelLabel: 'Keep',
      danger: true,
    }))) return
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
        setErr(j.error || NOT_KNOWN)
        setBusy(false)
        return
      }
      onCancelled?.()
    } catch (e) {
      setErr(changeProblem(e))
      setBusy(false)
    }
  }

  return (
    <li className="py-2">
      <div className="flex items-center justify-between gap-3">
        <Link href={`/orders/${c.id}`} className="flex min-h-[44px] min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm hover:underline">
          <span className="font-semibold tabular-nums text-un1t-text">{formatMoney(c.amount_cents, c.currency)}</span>
          <OrderStatusTag status={c.status} />
          <span className="text-un1t-subtle">{when(c.created_at)}</span>
          {isCurrent && <span className="text-un1t-subtle">This order</span>}
        </Link>
        {c.status === 'pending' && (
          <Button variant="ghost" size="sm" className="max-md:min-h-[44px]" onClick={cancel} loading={busy} title="Cancel this pending order">Cancel</Button>
        )}
      </div>
      {err && <Notice role="alert" className="mt-1">{err}</Notice>}
      {askDialog}
    </li>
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
    <FormSection title="Refunds">
      <ul className="divide-y divide-un1t-border">
        {done.map((r) => {
          const outcome = refundOutcomeText(r)
          const warn = refundOutcomeNeedsAction(r.booking_outcome)
          return (
            <li key={r.id} className="space-y-1 py-2.5 text-sm first:pt-0 last:pb-0">
              <div className="text-un1t-text">
                {formatMoney(r.amount_cents, r.currency)} <span className="text-un1t-subtle">refunded {when(r.created_at)}{r.actor_type === 'host' ? ` by host ${r.actor_label || ''}`.trimEnd() : ''}</span>
              </div>
              {outcome && (warn ? <Notice tone="apricot">{outcome}</Notice> : <div className="text-tone-mint-ink">{outcome}</div>)}
              {r.booking_outcome === 'failed' && r.booking_error && <div className="text-un1t-subtle">Reason: {r.booking_error}</div>}
            </li>
          )
        })}
      </ul>
    </FormSection>
  )
}

// A refund of a trial or an offer moves money only (Richard's decision,
// 19 Nov 2026): what was bought stays, and staff undo it by hand.
const UNDO = 'A refund does not undo this purchase.'

function Source({ title, name, facts, note, link, children }) {
  return (
    <FormSection title={title}>
      <p className="font-medium text-un1t-text">{name}</p>
      <Facts items={facts} />
      {children}
      {note && <p className="max-w-prose text-sm text-un1t-subtle">{note}</p>}
      {link && <Link href={link.href} className={`${TEXT_LINK} inline-flex min-h-[44px] items-center text-sm md:min-h-0`}>{link.label}</Link>}
    </FormSection>
  )
}

const words = (code) => code?.replaceAll('_', ' ')

function SourceSummary({ source, when }) {
  if (!source?.kind) return null
  const at = (iso) => iso && when(iso)
  if (source.kind === 'trial_purchase') {
    const t = source.trial
    return (
      <Source
        title="Trial details"
        name={t?.product_name || '(unknown trial)'}
        facts={[
          ['Status', words(t?.status)],
          ['Length', t?.duration_days != null && `${t.duration_days} days`],
          ['Paid', at(t?.paid_at)],
          ['Granted', at(t?.granted_at)],
          ['First class', t?.class_name && `${t.class_name}${t.class_starts_at ? `, ${when(t.class_starts_at)}` : ''}`],
        ]}
        note={`${UNDO} If the trial should end, remove its credits or membership in the booking system.`}
      />
    )
  }
  if (source.kind === 'class_booking') {
    const b = source.booking
    return (
      <Source
        title="Class booking"
        name={b?.class_name || '(unknown class)'}
        facts={[['Class', at(b?.starts_at)], ['Booking', words(b?.status)]]}
        note={`${UNDO} If the place should be released, cancel the booking in the booking system.`}
      />
    )
  }
  if (source.kind === 'donation') {
    const d = source.donation
    return (
      <Source
        title="Donation"
        name={d?.race?.name || '(unknown event)'}
        facts={[['Status', words(d?.status)], ['Paid', at(d?.paid_at)], ['Refunded', at(d?.refunded_at)]]}
        note="A full refund marks the donation refunded, so it leaves the event's total."
      />
    )
  }
  if (source.kind === 'staff_payment_link') {
    const l = source.link
    return (
      <Source
        title="Payment link"
        name={l?.product_title || '(unknown product)'}
        facts={[['Sent', at(l?.created_at)], ['Paid', at(l?.paid_at)]]}
        note={`${UNDO} If what was bought should stop, cancel it in un1t.online.`}
      />
    )
  }
  if (source.kind === 'class_fee') {
    const f = source.fee
    return (
      <Source
        title="Class fee"
        name={f?.class_title || '(unknown class)'}
        facts={[['For', words(f?.kind)], ['Class', at(f?.starts_at)], ['Charged', at(f?.charged_at)]]}
        note="A fee taken in error can also be waived from Class fees."
      />
    )
  }
  if (source.kind === 'offer_purchase') {
    const p = source.purchase
    return (
      <Source
        title="Offer details"
        name={p?.offer?.name || '(unknown offer)'}
        facts={[['Type', p?.offer?.category], ['Paid', at(p?.paid_at)], ['Set up', p?.fulfilled_at ? when(p.fulfilled_at) : 'not yet']]}
        note={`${UNDO} If the pack or membership should stop, cancel it in the booking system.`}
      />
    )
  }
  if (source.kind === 'race_registration') {
    const r = source.race_event
    const w = source.wave
    const t = source.team
    const reg = source.registration
    return (
      <Source
        title="Race details"
        name={r?.name || '(unknown race)'}
        facts={[
          ['Date', r?.race_date && fmtDate(r.race_date)],
          ['Start', w && `${w.label ? `${w.label} · ` : ''}${(w.start_time || '').slice(0, 5)}`],
          ['Team', t && `${t.name} (${t.size}-person)`],
          ['Entry', words(reg?.team_composition)],
        ]}
        link={r?.slug && { href: '/events', label: 'View race' }}
      >
        {t?.team_members?.length > 0 && (
          <div className="text-sm">
            <p className="text-un1t-subtle">Who is on the team</p>
            <ul className="mt-1 space-y-1 text-un1t-text">
              {t.team_members.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2">
                  {m.name}
                  {m.role === 'captain' && <Tag tone="neutral">Captain</Tag>}
                  {m.is_member && <Tag tone="mint">Member</Tag>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Source>
    )
  }
  if (source.kind === 'car_deposit') {
    const c = source.car
    return (
      <Source
        title="Car details"
        name={[c?.make, c?.model].filter(Boolean).join(' ') || '(unknown vehicle)'}
        facts={[
          ['Registration', c?.irish_reg],
          ['Deposit status', c?.deposit_status],
          ['Deposit amount', c?.deposit_amount != null && `€${Number(c.deposit_amount).toFixed(2)}`],
          ['Link sent', at(c?.deposit_link_sent_at)],
          ['Paid', at(c?.deposit_paid_at)],
        ]}
        link={c?.id && { href: `/cars/${c.id}`, label: 'View car' }}
      />
    )
  }
  return null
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
