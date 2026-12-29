'use client'

// APPROVALSQ.4 — a contractor invoice decided on /approvals. The roster-versus-
// invoice check is loaded on mount (GET /api/invoices/[id], the same read the
// invoice panel uses) and shown on the card; Approve stays disabled until it has
// loaded. If the check cannot be loaded Approve stays disabled and Retry reloads
// it. The approve route itself refuses with a 503 when the roster cannot be
// read; that text is shown like any other failure.
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui'
import { rosterComparisonSummary } from '@shared/contractor-invoice-review'
import { startingRejectReason } from '@/lib/contractor-invoice-words'
import { loadInvoiceRosterCheck } from '@/lib/approvals/team-actions'
import { RosterCheckNotes } from '../RosterCheckNotes'
import { CARD_NOTE } from './card-styles'
import TeamDecideCard from './TeamDecideCard'

export default function ContractorInvoiceCard({ item, ...rest }) {
  const [check, setCheck] = useState({ state: 'loading', data: null })

  const load = useCallback(async () => {
    setCheck({ state: 'loading', data: null })
    try {
      const r = await loadInvoiceRosterCheck({ id: item.id, studioId: item.studioId })
      // An answer that says the roster was unavailable and carries no stored
      // comparison has nothing to judge the invoice by: same as a failed load.
      const unusable = !r?.ok || !r.data || (r.data.roster_unavailable && !r.data.review_comparison)
      setCheck(unusable ? { state: 'failed', data: null } : { state: 'ready', data: r.data })
    } catch {
      setCheck({ state: 'failed', data: null })
    }
  }, [item.id, item.studioId])

  useEffect(() => { load() }, [load])

  const comparison = check.data?.review_comparison?.primary?.comparison
  const extra = (
    <div className="space-y-2">
      {check.state === 'ready' && comparison && (
        <div className={comparison.verdict === 'matches' ? CARD_NOTE.ok : CARD_NOTE.warn}>
          Roster check: {rosterComparisonSummary(comparison)}
        </div>
      )}
      {check.state === 'ready' && check.data.rate_note && <div className={CARD_NOTE.warn}>{check.data.rate_note}</div>}
      {check.state === 'ready' && <RosterCheckNotes data={check.data} />}
      {check.state === 'failed' && (
        <div role="alert" className={`${CARD_NOTE.bad} flex flex-wrap items-center gap-3`}>
          <span>The roster check could not be loaded.</span>
          <Button type="button" size="sm" variant="secondary" onClick={load} className="max-md:min-h-[44px]">Retry</Button>
        </div>
      )}
    </div>
  )

  return (
    <TeamDecideCard
      item={item}
      providerKey="contractor_invoices"
      {...rest}
      extra={extra}
      startingReason={startingRejectReason(comparison)}
      approveDisabledReason={check.state === 'ready' ? undefined : (check.state === 'loading' ? 'Checking the roster…' : 'Approve is off until the roster check loads.')}
    />
  )
}
