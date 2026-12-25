'use client'

// EQUIP-MAINT.2 — the Due tab: what needs inspecting right now, plus
// what is currently off the floor. Visible to anyone holding
// equipment_inspect (the universal default) — this component must
// NOT be gated behind canAdmin; that gate belongs to the Equipment /
// Types setup tabs only (see MaintenanceView.jsx).

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ClipboardCheck, Settings } from 'lucide-react'
import { Button, EmptyState, Loading, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import RecordTable from '@/components/requests/RecordTable'
import { LIST } from '@/components/requests/row-styles'
import InspectionRunner from './InspectionRunner'
import LoadProblem from './LoadProblem'
import { day } from './helpers'

// Exported (not just inlined) so columns.test.js can assert every
// column resolves a defined cell value via the real cellValue() — a
// column with neither `accessor` nor `render` renders blank and
// nothing else catches that (see styles.js cellValue). This is the
// exact defect that shipped a blank name column in PR 1.
export function buildDueColumns({ today, onInspect }) {
  return [
    { key: 'name', header: 'Equipment', lead: true, render: (r) => r.name },
    { key: 'type', header: 'Type', render: (r) => r.equipment_types?.name || null },
    { key: 'zone', header: 'Zone', render: (r) => r.zone || null },
    {
      key: 'due',
      header: 'Next due',
      // Every row here is already due (the API only returns
      // in-service assets with next_due_on <= today) — the tag
      // distinguishes strictly-overdue from due-today rather than
      // asking "is this due at all".
      render: (r) => {
        const overdue = r.next_due_on < today
        return (
          <span className="inline-flex flex-wrap items-center gap-2 max-md:justify-end">
            {day(r.next_due_on)}
            <Tag tone={overdue ? 'rose' : 'apricot'}>{overdue ? 'Overdue' : 'Due today'}</Tag>
          </span>
        )
      },
    },
    {
      key: 'inspect',
      header: <span className="sr-only">Inspect</span>,
      align: 'right',
      bare: true,
      render: (r) => (
        <Button className="max-md:h-11 max-md:w-full" onClick={() => onInspect(r)}>Inspect</Button>
      ),
    },
  ]
}

export default function DueTab() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [running, setRunning] = useState(null) // the due row being inspected

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch('/api/equipment/due').then((r) => r.json())
      if (res.success) setData(res.data)
      else setLoadError(res.error || 'Failed to load the due list.')
    } catch (err) {
      // Without this catch, a network failure never reaches
      // setLoading(false) and the page shows "Loading…" forever.
      setLoadError(err.message || 'Failed to load the due list.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // After an inspection the list is read again: keep the rows up meanwhile.
  if (loading && !data) return <Loading label="Loading the due list" />

  if (loadError) return <LoadProblem what="We couldn't load what is due for inspection." detail={loadError} onRetry={load} />

  if (!data?.enabled) {
    return (
      <EmptyState
        icon={<Settings className="h-6 w-6" />}
        title="Inspections aren't set up for this studio yet"
        description="An admin needs to add equipment types and register assets on the Equipment and Types tabs, then switch inspections on there."
      />
    )
  }

  const columns = buildDueColumns({ today: data.today, onInspect: (r) => setRunning(r) })
  const outOfService = data.outOfService || []

  return (
    <div className="flex flex-col gap-8">
      {data.due.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck className="h-6 w-6" />}
          title="Nothing due"
          description="Every in-service asset at this studio is inspected and up to date."
        />
      ) : (
        <RecordTable columns={columns} rows={data.due} rowKey={(r) => r.id} />
      )}

      {outOfService.length > 0 && (
        <section>
          <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Out of service</h2>
          <p className="mb-3 mt-1 text-sm text-un1t-subtle">
            Taken off the floor by a failed inspection. Resolving the linked issue returns the asset to service.
          </p>
          <ul className={LIST}>
            {outOfService.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                <div className="min-w-0 flex-[1_1_220px]">
                  <p className="break-words text-sm font-semibold text-un1t-text green:text-[15px]">{r.name}</p>
                  <p className="text-sm text-un1t-subtle">{r.equipment_types?.name || 'No type'}{r.zone ? ` · ${r.zone}` : ''}</p>
                </div>
                <div className="flex items-center gap-4 text-sm">
                  <Tag tone="rose">Out of service</Tag>
                  {r.out_of_service_issue_id && (
                    <Link href="/issues" className={`inline-flex items-center max-md:min-h-[44px] ${TEXT_LINK}`}>View issue</Link>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {running && (
        <InspectionRunner
          equipmentId={running.id}
          equipmentName={running.name}
          onClose={() => setRunning(null)}
          onSubmitted={() => { setRunning(null); load() }}
        />
      )}
    </div>
  )
}
