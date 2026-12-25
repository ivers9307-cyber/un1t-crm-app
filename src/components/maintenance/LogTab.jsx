'use client'

// EQUIP-MAINT.3 — the compliance log: every submitted inspection at
// this studio, newest first. The view an owner puts in front of an
// insurer or an H&S auditor. Read-only — no CSV export, explicitly
// out of scope for this PR (the operator asked for on-screen only).

import { useCallback, useEffect, useState } from 'react'
import { Button, EmptyState, Loading, Tag } from '@/components/ui'
import { FileCheck } from 'lucide-react'
import RecordTable from '@/components/requests/RecordTable'
import LoadProblem from './LoadProblem'
import { day } from './helpers'

const PAGE_SIZE = 50

/** How many items in `results` failed. results is { [itemId]: { state, ... } }. */
function faultCount(results) {
  return Object.values(results || {}).filter((r) => r?.state === 'fail').length
}

// Exported (not just inlined) so columns.test.js can assert every
// column resolves a defined cell value via the real cellValue() — a
// column with neither `accessor` nor `render` renders blank and
// nothing else catches that (the exact defect that shipped a blank
// name column in PR 1).
export function buildLogColumns() {
  return [
    { key: 'equipment', header: 'Equipment', lead: true, render: (r) => r.equipment?.name || 'Unknown' },
    { key: 'type', header: 'Type', render: (r) => r.equipment_types?.name || null },
    { key: 'due', header: 'Due', render: (r) => day(r.due_on) },
    {
      key: 'submitted',
      header: 'Submitted',
      render: (r) => day(r.submitted_at?.slice(0, 10)),
    },
    { key: 'inspector', header: 'Inspector', render: (r) => r.profiles?.full_name || null },
    {
      key: 'result',
      header: 'Result',
      render: (r) => {
        const faults = faultCount(r.results)
        return faults === 0 ? <Tag tone="mint">Passed</Tag> : <Tag tone="rose">{`${faults} fault${faults === 1 ? '' : 's'}`}</Tag>
      },
    },
  ]
}

export default function LogTab() {
  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [equipmentFilter, setEquipmentFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)

  const load = useCallback(async (nextOffset, nextEquipmentFilter) => {
    setLoading(true)
    setLoadError(null)
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(nextOffset) })
      if (nextEquipmentFilter) params.set('equipmentId', nextEquipmentFilter)
      const res = await fetch(`/api/equipment/inspections?${params}`).then((r) => r.json())
      if (res.success) {
        setRows(res.data.rows)
        setTotal(res.data.total)
      } else {
        setLoadError(res.error || 'Failed to load the inspection log.')
      }
    } catch (err) {
      // Without this catch, a network failure never reaches
      // setLoading(false) and the table shows "Loading…" forever.
      setLoadError(err.message || 'Failed to load the inspection log.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load(offset, equipmentFilter) }, [load, offset, equipmentFilter])

  const columns = buildLogColumns()
  const hasPrevious = offset > 0
  const hasNext = offset + rows.length < total

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Inspection log</h2>
          <p className="mt-1 text-sm text-un1t-subtle">Every submitted inspection, newest first.</p>
        </div>
        {equipmentFilter && (
          <Button variant="ghost" size="sm" onClick={() => { setEquipmentFilter(''); setOffset(0) }}>Clear filter</Button>
        )}
      </div>
      {loading ? (
        <Loading label="Loading the inspection log" />
      ) : loadError ? (
        <LoadProblem what="We couldn't load the inspection log." detail={loadError} onRetry={() => load(offset, equipmentFilter)} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileCheck className="h-6 w-6" />}
          title="No inspections logged yet"
          description="Submitted inspections will show up here as a running compliance record."
        />
      ) : (
        <RecordTable columns={columns} rows={rows} rowKey={(r) => r.id} />
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-un1t-subtle">
          {total > 0 && !loadError ? `${offset + 1}–${offset + rows.length} of ${total}` : ''}
        </p>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            className="max-md:h-11"
            disabled={!hasPrevious || loading}
            onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
          >
            Previous
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="max-md:h-11"
            disabled={!hasNext || loading}
            onClick={() => setOffset((o) => o + PAGE_SIZE)}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  )
}
