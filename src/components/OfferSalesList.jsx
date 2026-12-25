'use client'

// OfferSalesList — client half of /offer-sales (OFFERS.6). Renders the
// pending fulfilment queue + a short fulfilled tail; the Mark-fulfilled
// button POSTs the fulfil route and refreshes the server data.
import { useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Button, EmptyState, Tag } from '@/components/ui'
import { Notice } from '@/components/contact/profile-ui'
import { NOT_KNOWN, changeProblem } from '@/components/money/answers'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'

function euro(cents) {
  return '€' + ((cents || 0) / 100).toLocaleString('en-IE', { maximumFractionDigits: 0 })
}

// TZ.16 (D3 = A) — when the sale was paid, in the studio's zone (`timezone`,
// the active studio whose sales these are), abbreviation only when the browser
// is elsewhere.
export function paidAtLabel(iso, zone, viewerZone = null) {
  if (!iso) return ''
  return formatRecordTime(new Date(iso), zone, {
    weekday: 'short', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short',
  }, 'en-IE', viewerZone)
}

// `pendingFailed`: the waiting sales could not all be read, so none shown is not
// the same as none waiting.
export default function OfferSalesList({ pending, fulfilled, timezone = null, pendingFailed = false }) {
  const viewerZone = useViewerZone()
  const router = useRouter()
  const searchParams = useSearchParams()
  const focus = searchParams.get('focus')
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  const markFulfilled = async (id) => {
    setBusy(id); setError(null); setNotice(null)
    try {
      const r = await fetch(`/api/offer-purchases/${id}/fulfil`, { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.success) throw new Error(j.error || NOT_KNOWN)
      // The fulfil route emails the buyer; say so, and say when it didn't.
      setNotice(j.data?.emailed
        ? 'Marked fulfilled. Confirmation emailed to the buyer.'
        : 'Marked fulfilled. The confirmation email did not send. Use Send confirmation below.')
      router.refresh()
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(null)
    }
  }

  // For purchases fulfilled before the confirmation email existed, and for
  // the "I never got it" case.
  const sendConfirmation = async (id) => {
    setBusy(id); setError(null); setNotice(null)
    try {
      const r = await fetch(`/api/offer-purchases/${id}/send-confirmation`, { method: 'POST' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.success) throw new Error(j.error || NOT_KNOWN)
      setNotice(`Confirmation sent to ${j.data?.to || 'the buyer'}.`)
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-8">
      {(error || notice) && (
        <div className="space-y-2">
          {error && <Notice role="alert">{error}</Notice>}
          {notice && <Notice role="status" tone="mint">{notice}</Notice>}
        </div>
      )}

      <section aria-labelledby="offers-waiting">
        <h2 id="offers-waiting" className="mb-2 text-lg font-bold text-un1t-text">
          Awaiting setup{pendingFailed ? '' : ` (${pending.length})`}
        </h2>
        {pending.length === 0 ? (
          <EmptyState
            padding="md"
            title={pendingFailed ? 'Not known' : 'Nothing waiting'}
            description={pendingFailed ? 'The sales waiting to be set up could not be read.' : 'New sales land here the moment they pay.'}
          />
        ) : (
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {pending.map((r) => (
              <li
                key={r.id}
                aria-current={focus === r.id ? 'true' : undefined}
                className={`flex flex-wrap items-center justify-between gap-3 py-4 ${focus === r.id ? 'bg-un1t-selected px-3' : ''}`}
              >
                <div className="min-w-0 max-w-full space-y-0.5 break-words text-sm text-un1t-subtle">
                  <p className="text-base font-semibold text-un1t-text">{r.buyer_name || r.buyer_email}</p>
                  <p>
                    {r.offer?.name} ({r.offer?.bonus_headline}) · <span className="font-semibold text-un1t-text">{euro(r.amount_cents)}</span> · paid {paidAtLabel(r.paid_at, timezone, viewerZone)}
                  </p>
                  <p>{r.buyer_email}{r.buyer_phone ? ` · ${r.buyer_phone}` : ''}</p>
                  {r.payment_provider === 'un1t_online' && (
                    <>
                      <p className="flex flex-wrap items-center gap-1.5 pt-1">
                        <Tag tone="plum">un1t.online</Tag>
                        {r.origin === 'off_page' && <Tag tone="apricot">Bought in app/desk</Tag>}
                      </p>
                      <p className="text-un1t-text">Paid in un1t.online. Add the bonus there.</p>
                      {r.last_error && <p>{r.last_error}</p>}
                    </>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-1">
                  <Button variant="ghost" onClick={() => sendConfirmation(r.id)} disabled={busy === r.id}>Send confirmation</Button>
                  <Button variant="secondary" onClick={() => markFulfilled(r.id)} disabled={busy === r.id}>
                    {busy === r.id ? 'Saving…' : 'Mark fulfilled'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {fulfilled.length > 0 && (
        <section aria-labelledby="offers-done">
          <h2 id="offers-done" className="mb-2 text-lg font-bold text-un1t-text">Recently fulfilled</h2>
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {fulfilled.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm text-un1t-subtle">
                <Tag tone="mint">Done</Tag>
                <span className="min-w-0 break-words"><span className="font-medium text-un1t-text">{r.buyer_name || r.buyer_email}</span> · {r.offer?.name} · {euro(r.amount_cents)}</span>
                {/* Available here too: anything fulfilled before the buyer
                    email existed never got one, and re-sends are a routine
                    "it went to spam" fix. */}
                <Button variant="ghost" size="sm" className="ml-auto max-md:min-h-[44px]" onClick={() => sendConfirmation(r.id)} disabled={busy === r.id}>
                  {busy === r.id ? 'Sending…' : 'Send confirmation'}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
