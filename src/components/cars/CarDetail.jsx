'use client'

// One car. What it needs next is beside it (above it on a phone); the rest
// depends on the status:
//
//   new       → fill UK + Irish prices, then "Move to Pending"
//   pending   → buyer, deposit, Xero invoice, UK VAT refund, documents. "Mark
//               completed" is gated by completionGaps(), as the API is.
//   completed → read-only summary

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { Check, Trash2 } from 'lucide-react'
import { completionGaps, profitBreakdown, COST_FIELDS, applyIrishVat, salePriceToExVat, splitIrishPrice, IRISH_VAT_RATE } from '@/lib/cars'
import { formatRecordDay, formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { Button } from '@/components/ui'
import { BackLink } from '@/components/admin/parts'
import { SwitchRow } from '@/components/staff-form/parts'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { changeProblem } from '@/components/money/answers'
import InlineField, { ReadField } from './InlineField'
import { useXeroSearch } from './XeroContactSearch'
import { Card, FIELDS, HINT, ON_CARD, ProfitSum, StatusTag, SMALL, cents, eur, gbp } from './parts'

// These only render for a pending or completed car, so a new car's page does
// not carry them.
const XeroCard = dynamic(() => import('./XeroCard'), { ssr: true })
const DocumentsCard = dynamic(() => import('./DocumentsCard'), { ssr: true })
const DepositCard = dynamic(() => import('./DepositCard'), { ssr: true })
const NotesCard = dynamic(() => import('./NotesCard'), { ssr: true })
// Only where the car's location has the bca_submit feature on.
const BcaSubmitCard = dynamic(() => import('./BcaSubmitCard'), { ssr: true })

const WHEN = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }

export default function CarDetail({
  car: initialCar,
  liveFxRate = null,
  fxFetchedAt = null,
  bcaEnabled = false,
  hasActiveBcaSubmission = false,
  zone = null,
}) {
  const [car, setCar] = useState(initialCar)
  const router = useRouter()
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [ask, askDialog] = useAsk()

  /** Asks the server for one change. Null means it did not happen, or nobody knows. */
  async function send(path, method, body, failed) {
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/cars/${car.id}${path}`, {
        method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      })
      const j = await res.json()
      if (!j.success) { setError(j.error || failed); return null }
      return j
    } catch (e) {
      setError(changeProblem(e))
      return null
    } finally {
      setBusy(false)
    }
  }
  const take = (data) => setCar((c) => ({ ...data, car_documents: c.car_documents }))

  async function patch(updates) {
    const j = await send('', 'PATCH', updates, 'Failed to save')
    if (!j) return null
    take(j.data)
    return j.data
  }

  async function promote(to) {
    const j = await send('/promote', 'POST', { to }, 'Failed to promote')
    if (!j) return
    take(j.data)
    router.refresh()
  }

  async function deleteCar() {
    if (!(await ask({
      title: `Delete this car (${car.uk_reg || car.vin || 'no registration'})?`,
      body: 'This is permanent.',
      confirmLabel: 'Delete car', danger: true,
    }))) return
    if (await send('', 'DELETE', null, 'Failed to delete')) router.push('/cars/active')
  }

  // The server says whether a BCA pack has gone; router.refresh() after a
  // submit brings the new answer.
  const gaps = completionGaps(car, { bcaEnabled, hasActiveBcaSubmission })
  const done = car.status === 'completed'
  const open = car.status === 'pending' || done

  return (
    <div>
      <BackLink href={done ? '/cars/completed' : '/cars/active'}>{done ? 'Completed cars' : 'Active cars'}</BackLink>

      <div className="mb-5 mt-1 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-xl font-bold text-un1t-text green:text-2xl">{[car.make, car.model, car.vehicle_year].filter(Boolean).join(' ')}</h2>
            <StatusTag status={car.status} />
          </div>
          <p className="mt-1 text-sm text-un1t-subtle">
            {car.uk_reg || car.irish_reg
              ? [car.uk_reg && `UK reg ${car.uk_reg}`, car.irish_reg && `Irish reg ${car.irish_reg}`].filter(Boolean).join(', ')
              : 'No registration set'}
          </p>
        </div>
        <Button variant="ghost" size="sm" icon={Trash2} className={`${SMALL} !text-un1t-danger`} disabled={busy} onClick={deleteCar}>Delete car</Button>
      </div>

      {error && <div className="sticky top-2 z-10 mb-4"><NoteStrip onDismiss={() => setError(null)}>{error}</NoteStrip></div>}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[auto_1fr]">
        <div className="min-w-0 lg:col-start-2 lg:row-start-1">
          <NextStep car={car} gaps={gaps} busy={busy} promote={promote} zone={zone} />
        </div>

        <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <CarFields car={car} patch={patch} disabled={busy} readOnly={done} liveFxRate={liveFxRate} fxFetchedAt={fxFetchedAt} zone={zone} />
          {open && (
            <>
              <BuyerCard car={car} patch={patch} disabled={busy} readOnly={done} />
              <DepositCard car={car} setCar={setCar} setError={setError} disabled={done} zone={zone} />
              <XeroCard car={car} setCar={setCar} setError={setError} busy={busy} setBusy={setBusy} disabled={done} zone={zone} />
              <Card title="UK VAT refund">
                <SwitchRow
                  label="Refund received from HMRC"
                  hint={car.uk_vat_refund_received
                    ? (car.uk_vat_refund_received_at ? `Received ${formatRecordDay(car.uk_vat_refund_received_at, zone)}` : null)
                    : 'Turn on once HMRC has refunded the UK VAT.'}
                  checked={!!car.uk_vat_refund_received}
                  disabled={done || busy}
                  onChange={(on) => patch({ uk_vat_refund_received: on })}
                />
              </Card>
              <DocumentsCard car={car} setCar={setCar} setError={setError} disabled={done} />
              {bcaEnabled && <BcaSubmitCard car={car} zone={zone} />}
            </>
          )}
        </div>

        <div className="min-w-0 lg:col-start-2 lg:row-start-2">
          <NotesCard carId={car.id} zone={zone} />
        </div>
      </div>
      {askDialog}
    </div>
  )
}

/** What this car needs before it can move on. */
function NextStep({ car, gaps, busy, promote, zone }) {
  if (car.status === 'new') {
    return (
      <Card title="Got a buyer?" hint="Move this car to Pending to start the closing checklist.">
        <Button className="w-full" disabled={busy} onClick={() => promote('pending')}>Move to Pending</Button>
      </Card>
    )
  }
  if (car.status === 'completed') {
    return (
      <Card title="Completed" hint={car.completed_at ? formatRecordDay(car.completed_at, zone) : null}>
        <Button variant="secondary" className={`w-full ${ON_CARD}`} disabled={busy} onClick={() => promote('pending')}>Reopen</Button>
      </Card>
    )
  }
  if (car.status !== 'pending') return null
  if (gaps.length === 0) {
    return (
      <Card title="Ready to complete" hint="Everything this car needs is in.">
        <Button className="w-full" icon={Check} disabled={busy} onClick={() => promote('completed')}>Mark completed and archive</Button>
      </Card>
    )
  }
  return (
    <Card title="Still to do" hint={`${gaps.length} ${gaps.length === 1 ? 'thing' : 'things'} before this car can be completed.`}>
      <ul className="divide-y divide-un1t-border border-t border-un1t-border text-sm text-un1t-text green:text-[15px]">
        {gaps.map((g) => <li key={g} className="py-2">{g.replace(' — ', ': ')}</li>)}
      </ul>
    </Card>
  )
}

function CarFields({ car, patch, disabled, readOnly, liveFxRate, fxFetchedAt, zone }) {
  const viewerZone = useViewerZone()
  const b = profitBreakdown(car, liveFxRate)
  const irish = splitIrishPrice(car)
  const text = (label, key) => <InlineField label={label} value={car[key]} onSave={(v) => patch({ [key]: v })} disabled={disabled} readOnly={readOnly} />
  const amount = (label, value, currency, onSave) => (
    <InlineField label={label} value={value} type="number" step="0.01" show={(v) => cents(v, currency) ?? String(v)} onSave={onSave} disabled={disabled} readOnly={readOnly} />
  )
  const num = (v) => (v ? Number(v) : null)
  return (
    <>
      <Card title="Vehicle">
        <div className={FIELDS}>
          {text('UK reg', 'uk_reg')}
          {text('Irish reg', 'irish_reg')}
          {text('VIN', 'vin')}
          {text('Make', 'make')}
          {text('Model', 'model')}
          <InlineField label="Year" value={car.vehicle_year} type="number" onSave={(v) => patch({ vehicle_year: num(v) })} disabled={disabled} readOnly={readOnly} />
        </div>
      </Card>

      <Card title="Prices and costs">
        <div className={FIELDS}>
          {amount('UK ex-VAT (£)', car.uk_purchase_price_ex_vat, 'GBP', (v) => patch({ uk_purchase_price_ex_vat: num(v) }))}
          {/* What HMRC owes back. The switch further down says when it came. */}
          {amount('UK VAT (£)', car.uk_vat, 'GBP', (v) => patch({ uk_vat: num(v) }))}
        </div>
        {/* Either Irish price can be typed; saving one writes both. An old car
            with only a sale price shows the ex-VAT worked back from it. */}
        <div className={FIELDS}>
          {amount('IE ex-VAT (€)', car.irish_sale_price_ex_vat ?? irish.exVat, 'EUR', (v) => {
            const exVat = num(v)
            return patch({ irish_sale_price_ex_vat: exVat, irish_sale_price_inc_vat: applyIrishVat(exVat) })
          })}
          <ReadField label={`IE VAT (€), ${IRISH_VAT_RATE * 100}%`} value={irish.vat} show={cents} />
          {amount('Sale price (€)', car.irish_sale_price_inc_vat ?? irish.salePrice, 'EUR', (v) => {
            const sale = num(v)
            return patch({ irish_sale_price_inc_vat: sale, irish_sale_price_ex_vat: salePriceToExVat(sale) })
          })}
        </div>
        <div className={FIELDS}>
          {COST_FIELDS.map((c) => (
            <div key={c.key} className="min-w-0">
              {amount(`${c.label} (${c.currency === 'GBP' ? '£' : '€'})`, car[c.key], c.currency, (v) => patch({ [c.key]: num(v) }))}
            </div>
          ))}
        </div>
        {b && (
          <ProfitSum
            profit={b.profit}
            rows={[
              ['Sale, ex-VAT', eur(b.saleEur)],
              ['UK purchase, ex-VAT', `− ${eur(b.ukExVatEur)}`, gbp(b.ukExVatGbp)],
              ...(b.ancillaryGbp > 0 ? [['UK costs', `− ${eur(b.ancillaryGbpInEur)}`, gbp(b.ancillaryGbp)]] : []),
              ...(b.ancillaryEur > 0 ? [['Irish costs', `− ${eur(b.ancillaryEur)}`]] : []),
            ]}
          >
            {b.isUsingDefaultFx
              ? `£1 = €${b.fx}. Today’s rate could not be read, so this is a stand-in.`
              : b.fxIsCarSnapshot
                ? `£1 = €${b.fx.toFixed(4)}, the rate when the car was added.`
                : `£1 = €${b.fx.toFixed(4)}, updated daily from the ECB${fxFetchedAt ? `, last on ${formatRecordTime(fxFetchedAt, zone, WHEN, 'en-IE', viewerZone)}` : ''}.`}
          </ProfitSum>
        )}
      </Card>
    </>
  )
}

function BuyerCard({ car, patch, disabled, readOnly }) {
  const search = useXeroSearch({ carId: car.id, onPick: (c) => patch(c) })
  const field = (label, key, extra) => <InlineField label={label} value={car[key]} onSave={(v) => patch({ [key]: v })} disabled={disabled} readOnly={readOnly} {...extra} />
  return (
    <Card title="Buyer" action={!readOnly && search.button}>
      {!readOnly && search.panel}
      <div className="grid gap-3 sm:grid-cols-2">
        {field('Name', 'buyer_name')}
        {field('Email', 'buyer_email')}
        {field('Phone', 'buyer_phone')}
        {field('Address', 'buyer_address', { multiline: true })}
      </div>
      {!readOnly && <p className={HINT}>The invoice needs a name and an email.</p>}
    </Card>
  )
}
