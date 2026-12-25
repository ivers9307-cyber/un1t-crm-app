'use client'

// ADS-REPORT.3: spend and bookings by day for /dashboard/ads. Two charts, one
// scale each: euros and bookings on one chart with two axes invites reading a
// link between the lines that is only the scales.
//
// Mirrors MembershipFlowsChart.jsx: its own chunk, so recharts only ships when
// the trend actually renders (AdsTrendChartLazy.jsx).

import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts'
import { chartTheme, chartSeries } from '@/lib/chart-theme'
import { Section, Quiet } from '@/components/dashboard/Report'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 'YYYY-MM-DD' to '24 Dec': string work on a calendar day, never a Date.
function dayLabel(d) {
  if (typeof d !== 'string' || d.length < 10) return d
  return `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`
}

function DayBars({ data, field, name, format }) {
  return (
    <div style={{ width: '100%', height: 220 }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 12, right: 4, bottom: 4, left: -8 }}>
          <CartesianGrid {...chartTheme.grid} />
          <XAxis dataKey="date" {...chartTheme.axis} tickFormatter={dayLabel} minTickGap={24} />
          <YAxis {...chartTheme.axis} width={52} allowDecimals={false} tickFormatter={format} />
          <Tooltip {...chartTheme.tooltip} labelFormatter={dayLabel} formatter={(v) => [format ? format(v) : v, name]} />
          <Bar dataKey={field} name={name} fill={chartSeries(0)} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

const euros = (v) => `€${Number(v || 0).toLocaleString('en-IE', { maximumFractionDigits: 2 })}`

export default function AdsTrendChart({ data }) {
  if (!Array.isArray(data) || data.length === 0) return <Quiet>No trend yet.</Quiet>
  return (
    <div className="grid gap-x-10 gap-y-9 lg:grid-cols-2">
      <Section title="Spend by day"><DayBars data={data} field="spend" name="Spend" format={euros} /></Section>
      <Section title="Bookings by day"><DayBars data={data} field="bookings" name="Bookings" /></Section>
    </div>
  )
}
