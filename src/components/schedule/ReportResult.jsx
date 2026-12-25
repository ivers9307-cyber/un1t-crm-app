'use client'

import { Stat, Table, Tag } from '@/components/ui'
import {
  EMPTY_CELL, formatEuroCell, formatHoursCell, readStaffCostRow, readStaffHoursTotal, staffCostHasSplit,
} from '@/lib/report-staff-table'

// A report is wider than a phone: it scrolls sideways inside its own box.
const WIDE = 'relative overflow-x-auto [&>table]:min-w-[640px]'
const NAME = { key: 'name', accessor: 'name', header: 'Staff member', className: 'font-semibold' }
const ROLE = { key: 'role', accessor: 'role', header: 'Role', className: 'capitalize' }
const TYPE = { key: 'employment_type', header: 'Type', render: (s) => <Tag tone={s.employment_type === 'contractor' ? 'plum' : 'neutral'}>{s.employment_type === 'contractor' ? 'Contractor' : 'FTE'}</Tag> }
const number = (key, header, render) => ({ key, accessor: key, header, render, align: 'right', className: 'tabular-nums' })
const byIndex = (_row, i) => i

// STAFFCOST.1 — regular and overtime columns appear when the stored report
// has them (every report since 30 Apr); an older report shows one Total Hours
// column, as it was generated.
export function StaffCostTable({ rows }) {
  const split = staffCostHasSplit(rows)
  const read = (fn) => (s) => fn(readStaffCostRow(s))
  return (
    <Table
      className={WIDE}
      rows={rows || []}
      rowKey={byIndex}
      columns={[
        NAME, ROLE, TYPE,
        number('rate', 'Rate (€/hr)', read((r) => formatEuroCell(r.rate))),
        split && number('overtimeRate', 'OT rate (€/hr)', read((r) => formatEuroCell(r.overtimeRate))),
        split && number('regularHours', 'Regular hours', read((r) => formatHoursCell(r.regularHours))),
        split && number('overtimeHours', 'Overtime hours', read((r) => formatHoursCell(r.overtimeHours))),
        number('totalHours', 'Total hours', read((r) => formatHoursCell(r.totalHours))),
        number('totalCost', 'Total cost', read((r) => formatEuroCell(r.totalCost))),
      ].filter(Boolean)}
    />
  )
}

function UtilisationCell({ pct }) {
  if (!Number.isFinite(Number(pct))) return EMPTY_CELL
  const tone = pct > 100 ? 'rose' : pct >= 80 ? 'mint' : 'apricot'
  return <Tag tone={tone}>{`${pct}%`}</Tag>
}

const day = (iso, options) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IE', options)
const words = (key) => { const t = key.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1) }

export default function ReportResult({ result, resultType }) {
  const data = result.report_data
  const utilisation = resultType === 'utilisation'
  const full = { day: 'numeric', month: 'short', year: 'numeric' }
  return (
    <section aria-label="Report" className="space-y-5 border-t border-un1t-border pt-5">
      <p className="text-sm text-un1t-subtle">
        Period: {day(result.period_start, full)} – {day(result.period_end, full)}
      </p>

      {result.summary && (
        <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
          {Object.entries(result.summary).map(([key, val]) => (
            <Stat
              key={key}
              label={words(key)}
              value={(
                <>
                  {key.includes('cost') ? formatEuroCell(val) : (typeof val === 'number' && !Number.isFinite(val) ? EMPTY_CELL : val)}
                  {key.includes('hours') && <span className="ml-1 text-sm font-normal text-un1t-subtle">hrs</span>}
                  {key.includes('utilisation') && <span className="ml-1 text-sm font-normal text-un1t-subtle">%</span>}
                </>
              )}
            />
          ))}
        </div>
      )}

      {/* STAFFCOST.1 — staff_cost has its own table: it read hourly_rate
          and total_hours, which the generator stopped writing on 30 Apr,
          so every rate cell was €NaN and every hours cell 0. The
          helpers read the current fields and fall back field by field
          for reports stored before then. */}
      {data?.staff && resultType === 'staff_cost' && <StaffCostTable rows={data.staff} />}
      {data?.staff && resultType !== 'staff_cost' && (
        <Table
          className={WIDE}
          rows={data.staff}
          rowKey={byIndex}
          columns={[
            NAME, ROLE, TYPE,
            utilisation
              ? number('contracted', 'Contracted', (s) => formatHoursCell(s.contracted_hours))
              : number('total', 'Total hours', (s) => formatHoursCell(readStaffHoursTotal(s))),
            utilisation && number('actual', 'Actual', (s) => formatHoursCell(s.actual_hours)),
            utilisation && number('pct', 'Utilisation', (s) => <UtilisationCell pct={s.utilisation_pct} />),
          ].filter(Boolean)}
        />
      )}

      {/* Time-off by staff table */}
      {data?.by_staff && (
        <Table
          className={WIDE}
          rows={Object.entries(data.by_staff).map(([name, days]) => ({ name, ...days }))}
          rowKey={(r) => r.name}
          columns={[
            NAME,
            number('holiday', 'Holiday', (r) => r.holiday || 0),
            number('sick', 'Sick', (r) => r.sick || 0),
            number('unavailable', 'Unavailable', (r) => r.unavailable || 0),
            number('total', 'Total days'),
          ]}
        />
      )}

      {/* Roster coverage day view */}
      {data?.days && (
        <Table
          className={WIDE}
          rows={data.days}
          rowKey={(d) => d.date}
          columns={[
            { key: 'date', header: 'Date', className: 'font-semibold', render: (d) => day(d.date, { weekday: 'short', day: 'numeric', month: 'short' }) },
            number('shifts_count', 'Shifts'),
            number('staff_working', 'Staff working'),
            { key: 'staff_off', header: 'Staff off', render: (d) => (d.staff_off.length > 0 ? d.staff_off.join(', ') : '—') },
          ]}
        />
      )}
    </section>
  )
}
