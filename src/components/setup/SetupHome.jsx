// The list a new person comes back to: what is done, and one button to the next thing.
import Link from 'next/link'
import { Check, ChevronRight, Clock } from 'lucide-react'
import { formatRecordDay } from '@/lib/record-time'
import SetupSignOut from './SetupSignOut'
import { QUIET, WideLink } from './parts'

// Kept open by SETUP_KEEPS_OPEN in AppShell.jsx.
const OPEN = [['Contracts', '/account/contracts'], ['Time off', '/schedule/time-off'], ['Invoices', '/schedule/invoices'], ['Expenses', '/schedule/expenses'], ['Policies', '/policies']]

const DAY = { weekday: 'long', day: 'numeric', month: 'long' }

function Mark({ state }) {
  if (state === 'done') return <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-un1t-accent text-white"><Check className="h-4 w-4" aria-hidden="true" /></span>
  if (state === 'wait') return <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-tone-neutral text-tone-neutral-ink"><Clock className="h-4 w-4" aria-hidden="true" /></span>
  return <span className="h-7 w-7 shrink-0 rounded-full border-2 border-un1t-muted" />
}

export default function SetupHome({ firstName, setup }) {
  const done = setup.steps.filter((s) => s.state === 'done').length
  const starts = setup.start && setup.start >= setup.today ? ` You start ${setup.start === setup.today ? 'today' : formatRecordDay(setup.start, null, DAY)}.` : ''
  const finish = setup.next && setup.finishBy && setup.finishBy > setup.today ? ` Please finish by ${formatRecordDay(setup.finishBy, null, DAY)}.` : ''
  return (
    <>
      <h1 className="text-[28px] font-bold leading-tight text-un1t-text">{setup.next ? `Hi ${firstName}, finish your setup` : `That’s everything for now, ${firstName}`}</h1>
      <p className="mt-2 text-base text-un1t-subtle">{done} of {setup.steps.length} done.{starts}{finish}</p>
      <ul className="mt-5 divide-y divide-un1t-border rounded-xl border border-un1t-border px-4">
        {setup.steps.map((s) => (
          <li key={s.key}>
            <Link href={s.href} className="flex min-h-[68px] items-center gap-3 py-3">
              <Mark state={s.state} />
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-un1t-text">{s.label}{s.state === 'done' && <span className="sr-only">, done</span>}</span>
                <span className="block text-sm text-un1t-subtle">{s.words}</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-un1t-muted" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      {setup.locked && (
        <div className="mt-4 rounded-xl bg-un1t-surface px-4 pb-2 pt-4">
          <p className="text-sm text-un1t-subtle"><strong className="font-semibold text-un1t-text">Open any time</strong> while you finish the rest</p>
          <ul className="flex flex-wrap gap-x-5">
            {OPEN.map(([label, href]) => <li key={href}><Link href={href} className={`${QUIET} !text-[15px] underline`}>{label}</Link></li>)}
          </ul>
        </div>
      )}
      <div className="mt-6 flex flex-col gap-2">
        {setup.next && <WideLink href={setup.next.href}>Continue: {setup.next.label.toLowerCase()}</WideLink>}
        {/* A full page load, so the staff pages see that setup is done. */}
        {!setup.locked && <a href="/" className={QUIET}>Go to the CRM</a>}
        <SetupSignOut />
      </div>
    </>
  )
}
