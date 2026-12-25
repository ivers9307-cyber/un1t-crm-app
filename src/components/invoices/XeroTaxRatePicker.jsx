// src/components/invoices/XeroTaxRatePicker.jsx
// XERO-BILL-VAT.2 — VAT-rate selector for /invoices review. Fetches
// the location's active expense-applicable rates, defaults to the
// rate derived from the bill, and lets the bookkeeper override.
'use client'
import { useEffect, useState } from 'react'
import { FIELD } from '@/components/contact/profile-ui'
import { resolveBillTaxType } from '@/lib/invoices-queue/vat'

export default function XeroTaxRatePicker({ locationId, fields, value, onChange }) {
  const [rates, setRates] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    setFailed(false)
    fetch(`/api/locations/${locationId}/xero/tax-rates`)
      .then((r) => r.json())
      // The route returns only active rates that apply to expenses, without
      // those two columns. resolveBillTaxType filters on both, so without them
      // every rate was discarded and nothing was ever detected here.
      .then((j) => { if (!live) return; if (!j.success) setFailed(true); else setRates((j.taxRates || []).map((r) => ({ status: 'ACTIVE', can_apply_to_expenses: true, ...r }))) })
      .catch(() => { if (live) setFailed(true) })
      .finally(() => { if (live) setLoaded(true) })
    return () => { live = false }
  }, [locationId])

  // Derive a default once rates are loaded and nothing is chosen yet.
  const derived = loaded ? resolveBillTaxType(fields, rates) : null
  useEffect(() => {
    if (!value && derived && derived.taxType) {
      onChange(derived.taxType, 'derived')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, derived?.taxType])

  // Only when nothing is chosen: "pick one" beside a chosen rate is wrong.
  const hint = failed ? 'The VAT rates could not be loaded. Reopen this invoice to try again.' : !value && derived && derived.status !== 'matched' && derived.status !== 'zero'
    ? `Not worked out${derived.derivedRate == null ? '' : ` (the bill comes to ${derived.derivedRate.toFixed(1)}%)`}. Pick one.`
    : null

  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-medium text-un1t-text">VAT rate</span>
      <select className={FIELD} value={value || ''} onChange={(e) => onChange(e.target.value || null, 'manual')}>
        <option value="">{!loaded ? 'Loading…' : failed ? 'Rates not loaded' : 'Select VAT rate…'}</option>
        {rates.map((r) => (
          <option key={r.tax_type} value={r.tax_type}>
            {r.name} · {r.effective_rate == null ? '?' : r.effective_rate}%
          </option>
        ))}
      </select>
      {hint && <span className="mt-1 block text-sm text-tone-apricot-ink">{hint}</span>}
    </label>
  )
}
