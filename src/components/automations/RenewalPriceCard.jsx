'use client'

// RENEWPRICE.1 — "Change price after first payment": which un1t.online
// memberships, and what each one's new members pay from their next renewal.
// Saved through PUT /api/automations/renewal_price; the changes themselves are
// made by the daily job (src/lib/renewal-price-sweep.js).

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import { CARD, CardHead } from './card-parts'
import { GROUP, GROUP_TITLE, ResultLine, TICK } from './device-parts'
import { RENEWAL_PRICE_KEY, MAX_RENEWAL_RULES, eurosToCents } from '@/lib/renewal-price-rules'

const ERROR_COPY = {
  no_rules: 'Add a membership first.',
  buyers_not_told: 'Tick that buyers are told this price before they pay.',
  bad_price: 'Enter a price between €0.50 and €10,000.',
  bad_membership: 'Choose a membership on every row.',
  duplicate_membership: 'Each membership can only be listed once.',
  unknown_membership: 'One of these memberships is not sold at this studio any more. Remove it and save again.',
  too_many_rules: `You can list up to ${MAX_RENEWAL_RULES} memberships.`,
  not_available: 'This only works at a studio on un1t.online.',
  Unauthorized: 'Only managers and owners can change this.',
}

const centsToText = (c) => (c % 100 ? (c / 100).toFixed(2) : String(c / 100))
let nextKey = 0
const newRow = (r = {}) => ({ key: ++nextKey, product_id: r.product_id ?? '', price: r.price_cents ? centsToText(r.price_cents) : '' })

export default function RenewalPriceCard({
  locationId, canEdit = false, writesOn = true, initialEnabled = false, initialBuyersTold = false,
  initialRules = [], memberships = [], recent = [], recentUnread = false,
}) {
  const router = useRouter()
  const [enabled, setEnabled] = useState(Boolean(initialEnabled))
  const [told, setTold] = useState(Boolean(initialBuyersTold))
  const [rows, setRows] = useState(() => (initialRules.length ? initialRules : [{}]).map(newRow))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)

  const edited = () => { setSaved(false); setError(null) }
  const change = (key, patch) => { setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r))); edited() }

  function readRows() {
    const filled = rows.filter((r) => r.product_id || r.price.trim())
    if (filled.some((r) => !r.product_id)) return { error: 'bad_membership' }
    const rules = filled.map((r) => ({ product_id: r.product_id, price_cents: eurosToCents(r.price) }))
    if (rules.some((r) => r.price_cents === null)) return { error: 'bad_price' }
    if (new Set(rules.map((r) => r.product_id)).size !== rules.length) return { error: 'duplicate_membership' }
    return { rules }
  }

  async function save(nextEnabled) {
    const { rules, error: problem } = readRows()
    const stop = problem || (nextEnabled && !rules.length && 'no_rules') || (nextEnabled && !told && 'buyers_not_told')
    setSaved(false)
    if (stop) { setError(ERROR_COPY[stop]); return }
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/automations/${RENEWAL_PRICE_KEY}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, enabled: nextEnabled, config: { buyers_told: told, rules } }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || j.success === false) throw new Error(ERROR_COPY[j.error] || 'That could not be saved. Try again.')
      setEnabled(nextEnabled); setSaved(true)
      router.refresh()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const locked = busy || !canEdit
  return (
    <section aria-label="Change price after first payment" className={`${CARD} space-y-4`}>
      <CardHead
        title="Change price after first payment"
        description="When someone buys a membership, set what they pay from their next renewal."
        on={enabled}
        onToggle={() => save(!enabled)}
        disabled={locked}
        reason={canEdit ? null : ERROR_COPY.Unauthorized}
      />
      {!writesOn && (
        <ResultLine tone="warn">Changes to un1t.online are switched off for this studio, so no price will be changed.</ResultLine>
      )}

      <fieldset disabled={locked} className="min-w-0 space-y-3">
        <legend className="sr-only">Memberships and their renewal price</legend>
        {rows.map((row, i) => {
          const picked = memberships.find((m) => m.id === row.product_id)
          return (
            <div key={row.key} className="flex flex-wrap items-end gap-3">
              <label className="block w-full min-w-0 text-sm font-medium text-un1t-text md:w-auto md:max-w-md md:flex-1">
                Membership
                <select value={row.product_id} onChange={(e) => change(row.key, { product_id: e.target.value })} className={`${INPUT} mt-1 w-full`}>
                  <option value="">Choose a membership</option>
                  {row.product_id && !picked && <option value={row.product_id}>No longer sold</option>}
                  {memberships.map((m) => <option key={m.id} value={m.id}>{m.now ? `${m.title} (${m.now})` : m.title}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium text-un1t-text">
                Then renews at
                <span className="mt-1 flex items-center gap-2 font-normal">
                  <span aria-hidden="true">€</span>
                  <input type="text" inputMode="decimal" value={row.price} onChange={(e) => change(row.key, { price: e.target.value })}
                    aria-label={`Renewal price in euro, row ${i + 1}`} className={`${INPUT} w-24`} />
                  <span className="text-un1t-subtle">{picked?.period || 'a month'}</span>
                </span>
              </label>
              <Button type="button" variant="secondary" className="max-md:h-11" aria-label={`Remove row ${i + 1}`}
                onClick={() => { setRows((rs) => rs.filter((r) => r.key !== row.key)); edited() }}>Remove</Button>
            </div>
          )
        })}
        {rows.length < MAX_RENEWAL_RULES && (
          <Button type="button" variant="secondary" className="max-md:h-11"
            onClick={() => { setRows((rs) => [...rs, newRow()]); edited() }}>
            + Add another membership
          </Button>
        )}
        <label className="flex min-h-[44px] items-center gap-3 text-sm text-un1t-text">
          <input type="checkbox" className={TICK} checked={told} onChange={(e) => { setTold(e.target.checked); edited() }} />
          Buyers are told this price before they pay
        </label>
      </fieldset>

      <p className="max-w-prose text-sm text-un1t-subtle">
        Checked once a day, in the morning. It covers people who join after you switch it on, however they bought, and changes each
        member once. A price you change by hand is left alone.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" className="max-md:h-11" onClick={() => save(enabled)} loading={busy} disabled={locked}>Save</Button>
        {saved && <ResultLine role="status">Saved ✓</ResultLine>}
      </div>
      {!canEdit && <p className="text-sm text-un1t-subtle">{ERROR_COPY.Unauthorized}</p>}
      {error && <ResultLine tone="error" role="alert">{error}</ResultLine>}

      <div className={`${GROUP} space-y-2`}>
        <h3 className={GROUP_TITLE}>Recent changes</h3>
        {recentUnread && <ResultLine tone="error">Recent changes couldn&apos;t be loaded. Reload to try again.</ResultLine>}
        {!recentUnread && recent.length === 0 && <p className="text-sm text-un1t-subtle">None yet.</p>}
        {recent.length > 0 && (
          <ul className="divide-y divide-un1t-border">
            {recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2 text-sm">
                {r.person
                  ? <Link href={`/contacts/${r.person.id}`} className={TEXT_LINK}>{r.person.name}</Link>
                  : <span className="text-un1t-subtle">Joined {r.joined}</span>}
                <span className="tabular-nums text-un1t-text">{r.prices}</span>
                <ResultLine tone={r.tone}>{r.text}</ResultLine>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
