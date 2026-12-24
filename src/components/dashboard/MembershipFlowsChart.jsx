'use client'

// Lazy-loaded recharts chart for MembershipPanel (TREND-FLOWS.1;
// monthly buckets since TREND-FLOWS.2) — membership sales vs
// cancellations as grouped monthly bars. Same lazy-chunk pattern as
// before: MembershipPanel dynamic-imports this with { ssr: false } so
// recharts (~150KB) only ships when the section renders.
//
// Months where a series is null (before its data source existed)
// render as gaps, not zeroes — recharts skips null bars natively.

import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts'
import { chartTheme, chartSeries, chartColor } from '@/lib/chart-theme'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 'YYYY-MM' → 'May' (or 'Jan 27' at a year boundary so multi-year
// windows stay readable). String math on the stored calendar month —
// never new Date(...) parsing.
function monthLabel(month) {
  if (typeof month !== 'string' || month.length < 7) return month
  const name = MONTHS[Number(month.slice(5, 7)) - 1]
  return month.endsWith('-01') ? `${name} ${month.slice(2, 4)}` : name
}

// Tooltip wants the unambiguous form: 'May 2026'.
function monthLabelFull(month) {
  if (typeof month !== 'string' || month.length < 7) return month
  return `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`
}

export default function MembershipFlowsChart({ months }) {
  return (
    <div style={{ width: '100%', height: 280 }}>
      <ResponsiveContainer>
        <BarChart data={months} margin={{ top: 8, right: 12, bottom: 4, left: -8 }} barGap={2}>
          <CartesianGrid {...chartTheme.grid} />
          <XAxis dataKey="month" {...chartTheme.axis} tickFormatter={monthLabel} />
          <YAxis {...chartTheme.axis} allowDecimals={false} width={40} />
          <Tooltip {...chartTheme.tooltip} labelFormatter={monthLabelFull} />
          <Legend {...chartTheme.legend} />
          <Bar dataKey="sales" name="Memberships sold" fill={chartSeries(0)} radius={[4, 4, 0, 0]} />
          <Bar dataKey="cancellations" name="Cancellations" fill={chartColor('tone-apricot-ink')} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
