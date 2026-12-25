'use client'

// OfferStockPanel — the stock limit per live offer, on /offer-sales
// (OFFERSTOCK.1). Owners, managers and masters only: the server page decides
// whether to render it and the route checks again. An empty box means no limit.
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { NOT_KNOWN, changeProblem } from '@/components/money/answers'

function usageLine(o) {
  if (o.sold == null) return 'Sales could not be counted just now.'
  const parts = [`${o.sold} sold`]
  if (o.held > 0) parts.push(`${o.held} in checkout`)
  if (o.limit != null) parts.push(`${Math.max(0, o.limit - o.sold - o.held)} left`)
  return parts.join(' · ')
}

function OfferStockRow({ offer }) {
  const router = useRouter()
  const [value, setValue] = useState(offer.limit == null ? '' : String(offer.limit))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)
  const inputId = `offer-stock-${offer.id}`
  const current = offer.limit == null ? '' : String(offer.limit)

  const save = async () => {
    const text = value.trim()
    const limit = text === '' ? null : Number(text)
    if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
      setError('Enter a whole number of 1 or more, or leave it empty for no limit.')
      return
    }
    setBusy(true); setError(null); setSaved(false)
    try {
      const r = await fetch(`/api/offer-stock/${offer.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stock_limit: limit }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.success) throw new Error(j.error || NOT_KNOWN)
      setSaved(true)
      router.refresh()
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-wrap items-end justify-between gap-3 py-4">
      <div className="min-w-0 text-sm">
        <p className="text-base font-semibold text-un1t-text">{offer.name}</p>
        <p className="tabular-nums text-un1t-subtle">{usageLine(offer)}</p>
        {error && <p className="mt-1 text-un1t-danger" role="alert">{error}</p>}
        {saved && !error && <p className="mt-1 text-tone-mint-ink" role="status">Saved.</p>}
      </div>
      <div className="flex items-end gap-2">
        <div>
          <label htmlFor={inputId} className="mb-1 block text-sm text-un1t-subtle">Limit</label>
          <input
            id={inputId}
            type="number"
            inputMode="numeric"
            min="1"
            step="1"
            placeholder="No limit"
            value={value}
            onChange={(e) => { setValue(e.target.value); setSaved(false) }}
            className={`w-28 tabular-nums ${INPUT}`}
          />
        </div>
        <Button variant="secondary" className="max-md:min-h-[44px]" onClick={save} disabled={busy || value.trim() === current}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </li>
  )
}

export default function OfferStockPanel({ offers }) {
  if (!offers?.length) return null
  return (
    <section className="mt-8" aria-labelledby="offer-stock">
      <h2 id="offer-stock" className="text-lg font-bold text-un1t-text">Stock limits</h2>
      <p className="mb-2 max-w-prose text-sm text-un1t-subtle">
        How many of each offer can be sold. Every paid sale counts, including ones made in the app or at the desk. The page shows the number once 5 or fewer are left.
      </p>
      <ul className="divide-y divide-un1t-border border-y border-un1t-border">
        {offers.map((o) => <OfferStockRow key={o.id} offer={o} />)}
      </ul>
    </section>
  )
}
