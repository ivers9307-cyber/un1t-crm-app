'use client'

import { AlertTriangle } from 'lucide-react'

// ROSTER-FIX.6c — hours only, from /api/schedule/week-cost: rates never leave
// the server. Shown only to those who may see contracted hours here.
export default function WeeklyHoursNotice({ weekCost, weekLabel }) {
  const overOrAt = (weekCost?.coaches || []).filter((c) => c.status !== 'under')
  if (overOrAt.length === 0) return null

  return (
    <section className="mb-4 rounded-xl bg-tone-apricot px-4 py-3 text-sm">
      <h3 className="mb-1.5 flex items-center gap-2 font-semibold text-tone-apricot-ink">
        <AlertTriangle size={18} aria-hidden="true" /> Weekly hours notice
      </h3>
      <ul className="grid gap-x-8 gap-y-1 md:grid-cols-2 lg:grid-cols-3">
        {overOrAt.map((c) => (
          <li key={c.profile_id} className="text-un1t-text">
            <span className="font-semibold">{c.full_name}</span>{' '}
            <span className="tabular-nums">{c.allocated_hours.toFixed(1)}h / {c.contracted_hours}h</span>
            {c.over_threshold && (
              <span className="ml-1.5 font-semibold tabular-nums text-tone-apricot-ink">
                +{c.overtime_hours.toFixed(1)}h OT
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-un1t-text">
        FTE staff scheduled at or above their contracted hours for {weekLabel}.
      </p>
    </section>
  )
}
