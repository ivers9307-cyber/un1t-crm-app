// Server-rendered Reports view. No interactivity yet — this is a
// pure read-out of computeReportMetrics() shaped into sections:
//
//   1. Cash position    — outstanding HMRC refund, refunded YTD,
//                         active inventory cost basis.
//   2. YTD performance  — completed-car revenue / profit / margin
//                         + this-month profit slice.
//   3. Operations       — active fleet split, avg cycle time,
//                         cost-line breakdown YTD.
//
// All EUR figures already reconcile against profitBreakdown() on the
// individual car detail pages because the same liveFxRate is passed
// through both call sites server-side.

import Link from 'next/link'
import { formatRecordTime } from '@/lib/record-time'
import { Button, EmptyState, Stat } from '@/components/ui'
import { Section } from '@/components/admin/parts'
import { TEXT_LINK } from '@/components/field-classes'
import LoadProblem from '@/components/LoadProblem'
import RecordTable from '@/components/requests/RecordTable'
import { eur, gbp } from './parts'

const pct = (n) => (n == null || !Number.isFinite(Number(n)) ? null : `${(n * 100).toFixed(1)}%`)
const STATS = 'grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4'
const WHEN = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
const carName = (row) => [row.make, row.model].filter(Boolean).join(' ')

function Csv({ type }) {
  return <Button as="a" href={`/api/cars/reports/export?type=${type}`} variant="secondary" size="sm" className="max-md:h-11">Download CSV</Button>
}

// One bar a month against the biggest. The table under it says the same in
// figures, so the picture is hidden from screen readers.
function MonthlyBars({ months }) {
  const max = months.reduce((m, x) => Math.max(m, Math.abs(x.profit || 0)), 0)
  return (
    <div aria-hidden="true" className="mb-4 grid grid-cols-12 gap-1.5">
      {months.map(m => {
        const v = m.profit || 0
        const [month, year] = m.label.split(' ')
        return (
          <div key={m.key} title={`${m.label}: ${eur(v)}`} className="min-w-0">
            <div className="flex h-40 items-end">
              <div
                className={`w-full rounded-t ${v === 0 ? 'bg-un1t-control' : v < 0 ? 'bg-un1t-danger' : 'bg-un1t-accent'}`}
                style={{ height: `${max > 0 ? Math.max(2, (Math.abs(v) / max) * 100) : 2}%` }}
              />
            </div>
            <div className="mt-1.5 text-center text-sm leading-tight text-un1t-subtle">{month}<span className="hidden sm:block">{year}</span></div>
          </div>
        )
      })}
    </div>
  )
}

export default function CarsReports({ metrics: m, error, fx, zone = null }) {
  if (error) return <LoadProblem title="The report did not load" description={error} />
  const hasData = m.fleet.activeCount > 0 || m.ytd.completedCount > 0 || m.cash.vatOutstandingCount > 0
  if (!hasData) return <EmptyState title="No cars yet" description="Add one under Active and its figures show here." />
  const oldest = m.oldestOutstandingVat

  return (
    <div className="space-y-9">
      <Section title="Cash position">
        <div className={STATS}>
          <Stat
            label="UK VAT outstanding"
            value={gbp(m.cash.vatOutstanding)}
            hint={m.cash.vatOutstandingCount > 0 ? `${m.cash.vatOutstandingCount} car${m.cash.vatOutstandingCount === 1 ? '' : 's'} waiting for HMRC` : 'All caught up'}
          />
          <Stat label="UK VAT refunded this year" value={gbp(m.cash.vatRefundedYtd)} />
          <Stat label="Tied up in active cars" value={eur(m.cash.inventoryValueEur)} hint="Purchase and costs of cars not sold yet" />
        </div>
      </Section>

      <Section title="This year so far" action={<Csv type="completed-ytd" />}>
        <div className={STATS}>
          <Stat label="Cars completed" value={m.ytd.completedCount} hint={`${m.mtd.completedCount} this month`} />
          <Stat label="Revenue" value={eur(m.ytd.revenue)} hint="Sale prices, VAT included" />
          <Stat label="Estimated profit" value={eur(m.ytd.profit)} danger={m.ytd.profit < 0} hint={`${eur(m.mtd.profit)} this month`} />
          <Stat label="Profit margin" value={pct(m.ytd.profitMargin)} hint={m.ytd.avgProfitPerCar == null ? null : `${eur(m.ytd.avgProfitPerCar)} a car on average`} />
        </div>
      </Section>

      <Section title="Profit by month" hint="The last 12 months.">
        <MonthlyBars months={m.monthlyPerformance || []} />
        <RecordTable
          rowKey={(r) => r.key}
          rows={(m.monthlyPerformance || []).slice().reverse()}
          columns={[
            { key: 'month', header: 'Month', lead: true, render: (r) => r.label },
            { key: 'cars', header: 'Cars completed', align: 'right', render: (r) => r.completedCount },
            { key: 'rev', header: 'Revenue', align: 'right', render: (r) => eur(r.revenue) },
            { key: 'profit', header: 'Profit', align: 'right', render: (r) => <span className={r.profit < 0 ? 'text-un1t-danger' : ''}>{eur(r.profit)}</span> },
            { key: 'vat', header: 'UK VAT refunded', align: 'right', render: (r) => (r.ukVatRefunded > 0 ? gbp(r.ukVatRefunded) : null) },
          ]}
        />
      </Section>

      {oldest && (
        <Section
          title="UK VAT still to come back"
          hint={<>{`The oldest is ${gbp(oldest.uk_vat)}, waiting ${oldest.ageDays} days: `}<Link href={`/cars/${oldest.car_id}`} className={TEXT_LINK}>{[carName(oldest), oldest.uk_reg || oldest.vin].filter(Boolean).join(', ') || 'open the car'}</Link>.</>}
          action={<Csv type="outstanding-vat" />}
        >
          <RecordTable
            rowKey={(r) => r.car_id}
            rows={m.outstandingVatList || []}
            columns={[
              { key: 'car', header: 'Car', lead: true, render: (r) => <Link href={`/cars/${r.car_id}`} className={`${TEXT_LINK} max-md:inline-flex max-md:min-h-[44px] max-md:items-center`}>{carName(r) || 'Car'}</Link> },
              { key: 'reg', header: 'Registration or VIN', render: (r) => r.uk_reg || r.vin || null },
              { key: 'vat', header: 'UK VAT', align: 'right', render: (r) => gbp(r.uk_vat) },
              { key: 'days', header: 'Days waiting', align: 'right', render: (r) => <span className={r.ageDays > 90 ? 'font-semibold text-un1t-danger' : ''}>{r.ageDays}</span> },
            ]}
          />
        </Section>
      )}

      <Section title="Operations">
        <div className={STATS}>
          <Stat label="Active cars" value={m.fleet.activeCount} hint={`${m.fleet.newCount} new, ${m.fleet.pendingCount} pending`} />
          <Stat label="Average time to complete" value={m.fleet.avgCycleDays == null ? null : `${m.fleet.avgCycleDays.toFixed(1)} days`} hint="From purchase, cars completed this year" />
          <Stat label="Costs this year" value={eur(m.costBreakdownYtd.reduce((s, c) => s + c.totalEur, 0))} hint="Every cost line on completed cars" />
        </div>
        <dl className="mt-5 max-w-md divide-y divide-un1t-border border-y border-un1t-border text-sm tabular-nums green:text-[15px]">
          {m.costBreakdownYtd.map(c => (
            <div key={c.key} className="flex items-baseline justify-between gap-4 py-2">
              <dt className="text-un1t-text">{c.label}{c.currency !== 'EUR' && <span className="text-un1t-subtle"> (paid in {c.currency === 'GBP' ? 'pounds' : c.currency})</span>}</dt>
              <dd className="text-un1t-text">{eur(c.totalEur)}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <p className="text-sm text-un1t-subtle">
        {fx?.rate ? `£1 = €${fx.rate.toFixed(4)}` : 'Today’s pound to euro rate could not be read.'}
        {fx?.rate && fx?.fetched_at && `, read ${formatRecordTime(fx.fetched_at, zone, WHEN)}`}
      </p>
    </div>
  )
}
