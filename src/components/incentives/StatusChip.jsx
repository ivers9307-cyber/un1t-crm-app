import { kpiStatus } from './format'

/** A KPI's status as an icon and words (colour is a hint only). */
export default function StatusChip({ level, passFail = false }) {
  const { words, Icon, tone } = kpiStatus(level, { passFail })
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {words}
    </span>
  )
}
