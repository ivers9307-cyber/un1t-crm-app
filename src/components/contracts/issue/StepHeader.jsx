// Where the person is in the three steps. A phone shows the numbers and the
// name of the current step only.
import { Check } from 'lucide-react'

const STEPS = [
  { n: 1, label: 'People and template' },
  { n: 2, label: 'Details' },
  { n: 3, label: 'Check and issue' },
]

export default function StepHeader({ step }) {
  return (
    <ol aria-label="Steps" className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-un1t-border pb-4 max-md:gap-x-3">
      {STEPS.map(({ n, label }) => {
        const current = step === n
        const done = step > n
        return (
          <li key={n} aria-current={current ? 'step' : undefined} className="flex items-center gap-2 text-sm green:text-[15px]">
            <span
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-semibold ${
                current ? 'bg-un1t-accent text-white' : done ? 'bg-tone-mint text-tone-mint-ink' : 'bg-tone-neutral text-tone-neutral-ink'
              }`}
            >
              {done ? <Check size={16} aria-hidden="true" /> : n}
              {done && <span className="sr-only">{n}, done</span>}
            </span>
            <span className={current ? 'font-semibold text-un1t-text' : 'text-un1t-subtle max-md:sr-only'}>{label}</span>
          </li>
        )
      })}
    </ol>
  )
}
