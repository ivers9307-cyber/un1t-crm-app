'use client'

// Cars list shared between the Active and Completed tabs.
//
// Active passes statuses=['new','pending'] so both kinds of in-flight
// cars appear in the same list; a tag on each row tells them apart. Pending rows additionally surface the outstanding-item
// count from completionGaps(). Completed passes statuses=['completed']
// alone and surfaces the completion date.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Car } from 'lucide-react'
import { estimatedProfit, completionGaps } from '@/lib/cars'
import { formatRecordDay } from '@/lib/record-time'
import { Button, EmptyState, Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { readProblem } from '@/components/money/answers'
import { StatusTag, eur, gbp } from './parts'

export default function CarsList({ statuses, locationId, addButton, emptyText, liveFxRate = null, zone = null }) {
  const [cars, setCars] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  // Stable cache key so useEffect re-runs only when statuses change.
  const statusKey = (Array.isArray(statuses) ? statuses : [statuses]).join(',')

  const load = useCallback(() => {
    setLoading(true); setError(null)
    const qs = new URLSearchParams({ status: statusKey })
    if (locationId) qs.set('location_id', locationId)
    fetch(`/api/cars?${qs}`)
      .then(r => r.json())
      .then(j => {
        if (!j.success) throw new Error(j.error || 'The cars did not load.')
        setCars(j.data || [])
      })
      .catch(e => { setCars([]); setError(readProblem(e, 'the cars')) })
      .finally(() => setLoading(false))
  }, [statusKey, locationId])
  useEffect(() => { load() }, [load])

  return (
    <div>
      {addButton}
      {error ? (
        <div className="space-y-3">
          <NoteStrip>{error}</NoteStrip>
          <Button variant="secondary" onClick={load}>Try again</Button>
        </div>
      ) : loading && !cars.length ? (
        <Loading label="Loading cars…" />
      ) : cars.length === 0 ? (
        <EmptyState icon={<Car size={24} />} title={emptyText || 'No cars yet.'} />
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {cars.map(car => <CarRow key={car.id} car={car} profit={estimatedProfit(car, liveFxRate)} zone={zone} />)}
        </ul>
      )}
    </div>
  )
}

function CarRow({ car, profit, zone }) {
  const gaps = car.status === 'pending' ? completionGaps(car) : []
  const regs = [car.uk_reg && `UK ${car.uk_reg}`, car.irish_reg && `IE ${car.irish_reg}`].filter(Boolean).join(', ')
  return (
    <li>
      <Link href={`/cars/${car.id}`} className="-mx-2 flex flex-wrap items-center gap-x-8 gap-y-2 rounded-lg px-2 py-3.5 hover:bg-un1t-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent">
        <div className="min-w-0 flex-[1_1_260px]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-base font-semibold text-un1t-text">{[car.make || 'Tesla', car.model].filter(Boolean).join(' ')}</span>
            <StatusTag status={car.status} />
            {car.status === 'pending' && (gaps.length === 0
              ? <Tag tone="mint">Ready to complete</Tag>
              : <span className="text-sm text-un1t-subtle">{`${gaps.length} still to do`}</span>)}
          </div>
          <p className="mt-0.5 text-sm text-un1t-subtle">
            {regs || 'No registration set'}
            {car.status === 'completed' && car.completed_at && `, completed ${formatRecordDay(car.completed_at, zone)}`}
          </p>
        </div>
        <dl className="grid flex-[1_1_300px] grid-cols-3 gap-3 text-sm tabular-nums">
          <Figure label="UK ex-VAT" value={gbp(car.uk_purchase_price_ex_vat)} />
          <Figure label="Sale price" value={eur(car.irish_sale_price_inc_vat)} />
          <Figure label="Est. profit" value={eur(profit)} bad={profit < 0} strong />
        </dl>
      </Link>
    </li>
  )
}

function Figure({ label, value, bad, strong }) {
  return (
    <div className="min-w-0">
      <dt className="text-un1t-subtle">{label}</dt>
      <dd className={`text-base ${bad ? 'text-un1t-danger' : 'text-un1t-text'} ${strong ? 'font-semibold' : ''}`}>{value ?? 'Not set'}</dd>
    </div>
  )
}
