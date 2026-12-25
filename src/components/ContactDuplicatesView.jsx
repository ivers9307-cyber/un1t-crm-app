'use client'
// ContactDuplicatesView.jsx — PERSON-LINK.2
//
// Review queue for pending duplicate contact suggestions.
//
// Props:
//   suggestions  — person_link_suggestions rows (status='pending') with
//                  contact_a and contact_b embeds (disambiguated FK)
//   locationId   — active location id
//
// Features:
//   • "Scan for duplicates" → POST /api/contacts/duplicates/detect (dry-run)
//     Shows returned counts; a second "Apply" button commits.
//   • Pending suggestions table: contacts side-by-side, confidence chip,
//     reason, per-row Confirm / Dismiss actions.
//   • Per-row busy state and inline error.
//   • Empty state when queue is clear.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ScanLine, Users2, AlertCircle } from 'lucide-react'
import { Button, EmptyState, Tag } from '@/components/ui'
import { accountStatusLabel, accountStatusTone, initials } from '@/lib/person-view'

// ─── Confidence chip ───────────────────────────────────────────────────────────

const CONFIDENCE_TONES = { high: 'mint', medium: 'apricot', low: 'neutral' }

function ConfidenceChip({ confidence }) {
  const label = confidence ? confidence.charAt(0).toUpperCase() + confidence.slice(1) : '—'
  return <Tag tone={CONFIDENCE_TONES[confidence]}>{label}</Tag>
}

// ─── Contact mini-card ─────────────────────────────────────────────────────────

function ContactMini({ contact }) {
  if (!contact) {
    return <span className="text-sm text-un1t-subtle">Unknown contact</span>
  }
  const abbr = initials(contact.name)
  const label = accountStatusLabel(contact.glofox_membership_status)
  const tone = accountStatusTone(contact.glofox_membership_status)

  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <div
        aria-hidden="true"
        className="flex-none h-8 w-8 rounded-full bg-un1t-control flex items-center justify-center text-xs font-semibold text-un1t-text"
      >
        {abbr}
      </div>
      <div className="min-w-0">
        <p className="truncate font-semibold text-un1t-text">{contact.name || '—'}</p>
        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
          {contact.glofox_membership_status && (
            <span className={`rounded-[7px] px-1.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>
          )}
          {contact.email && (
            <span className="truncate text-sm text-un1t-subtle">{contact.email}</span>
          )}
          {!contact.email && contact.phone && (
            <span className="text-sm text-un1t-subtle">{contact.phone}</span>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Suggestion row ────────────────────────────────────────────────────────────

function SuggestionRow({ suggestion, onAction }) {
  const [busy, setBusy] = useState(null) // 'linked' | 'dismissed'
  const [error, setError] = useState(null)

  async function handleAction(status) {
    setBusy(status)
    setError(null)
    try {
      const res = await fetch(`/api/contacts/duplicates/${suggestion.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const json = await res.json()
      if (!res.ok || json.success === false) {
        setError(json.error || `Failed (${res.status})`)
      } else {
        onAction()
      }
    } catch (e) {
      setError(e?.message || 'Network error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="border-t border-un1t-border py-4">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        {/* Contact A */}
        <div className="flex-1 min-w-0">
          <ContactMini contact={suggestion.contact_a} />
        </div>

        {/* Divider */}
        <div className="hidden flex-none items-center justify-center sm:flex">
          <Users2 size={16} className="text-un1t-muted" aria-hidden="true" />
        </div>

        {/* Contact B */}
        <div className="flex-1 min-w-0">
          <ContactMini contact={suggestion.contact_b} />
        </div>

        {/* Meta */}
        <div className="flex flex-none flex-wrap items-center gap-1.5 sm:min-w-[120px] sm:flex-col sm:items-end">
          <ConfidenceChip confidence={suggestion.confidence} />
          {suggestion.reason && (
            <span className="truncate text-sm text-un1t-subtle sm:max-w-[160px] sm:text-right" title={suggestion.reason}>
              {suggestion.reason}
            </span>
          )}
        </div>

        {/* Actions */}
        <div className="flex-none flex gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={busy === 'linked'}
            disabled={!!busy}
            onClick={() => handleAction('linked')}
          >
            Confirm
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={busy === 'dismissed'}
            disabled={!!busy}
            onClick={() => handleAction('dismissed')}
          >
            Dismiss
          </Button>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-2 flex items-center gap-1.5 text-sm font-medium text-un1t-danger">
          <AlertCircle size={14} className="shrink-0" />
          {error}
        </p>
      )}
    </div>
  )
}

// ─── Main component ────────────────────────────────────────────────────────────

export default function ContactDuplicatesView({ suggestions, locationId }) {
  const router = useRouter()

  // Scan state
  const [scanResult, setScanResult] = useState(null) // dry-run counts
  const [scanBusy, setScanBusy] = useState(false)
  const [scanError, setScanError] = useState(null)
  const [applyBusy, setApplyBusy] = useState(false)
  const [applyResult, setApplyResult] = useState(null)

  async function handleScan() {
    setScanBusy(true)
    setScanError(null)
    setScanResult(null)
    setApplyResult(null)
    try {
      const res = await fetch('/api/contacts/duplicates/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId }),
      })
      const json = await res.json()
      if (!res.ok || json.success === false) {
        setScanError(json.error || `Scan failed (${res.status})`)
      } else {
        setScanResult(json.data)
      }
    } catch (e) {
      setScanError(e?.message || 'Network error')
    } finally {
      setScanBusy(false)
    }
  }

  async function handleApply() {
    setApplyBusy(true)
    setScanError(null)
    try {
      const res = await fetch('/api/contacts/duplicates/detect?commit=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId }),
      })
      const json = await res.json()
      if (!res.ok || json.success === false) {
        setScanError(json.error || `Apply failed (${res.status})`)
      } else {
        setApplyResult(json.data)
        setScanResult(null)
        router.refresh()
      }
    } catch (e) {
      setScanError(e?.message || 'Network error')
    } finally {
      setApplyBusy(false)
    }
  }

  function handleRowAction() {
    router.refresh()
  }

  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-lg font-bold text-un1t-text">Duplicate contacts</h2>
        <p className="mt-1 text-sm text-un1t-subtle">
          Review suggested duplicate contacts and confirm or dismiss each pair.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-un1t-surface p-4 green:rounded-[16px]">
          <div className="min-w-0 flex-[1_1_240px]">
            <p className="text-sm font-semibold text-un1t-text">Scan for new duplicates</p>
            <p className="mt-0.5 text-sm text-un1t-subtle">
              Detects new potential duplicates by phone number and name similarity.
            </p>
          </div>
          <Button variant="secondary" icon={ScanLine} loading={scanBusy} onClick={handleScan}>Scan</Button>

          {/* Dry-run results */}
          {scanResult && !applyResult && (
            <div className="w-full space-y-3 border-t border-un1t-border pt-3 text-sm">
              <p className="font-semibold text-un1t-text">Scan results</p>
              <ul className="space-y-0.5 text-un1t-subtle">
                <li>
                  <strong className="text-un1t-text">{scanResult.counts?.high ?? 0} high-confidence</strong>: will auto-link on apply
                </li>
                <li>
                  <strong className="text-un1t-text">{scanResult.counts?.medium ?? 0} medium</strong>{' '}
                  + <strong className="text-un1t-text">{scanResult.counts?.low ?? 0} low</strong>: added to review queue
                </li>
              </ul>
              <Button loading={applyBusy} onClick={handleApply}>Apply</Button>
            </div>
          )}

          {/* Apply result */}
          {applyResult && (
            <p role="status" className="w-full text-sm font-medium text-tone-mint-ink">
              Done. {applyResult.autoLinked ?? 0} auto-linked,{' '}
              {(applyResult.counts?.medium ?? 0) + (applyResult.counts?.low ?? 0)} added to review queue.
            </p>
          )}

          {scanError && (
            <p role="alert" className="flex w-full items-center gap-1.5 text-sm font-medium text-un1t-danger">
              <AlertCircle size={14} className="shrink-0" aria-hidden="true" />
              {scanError}
            </p>
          )}
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-bold text-un1t-text">Review queue ({suggestions.length})</h2>
        {suggestions.length === 0 ? (
          <EmptyState
            padding="md"
            className="border-t border-un1t-border"
            icon={<Users2 size={28} aria-hidden="true" />}
            title="Queue is clear"
            description="No pending duplicate suggestions. Run a scan to find new ones."
          />
        ) : suggestions.map((s) => (
          <SuggestionRow key={s.id} suggestion={s} onAction={handleRowAction} />
        ))}
      </section>
    </div>
  )
}
