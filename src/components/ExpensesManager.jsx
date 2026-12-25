'use client'

// FTE-EXPENSES.1 — role-aware claim list + new-claim wizard.
//
// One component instead of three because the data model + actions
// overlap heavily. ClaimPanel branches on whose claim it is and its
// status to show the right buttons. Mirrors the structure of
// InvoicesManager but lighter — no scheduled-hours snapshots (those
// are contractor-specific). The status badge is the server's honest
// lifecycle label (EXPENSELIFE.1, expenses/claim-words.js).

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Plus, ReceiptText } from 'lucide-react'
import { Button, EmptyState, Loading } from '@/components/ui'
import { chipClasses } from './field-classes'
import { LIST } from './requests/row-styles'
import ClaimRow from './expenses/ClaimRow'
import ClaimPanel from './expenses/ClaimPanel'
import NewClaimModal from './expenses/NewClaimModal'

export default function ExpensesManager({ userId, isFte, isApprover, locations }) {
  const [tab, setTab] = useState(isApprover ? 'submitted' : 'all')
  const [claims, setClaims] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [openId, setOpenId] = useState(null) // the claim in the side panel
  const [showNew, setShowNew] = useState(false)

  async function load() {
    setLoading(true); setError(null)
    try {
      const params = new URLSearchParams()
      if (tab !== 'all') params.set('status', tab)
      const r = await fetch(`/api/expenses?${params}`)
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'Failed to load')
      setClaims(j.data || [])
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps

  const tabs = useMemo(() => {
    if (isApprover && !isFte) {
      return [
        { key: 'submitted', label: 'Awaiting review' },
        { key: 'approved',  label: 'Approved' },
        { key: 'declined',  label: 'Declined' },
        { key: 'all',       label: 'All' },
      ]
    }
    if (isFte && !isApprover) {
      return [
        { key: 'all',       label: 'My claims' },
        { key: 'draft',     label: 'Drafts' },
        { key: 'submitted', label: 'Awaiting review' },
        { key: 'approved',  label: 'Approved' },
      ]
    }
    return [
      { key: 'submitted', label: 'Awaiting review' },
      { key: 'all',       label: 'All' },
      { key: 'approved',  label: 'Approved' },
      { key: 'declined',  label: 'Declined' },
    ]
  }, [isFte, isApprover])

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <button key={t.key} type="button" aria-pressed={tab === t.key} onClick={() => setTab(t.key)} className={chipClasses(tab === t.key)}>
              {t.label}
            </button>
          ))}
        </div>
        {isFte && <Button type="button" icon={Plus} onClick={() => setShowNew(true)}>New claim</Button>}
      </div>

      {loading ? (
        <Loading />
      ) : error ? (
        <div role="alert">
          <EmptyState
            tone="rose"
            icon={<AlertTriangle size={24} />}
            title="The claims did not load"
            description={error}
            action={<Button type="button" variant="secondary" onClick={load}>Try again</Button>}
          />
        </div>
      ) : claims.length === 0 ? (
        <EmptyState icon={<ReceiptText size={24} />} title="No claims in this view." />
      ) : (
        <ul className={LIST}>
          {claims.map((c) => (
            <ClaimRow key={c.id} claim={c} selected={openId === c.id} onOpen={() => setOpenId(c.id)} />
          ))}
        </ul>
      )}

      {openId && <ClaimPanel key={openId} claimId={openId} userId={userId} onClose={() => setOpenId(null)} onChange={load} />}

      {showNew && (
        <NewClaimModal
          locations={locations}
          onClose={() => setShowNew(false)}
          onCreated={(claimId) => { setShowNew(false); setOpenId(claimId); load() }}
        />
      )}
    </div>
  )
}
