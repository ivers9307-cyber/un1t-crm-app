'use client'

// Per-car deposit affordance. Shown in pending / completed status
// (next to the BuyerCard, before the XeroCard). One button to issue
// (or re-issue) the deposit link, which the operator copies and shares
// with the buyer — nothing is sent from the CRM since SMS was retired
// (TWILIO-RETIRE.1). Status badges update as the buyer accepts terms
// and pays.
//
// Dynamic-imported from CarDetail so its bundle only loads on
// pending/completed cars.

import { useState } from 'react'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { Button, Tag } from '@/components/ui'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { changeProblem } from '@/components/money/answers'
import { Card, HINT, ON_CARD, cents } from './parts'

const CANCELLABLE_STATUSES = new Set(['sent', 'terms_accepted', 'failed'])

const STATUS = {
  sent: ['plum', 'Link issued'],
  terms_accepted: ['apricot', 'Terms accepted'],
  paid: ['mint', 'Deposit paid'],
  failed: ['rose', 'Payment failed'],
  cancelled: ['neutral', 'Cancelled'],
  refunded: ['neutral', 'Refunded'],
}
const WHEN = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }

// Client-side mirror of getDepositBaseUrl(). Configured at deploy time —
// used to build absolute preview links so the operator opens the page
// on the same hostname the buyer would (pay.ccfautos.com), not the CRM
// host. Falls back to a relative path which still works on either domain.
const DEPOSIT_BASE_URL = process.env.NEXT_PUBLIC_DEPOSIT_BASE_URL || ''

export default function DepositCard({ car, setCar, setError, disabled, zone, defaultAmount = 500 }) {
  const [busy, setBusy] = useState(false)
  const [override, setOverride] = useState(
    car.deposit_amount != null ? Number(car.deposit_amount) : defaultAmount
  )
  const [lastResult, setLastResult] = useState(null)
  const [ask, askDialog] = useAsk()
  const viewerZone = useViewerZone()
  const at = (iso) => formatRecordTime(iso, zone, WHEN, 'en-IE', viewerZone)
  const [copied, setCopied] = useState(false)

  const status = car.deposit_status
  const tag = STATUS[status]
  const isPaid = status === 'paid'
  const hasLink = !!car.deposit_token
  const canCancel = CANCELLABLE_STATUSES.has(status)

  async function issueLink() {
    setBusy(true); setError(null); setLastResult(null); setCopied(false)
    try {
      const res = await fetch(`/api/cars/${car.id}/issue-deposit-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: override }),
      })
      const j = await res.json()
      if (!j.success) {
        setError(j.error || 'Failed to issue deposit link')
        return
      }
      setLastResult(j)
      // Reflect the new state locally so the card updates without a page reload.
      setCar(c => ({
        ...c,
        // Token rotates on each issue (mig 047). Pick it from the
        // returned link rather than reusing the cached value.
        deposit_token: extractTokenFromLink(j.link) || c.deposit_token,
        deposit_token_expires_at: j.expires_at || c.deposit_token_expires_at,
        deposit_amount: j.amount,
        deposit_status: c.deposit_status === 'paid' ? 'paid' : 'sent',
        deposit_link_sent_at: new Date().toISOString(),
        deposit_link_sent_via: (j.sent_via || []).join(','),
      }))
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  async function cancelDeposit() {
    if (!(await ask({
      title: 'Cancel this deposit request?', body: 'The buyer’s link stops working.',
      confirmLabel: 'Yes, cancel it', cancelLabel: 'Keep it', danger: true,
    }))) return
    setBusy(true); setError(null); setLastResult(null)
    try {
      const res = await fetch(`/api/cars/${car.id}/cancel-deposit`, { method: 'POST' })
      const j = await res.json()
      if (!j.success) {
        setError(j.error || 'Failed to cancel deposit')
        return
      }
      // Reflect the cancelled state locally — no page reload needed.
      // Server returns the updated car so we stamp it directly.
      setCar(c => ({ ...c, ...j.data.car }))
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  async function copyLink() {
    if (!lastResult?.link) return
    try {
      await navigator.clipboard.writeText(lastResult.link)
      setCopied(true)
    } catch {
      setError('Could not copy — select the link and copy it by hand.')
    }
  }

  return (
    <Card
      title="Buyer deposit"
      hint={isPaid ? null : 'Make a link and share it with the buyer. They accept the terms and pay with Revolut, and it shows here.'}
      action={tag && <Tag tone={tag[0]}>{tag[1]}</Tag>}
    >
      {isPaid ? (
        <div className="space-y-1">
          <p className="text-sm text-un1t-text green:text-[15px]">
            {`${cents(car.deposit_paid_amount ?? car.deposit_amount ?? 0)} received`}
            {car.deposit_paid_at && `, ${at(car.deposit_paid_at)}`}
          </p>
          {car.deposit_terms_accepted_at && (
            <p className={HINT}>
              {`Terms accepted ${at(car.deposit_terms_accepted_at)}`}
              {car.deposit_terms_accepted_ip && ` from ${car.deposit_terms_accepted_ip}`}
              {car.deposit_terms_accepted_version && `, version ${car.deposit_terms_accepted_version}`}
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-sm text-un1t-subtle">
              Amount (€)
              <input
                type="number"
                min={1}
                step="0.01"
                value={override}
                onChange={(e) => setOverride(parseFloat(e.target.value) || 0)}
                disabled={busy || disabled}
                className={`${INPUT} mt-1 block w-32`}
              />
            </label>
            <Button variant={hasLink ? 'secondary' : 'primary'} className={hasLink ? 'green:!bg-un1t-bg' : ''} loading={busy} disabled={disabled || !override} onClick={issueLink}>
              {hasLink ? 'New deposit link' : 'Create deposit link'}
            </Button>
          </div>

          {lastResult?.link && (
            <div className="flex items-center gap-2">
              <input type="text" readOnly value={lastResult.link} onFocus={(e) => e.target.select()} aria-label="Deposit link" className={`${INPUT} flex-1`} />
              <Button variant="secondary" className="green:!bg-un1t-bg" onClick={copyLink}>{copied ? 'Copied' : 'Copy'}</Button>
            </div>
          )}

          {car.deposit_link_sent_at && (
            <p className={HINT}>
              {`Link made ${at(car.deposit_link_sent_at)}`}
              {car.deposit_link_sent_via && `, sent by ${car.deposit_link_sent_via.split(',').join(' and ')}`}
              {car.deposit_token_expires_at && <ExpiryHint expiresAt={car.deposit_token_expires_at} />}
            </p>
          )}

          {(hasLink || canCancel) && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              {hasLink && (
                <a href={`${DEPOSIT_BASE_URL}/deposit/${car.deposit_token}`} target="_blank" rel="noreferrer" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center text-sm md:min-h-0`}>
                  See the page the buyer sees
                </a>
              )}
              {canCancel && (
                <Button variant="ghost" size="sm" className={`${ON_CARD} !text-un1t-danger`} disabled={busy || disabled} onClick={cancelDeposit}>Cancel deposit request</Button>
              )}
            </div>
          )}
        </>
      )}

      {lastResult?.errors?.length > 0 && <NoteStrip tone="apricot">{`Only partly delivered: ${lastResult.errors.join('; ')}`}</NoteStrip>}
      {askDialog}
    </Card>
  )
}

// Whether the buyer can still use the link, which lasts 24 hours. The clock
// moves between the server and the browser, hence suppressHydrationWarning.
function ExpiryHint({ expiresAt }) {
  const mins = Math.floor((new Date(expiresAt).getTime() - Date.now()) / 60000)
  const left = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`
  return <span suppressHydrationWarning>{mins < 0 ? ', and it has run out' : `, runs out in ${left}`}</span>
}

function extractTokenFromLink(link) {
  if (!link) return null
  // Match either the new /deposit/<token> or the legacy /cars/deposit/<token>
  // form so this keeps working even if a server is mid-rollout.
  const m = link.match(/\/(?:cars\/)?deposit\/([^/?#]+)/)
  return m ? m[1] : null
}
