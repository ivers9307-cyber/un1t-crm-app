// INCPLAN.2 — the debt milestones and the base rise, for a plan whose terms have them (the general
// manager's). Each milestone is a step of a tenth below the opening balance; it counts only once an
// admin confirms it with the three conditions met. The base rise starts the month after it was
// delivered. Figures that could not be read are said so: never "not delivered" or a zero.
import { CheckCircle2, Hourglass, CircleDashed, HelpCircle } from 'lucide-react'
import { euro, dayLabel, monthLabel, nextMonth, NOT_KNOWN } from './format'

const NOT_READ = 'Could not be read just now'
const STEP = 0.1 // shared/incentive-scoring.js DEBT_STEP

function Chip({ Icon, tone, children }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {children}
    </span>
  )
}

const MILESTONE_STATES = {
  confirmed: { Icon: CheckCircle2, tone: 'bg-green-500/10 text-green-700', words: 'Confirmed' },
  reached: { Icon: Hourglass, tone: 'bg-blue-500/10 text-blue-700', words: 'Reached, awaiting confirmation' },
  not_yet: { Icon: CircleDashed, tone: 'bg-gray-500/10 text-gray-700', words: 'Not yet' },
}

function Row({ label, children }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-un1t-subtle">{label}</dt>
      <dd className="mt-0.5 text-sm text-un1t-text">{children}</dd>
    </div>
  )
}

function Debt({ terms, debt }) {
  const count = terms.debt.milestones
  if (!debt || debt.unreadable) {
    return (
      <p className="text-sm text-un1t-subtle">
        <Chip Icon={HelpCircle} tone="bg-gray-500/10 text-gray-700">{NOT_READ}</Chip>
        <span className="ml-2">The debt figures could not be read just now.</span>
      </p>
    )
  }
  const latest = debt.balances?.length ? debt.balances[debt.balances.length - 1] : null
  const confirmed = new Set(debt.confirmed || [])
  const reached = new Set(debt.reached || [])
  const opening = euro(debt.opening)
  return (
    <div className="space-y-3">
      <dl className="grid gap-3 sm:grid-cols-3">
        <Row label="Opening balance">{opening ?? 'Not entered yet'}</Row>
        <Row label="Latest balance">{latest ? `${euro(latest.amount)} on ${dayLabel(latest.day)}` : 'Not entered yet'}</Row>
        <Row label="Earned from milestones">{euro(debt.earned) ?? NOT_KNOWN}</Row>
      </dl>
      <ol className="space-y-1">
        {Array.from({ length: count }, (_, i) => i + 1).map((n) => {
          const state = MILESTONE_STATES[confirmed.has(n) ? 'confirmed' : reached.has(n) ? 'reached' : 'not_yet']
          const bar = typeof debt.opening === 'number' ? euro(debt.opening * (1 - n * STEP)) : null
          return (
            <li key={n} className="flex flex-wrap items-center gap-2 text-sm text-un1t-text">
              <span className="font-medium">Milestone {n}</span>
              <span className="text-un1t-subtle">{bar ? `balance at or below ${bar}` : `${n * 10}% below the opening balance`}</span>
              <Chip Icon={state.Icon} tone={state.tone}>{state.words}</Chip>
            </li>
          )
        })}
      </ol>
      <div className="text-sm text-un1t-text">
        <p>Each milestone is worth {euro(terms.debt.per_milestone) ?? NOT_KNOWN} once confirmed, when all three hold:</p>
        <ul className="mt-1 list-disc pl-5 text-un1t-subtle">
          <li>the accountant confirms the balance</li>
          <li>no new borrowing</li>
          <li>the cash reserve is kept</li>
        </ul>
      </div>
    </div>
  )
}

function BaseRise({ rise, baseRise, inputsUnreadable }) {
  let status
  if (inputsUnreadable) status = <Chip Icon={HelpCircle} tone="bg-gray-500/10 text-gray-700">{NOT_READ}</Chip>
  else if (baseRise?.delivered_on) {
    status = (
      <span className="inline-flex flex-wrap items-center gap-2">
        <Chip Icon={CheckCircle2} tone="bg-green-500/10 text-green-700">Delivered {dayLabel(baseRise.delivered_on)}</Chip>
        <span>The raise starts in {monthLabel(nextMonth(baseRise.delivered_on))}.</span>
      </span>
    )
  } else status = <Chip Icon={CircleDashed} tone="bg-gray-500/10 text-gray-700">Not delivered yet</Chip>
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      <Row label="Base rise condition">{rise.condition}</Row>
      <Row label={`Base rise (${euro(rise.amount) ?? NOT_KNOWN} a month)`}>{status}</Row>
    </dl>
  )
}

/**
 * @param {object} props
 * @param {object} props.terms  the terms in force (debt, base_rise)
 * @param {object|null} props.debt  the detail's debt (null when the terms have none)
 * @param {{ delivered_on: string }|null} props.baseRise  the detail's base_rise
 * @param {boolean} props.inputsUnreadable  read before base_rise: null there may mean "not read"
 */
export default function DebtPanel({ terms, debt, baseRise, inputsUnreadable }) {
  if (!terms?.debt && !terms?.base_rise) return null
  return (
    <section aria-labelledby="debt-heading" className="space-y-4 rounded-xl border border-un1t-border bg-white p-4">
      <h3 id="debt-heading" className="text-sm font-semibold text-un1t-text">
        {terms.debt ? 'Debt milestones and base rise' : 'Base rise'}
      </h3>
      {terms.debt && <Debt terms={terms} debt={debt} />}
      {terms.base_rise && <BaseRise rise={terms.base_rise} baseRise={baseRise} inputsUnreadable={inputsUnreadable} />}
    </section>
  )
}
