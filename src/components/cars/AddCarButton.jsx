'use client'

// Inline "Add car" form. Click to expand, fill in identifiers + UK
// purchase + Irish sale figures, save → POST /api/cars and the page
// re-fetches via router.refresh().

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { applyIrishVat, salePriceToExVat, IRISH_VAT_RATE, COST_FIELDS, DEFAULT_GBP_TO_EUR } from '@/lib/cars'
import { Button } from '@/components/ui'
import { TextField } from '@/components/staff-form/parts'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { changeProblem } from '@/components/money/answers'
import { ReadField } from './InlineField'
import { Card, FIELDS, ProfitSum, cents, eur, gbp } from './parts'

export default function AddCarButton({ locationId, liveFxRate = null }) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const router = useRouter()
  const [form, setForm] = useState({
    uk_reg: '', irish_reg: '', vin: '',
    make: 'Tesla', model: '', vehicle_year: '',
    uk_purchase_price_ex_vat: '', uk_vat: '',
    irish_sale_price_inc_vat: '', irish_sale_price_ex_vat: '',
    uk_transporter_cost: '',
    ferry_cost: '',
    import_customs_cost: '',
    nct_cost: '',
    // 'Commission payout' (see COST_FIELDS). Standard CCFA payout is
    // €500 per car so we pre-fill — operator can still clear or edit
    // before save.
    additional_costs: '500',
    notes: '',
  })

  function n(v) {
    if (v === '' || v == null) return null
    const num = Number(v)
    return Number.isFinite(num) ? num : null
  }

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const body = {
      ...form,
      vehicle_year: form.vehicle_year ? Number(form.vehicle_year) : null,
      uk_purchase_price_ex_vat: n(form.uk_purchase_price_ex_vat),
      uk_vat: n(form.uk_vat),
      irish_sale_price_inc_vat: n(form.irish_sale_price_inc_vat),
      irish_sale_price_ex_vat: n(form.irish_sale_price_ex_vat),
      // FX rate is auto-snapshotted server-side from the live cache
      // when the car is created (POST /api/cars). The server uses
      // its own getCachedGbpToEur() so we don't need to send a value
      // — keeping the body slim avoids accidental overrides.
      uk_transporter_cost: n(form.uk_transporter_cost),
      ferry_cost: n(form.ferry_cost),
      import_customs_cost: n(form.import_customs_cost),
      nct_cost: n(form.nct_cost),
      additional_costs: n(form.additional_costs),
      // additional_costs_label intentionally NOT sent — repurposed
      // as Commission payout, label hardcoded in COST_FIELDS.
      location_id: locationId,
    }
    let j
    try {
      const res = await fetch('/api/cars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      j = await res.json()
    } catch (err) {
      setError(changeProblem(err)); return
    } finally {
      setSaving(false)
    }
    if (!j.success) { setError(j.error || 'Failed to save'); return }
    setOpen(false)
    setForm({
      uk_reg: '', irish_reg: '', vin: '',
      make: 'Tesla', model: '', vehicle_year: '',
      uk_purchase_price_ex_vat: '', uk_vat: '',
      irish_sale_price_inc_vat: '', irish_sale_price_ex_vat: '',
      uk_transporter_cost: '',
      ferry_cost: '',
      import_customs_cost: '',
      nct_cost: '',
      additional_costs: '500',  // 'Commission payout' — default
      notes: '',
    })
    router.refresh()
    router.push(`/cars/${j.data.id}`)
  }

  // Live profit calc — mirrors profitBreakdown() from src/lib/cars.js
  // so the form preview matches what the list / detail page render
  // after save. UK ex-VAT and UK transporter are GBP, converted via
  // the auto-fetched daily rate (passed in as `liveFxRate`). When
  // the upstream is unreachable we fall through to DEFAULT_GBP_TO_EUR.
  const fx = Number.isFinite(liveFxRate) && liveFxRate > 0
    ? liveFxRate
    : DEFAULT_GBP_TO_EUR
  const fxIsDefault = !(Number.isFinite(liveFxRate) && liveFxRate > 0)
  const saleEur = Number(form.irish_sale_price_ex_vat || 0)
  const ukExVatGbp = Number(form.uk_purchase_price_ex_vat || 0)
  const ukExVatEur = ukExVatGbp * fx
  const ancillaryGbp = Number(form.uk_transporter_cost || 0)
  const ancillaryEur =
    Number(form.ferry_cost || 0)
    + Number(form.import_customs_cost || 0)
    + Number(form.nct_cost || 0)
    + Number(form.additional_costs || 0)
  const profit = (saleEur || ukExVatGbp)
    ? saleEur - ukExVatEur - (ancillaryGbp * fx) - ancillaryEur
    : null

  if (!open) {
    return <div className="mb-4"><Button icon={Plus} onClick={() => setOpen(true)}>Add car</Button></div>
  }

  const box = (key, label, extra) => (
    <TextField id={`car-${key}`} label={label} value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} {...extra} />
  )
  const price = (key, label, extra) => box(key, label, { type: 'number', step: '0.01', ...extra })
  const exVat = Number(form.irish_sale_price_ex_vat)
  const irishVat = Number.isFinite(exVat) && form.irish_sale_price_ex_vat !== '' ? exVat * IRISH_VAT_RATE : null

  return (
    <form onSubmit={submit} className="mb-6 space-y-4">
      <Card title="Vehicle" action={<Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>}>
        <div className={FIELDS}>
          {box('uk_reg', 'UK registration', { placeholder: 'AB12 CDE' })}
          {box('irish_reg', 'Irish registration', { hint: 'Once it has one' })}
          {box('vin', 'VIN', { placeholder: '17 characters' })}
          {box('make', 'Make')}
          {box('model', 'Model', { placeholder: 'Model 3' })}
          {box('vehicle_year', 'Year', { type: 'number' })}
        </div>
      </Card>

      <Card title="Prices and costs">
        <div className={FIELDS}>
          {price('uk_purchase_price_ex_vat', 'Price ex-VAT (£)')}
          {price('uk_vat', 'UK VAT (£)')}
        </div>
        {/* Either Irish price can be typed; it works out the other. */}
        <div className={FIELDS}>
          {price('irish_sale_price_ex_vat', 'IE ex-VAT (€)', {
            onChange: (e) => { const v = e.target.value; setForm((f) => ({ ...f, irish_sale_price_ex_vat: v, irish_sale_price_inc_vat: v === '' ? '' : String(applyIrishVat(v) ?? '') })) },
          })}
          <ReadField label={`IE VAT (€), ${IRISH_VAT_RATE * 100}%`} value={irishVat} show={cents} />
          {price('irish_sale_price_inc_vat', 'Sale price (€)', {
            onChange: (e) => { const v = e.target.value; setForm((f) => ({ ...f, irish_sale_price_inc_vat: v, irish_sale_price_ex_vat: v === '' ? '' : String(salePriceToExVat(v) ?? '') })) },
          })}
        </div>
        <div className={FIELDS}>
          {COST_FIELDS.map((c) => <div key={c.key} className="min-w-0">{price(c.key, `${c.label} (${c.currency === 'GBP' ? '£' : '€'})`)}</div>)}
        </div>
        {profit != null && (
          <ProfitSum
            profit={profit}
            rows={[
              ['Sale, ex-VAT', eur(saleEur)],
              ['UK purchase, ex-VAT', `− ${eur(ukExVatEur)}`, gbp(ukExVatGbp)],
              ...(ancillaryGbp > 0 ? [['UK costs', `− ${eur(ancillaryGbp * fx)}`, gbp(ancillaryGbp)]] : []),
              ...(ancillaryEur > 0 ? [['Irish costs', `− ${eur(ancillaryEur)}`]] : []),
            ]}
          >
            {fxIsDefault ? `£1 = €${DEFAULT_GBP_TO_EUR}. Today’s rate could not be read, so this is a stand-in.` : `£1 = €${fx.toFixed(4)}, updated daily from the ECB.`}
          </ProfitSum>
        )}
      </Card>

      <Card title="Notes">
        <textarea aria-label="Notes" value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} placeholder="Anything not covered above" className={`${INPUT} w-full`} />
      </Card>

      {error && <NoteStrip>{error}</NoteStrip>}
      <Button type="submit" size="lg" loading={saving} className="max-sm:w-full">Add car</Button>
    </form>
  )
}
