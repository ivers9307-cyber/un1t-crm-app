'use client'

// INTEG-D1 — auto-top-up config controls on /settings/billing (one per
// pinned location's wallet block). Writes the three DORMANT
// wallets.auto_topup_* columns via PATCH /api/settings/billing/auto-topup
// — config only, nothing reads it until the Stripe top-up leg ships,
// and the control says so. Owner/master server-enforced on the PATCH.
// Modeled on UsageCapsForm (SAAS4-M3).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Field } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { ACTIONS, CardButton, Done, FULL } from './host/parts'

// Mirror of the route's Zod bounds (EUR): amount €5–€500, threshold €0–€200.
const AMOUNT_MIN_EUR = 5
const AMOUNT_MAX_EUR = 500
const THRESHOLD_MIN_EUR = 0
const THRESHOLD_MAX_EUR = 200

export default function AutoTopupForm({ locationId, initialEnabled, initialAmountCents, initialThresholdCents }) {
  const router = useRouter()
  const [enabled, setEnabled] = useState(Boolean(initialEnabled))
  const [amount, setAmount] = useState(initialAmountCents != null ? String(initialAmountCents / 100) : '')
  const [threshold, setThreshold] = useState(initialThresholdCents != null ? String(initialThresholdCents / 100) : '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)

  async function save(e) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    setSaved(false)

    const amountNum = amount.trim() === '' ? null : Number(amount)
    const thresholdNum = threshold.trim() === '' ? null : Number(threshold)
    if (amountNum != null && (!Number.isFinite(amountNum) || amountNum < AMOUNT_MIN_EUR || amountNum > AMOUNT_MAX_EUR)) {
      setError(`Top-up amount must be between €${AMOUNT_MIN_EUR} and €${AMOUNT_MAX_EUR}, or blank.`)
      setSaving(false)
      return
    }
    if (thresholdNum != null && (!Number.isFinite(thresholdNum) || thresholdNum < THRESHOLD_MIN_EUR || thresholdNum > THRESHOLD_MAX_EUR)) {
      setError(`Threshold must be between €${THRESHOLD_MIN_EUR} and €${THRESHOLD_MAX_EUR}, or blank.`)
      setSaving(false)
      return
    }

    let json
    try {
      const res = await fetch('/api/settings/billing/auto-topup', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: locationId,
          enabled,
          amount_cents: amountNum == null ? null : Math.round(amountNum * 100),
          threshold_cents: thresholdNum == null ? null : Math.round(thresholdNum * 100),
        }),
      })
      json = await res.json()
    } catch {
      json = { success: false, error: 'No answer came back, so it is not known whether this was saved. Reload the page to check, or save again.' }
    }
    if (!json.success) {
      setError(json.error || 'Failed to save auto-top-up settings.')
      setSaving(false)
      return
    }
    setSaved(true)
    setSaving(false)
    router.refresh()
  }

  return (
    <form onSubmit={save} className="space-y-4 border-t border-un1t-border pt-4">
      <div>
        <h3 className="text-sm font-medium text-un1t-text green:text-[15px]">Auto top-up</h3>
        <p className="max-w-prose text-sm text-un1t-subtle">
          Automatically add credit when the wallet drops below a threshold. Takes effect when card
          top-ups go live: the settings are saved now and used from day one.
        </p>
      </div>

      <label className="flex min-h-[44px] items-center gap-3 text-sm text-un1t-text md:min-h-0">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-5 w-5 accent-un1t-accent"
        />
        <span>Enable auto top-up</span>
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field id={`topup-amount-${locationId}`} label="Top-up amount (€)">
          {(p) => (
            <input
              {...p}
              type="number"
              min={AMOUNT_MIN_EUR}
              max={AMOUNT_MAX_EUR}
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="—"
              className={FULL}
            />
          )}
        </Field>
        <Field id={`topup-threshold-${locationId}`} label="When balance falls below (€)">
          {(p) => (
            <input
              {...p}
              type="number"
              min={THRESHOLD_MIN_EUR}
              max={THRESHOLD_MAX_EUR}
              step="1"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              placeholder="—"
              className={FULL}
            />
          )}
        </Field>
      </div>
      {error && <NoteStrip>{error}</NoteStrip>}
      <div className={ACTIONS}>
        <CardButton type="submit" loading={saving}>{saving ? 'Saving…' : 'Save'}</CardButton>
        {saved && !error && <Done>Auto top-up settings saved.</Done>}
      </div>
    </form>
  )
}
