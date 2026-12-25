// RCOV.P2 — the /accounting hub's tab shell. Visited panels stay
// mounted (hidden, not unmounted) so switching tabs doesn't refetch.
'use client'

import { useState } from 'react'
import { tabClasses } from '@/components/ui'
import CoverageBoard from '@/components/accounting/CoverageBoard'
import PayablesPanel from '@/components/accounting/PayablesPanel'
import ExceptionsPanel from '@/components/accounting/ExceptionsPanel'
import RunsHealthPanel from '@/components/accounting/RunsHealthPanel'

const TABS = [
  { id: 'coverage', label: 'Receipts' },
  { id: 'payables', label: 'Bills to pay' },
  { id: 'exceptions', label: 'Exceptions' },
  { id: 'health', label: 'Runs and health' },
]

export default function AccountingTabs({ locationName }) {
  const [active, setActive] = useState('coverage')
  const [visited, setVisited] = useState({ coverage: true })

  const open = (id) => {
    setActive(id)
    setVisited((v) => ({ ...v, [id]: true }))
  }

  return (
    <div className="space-y-4">
      {/* Panels, not pages, so these are buttons in the Tabs style: Tabs
          itself draws links. */}
      <div role="group" aria-label="Accounting sections" className="flex max-w-3xl flex-wrap rounded-xl border border-un1t-border bg-un1t-surface p-1 green:-ml-3 green:max-w-none green:gap-1 green:rounded-none green:border-0 green:bg-transparent green:p-0">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => open(t.id)}
            aria-pressed={active === t.id}
            className={tabClasses({ active: active === t.id })}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={active === 'coverage' ? '' : 'hidden'}>
        {visited.coverage ? <CoverageBoard locationName={locationName} /> : null}
      </div>
      <div className={active === 'payables' ? '' : 'hidden'}>
        {visited.payables ? <PayablesPanel /> : null}
      </div>
      <div className={active === 'exceptions' ? '' : 'hidden'}>
        {visited.exceptions ? <ExceptionsPanel /> : null}
      </div>
      <div className={active === 'health' ? '' : 'hidden'}>
        {visited.health ? <RunsHealthPanel /> : null}
      </div>
    </div>
  )
}
