// ADS-FUNNEL — the /start booking-funnel drop-off panel for /dashboard/ads.
// Shows where visitors fall out of the wizard (landed → entered details → saw
// the times → booked), read from funnel_events. The single
// biggest between-stage drop is marked: the step most worth fixing.
// Presentational only (RSC-compatible, no directive).

import { Section, StepBar, Quiet } from '@/components/dashboard/Report'

export default function AdsFunnelPanel({ funnel }) {
  const stages = funnel?.stages || []
  const total = funnel?.total || 0

  let worstIdx = -1
  let worstDrop = 0
  stages.forEach((s, i) => {
    if (i > 0 && s.dropFromPrev > worstDrop) { worstDrop = s.dropFromPrev; worstIdx = i }
  })

  return (
    <Section title="Booking funnel" hint={`${total.toLocaleString('en-IE')} ${total === 1 ? 'visit' : 'visits'}`}>
      <p className="pt-3 text-sm text-un1t-subtle">Where /start visitors drop off, last 30 days</p>
      {total === 0 ? (
        <Quiet>No funnel data yet. This fills in as ad traffic reaches the /start page.</Quiet>
      ) : (
        <ol className="space-y-4 pt-4">
          {stages.map((s, i) => (
            <li key={s.key}>
              <StepBar
                label={s.label}
                figure={`${s.sessions.toLocaleString('en-IE')} · ${s.pctOfTop}%`}
                percent={Math.max(s.pctOfTop, 1)}
                flagged={i === worstIdx}
              />
              {i > 0 && s.dropFromPrev > 0 && (
                <div className={`mt-1 text-sm ${i === worstIdx ? 'font-medium text-tone-apricot-ink' : 'text-un1t-subtle'}`}>
                  −{s.dropFromPrev}% from previous{i === worstIdx ? ', biggest drop' : ''}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </Section>
  )
}
