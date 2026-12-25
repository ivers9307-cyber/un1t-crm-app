'use client'
// InBodyCharts.jsx — CONSULTATIONS SP1
//
// Lazy-loaded recharts chunk for InBodyProgress. Split into its own
// module (same approach as MembershipFlowsChart.jsx) so recharts
// (~150KB) only ships when a contact has InBody scans to plot — the
// parent dynamic-imports this with { ssr: false }.
//
// Props:
//   series — Array<{ key, label, color, data: [{ x, y }] }> where x is
//            an ISO scanned_at and y the metric value (from scanSeries()).
//            One small line chart is rendered per series that has data.

import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts'
import { chartTheme } from '@/lib/chart-theme'

function tickDate(iso) {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  return d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })
}

export default function InBodyCharts({ series = [] }) {
  const withData = series.filter((s) => Array.isArray(s.data) && s.data.length > 0)

  if (withData.length === 0) {
    return <p className="text-sm text-un1t-subtle">No metric history to chart yet.</p>
  }

  return (
    <div className="space-y-4">
      {withData.map((s) => (
        <div key={s.key}>
          <p className="mb-1 text-sm font-medium text-un1t-subtle">{s.label}</p>
          <div style={{ width: '100%', height: 180 }}>
            <ResponsiveContainer>
              <LineChart data={s.data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
                <CartesianGrid {...chartTheme.grid} />
                <XAxis dataKey="x" tickFormatter={tickDate} {...chartTheme.axis} />
                <YAxis {...chartTheme.axis} width={44} domain={['auto', 'auto']} />
                <Tooltip
                  labelFormatter={tickDate}
                  {...chartTheme.tooltip}
                />
                <Line
                  type="monotone"
                  dataKey="y"
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={chartTheme.line.strokeWidth}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      ))}
    </div>
  )
}
