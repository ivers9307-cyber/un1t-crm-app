'use client'

import { AlertTriangle, UserX } from 'lucide-react'
import { DAY_LABELS } from './rota-days'
import { FOCUS } from './rota-styles'

const CELL = `flex min-h-[52px] min-w-0 flex-col items-center justify-center rounded-lg text-sm ${FOCUS} `
const look = (on) => (on ? 'bg-un1t-accent font-semibold text-white' : 'text-un1t-subtle hover:bg-un1t-surface')

// The rota on a phone, one day at a time: the week as seven buttons. `before`
// is an optional first choice (the Coaches view's hours).
//   days: [{ date: 'YYYY-MM-DD', spoken: 'Monday 8 March', status, isToday }]
export default function DayStrip({ days, selected, onSelect, before = null }) {
  return (
    <div data-testid="day-strip" role="group" aria-label="Choose a day" className={`mb-3 grid gap-0.5 md:hidden ${before ? 'grid-cols-8' : 'grid-cols-7'}`}>
      {before && (
        <button type="button" aria-pressed={before.on} onClick={before.onClick} className={CELL + look(before.on)}>{before.label}</button>
      )}
      {days.map((day, i) => {
        const on = selected === day.date && !before?.on
        const gap = day.status?.tone === 'empty' || day.status?.tone === 'short' ? day.status : null
        const Icon = gap?.tone === 'empty' ? UserX : AlertTriangle
        return (
          <button
            key={day.date}
            type="button"
            aria-pressed={on}
            aria-current={day.isToday ? 'date' : undefined}
            aria-label={`Show ${day.spoken}${gap ? `. ${gap.srLabel}` : ''}`}
            onClick={() => onSelect(day.date)}
            className={CELL + look(on)}
          >
            <span className="text-xs">{DAY_LABELS[i]}</span>
            <span className={`tabular-nums ${on ? '' : 'font-semibold text-un1t-text'} ${day.isToday ? 'underline underline-offset-2' : ''}`}>{Number(day.date.slice(8, 10))}</span>
            {gap && <Icon size={13} aria-hidden="true" className={on ? '' : gap.tone === 'empty' ? 'text-tone-rose-ink' : 'text-tone-apricot-ink'} />}
          </button>
        )
      })}
    </div>
  )
}
