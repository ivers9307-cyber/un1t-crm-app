import { Stat } from '@/components/ui'

// The viewer's holiday allowance. `compact` is the approver's secondary
// section. A contractor has none (LEAVE.3), so nothing renders.
export default function AllowanceSummary({ allowance, compact = false }) {
  if (!allowance || allowance.not_applicable) return null
  const figures = [
    { label: 'Total allowance', value: allowance.total_days },
    { label: 'Used', value: allowance.used_days },
    { label: 'Carried over', value: allowance.carried_over },
    { label: 'Remaining', value: allowance.remaining },
  ]
  // LIEU.1 — the year's time in lieu (staff_lieu_credits), a separate line in
  // HOURS: Sunday work banks time and a third, a public holiday worked banks
  // base time, a manager records what is taken. Absent when the ledger could
  // not be read (the route omits it), so nothing reads as "0 banked".
  const lieu = allowance.lieu
  return (
    <div className={`rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 ${compact ? '' : 'mb-6'}`}>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {figures.map((f) => (
          <Stat
            key={f.label}
            label={f.label}
            value={f.value == null ? null : <>{f.value} <span className="text-sm font-normal text-un1t-subtle">days</span></>}
          />
        ))}
      </div>
      {lieu && (
        <div className="mt-4 border-t border-un1t-border pt-3 text-sm text-un1t-text" data-testid="lieu-line">
          <span className="font-semibold">Lieu {lieu.year}:</span>{' '}
          <span className="font-semibold">{lieu.balance_hours} hours banked</span>
          <span className="block text-un1t-subtle">{lieu.credited_hours}h credited · {lieu.taken_hours}h taken · Sunday work at time and a third, public holidays at base time</span>
        </div>
      )}
    </div>
  )
}
