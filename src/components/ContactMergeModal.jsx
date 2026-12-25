'use client'

// ContactMergeModal — two-step merge UI.
//
// Step 1: pick which of the two contacts is the survivor. Side-by-
//         side preview shows what each contact has so the operator
//         can choose intelligently. Clicking "Make survivor" on
//         either side flips the choice.
// Step 2: confirm. Shows the merged-fields preview (survivor wins,
//         loser fills empty) + a count of dependent rows that will
//         fold across. Operator types the loser's name to confirm.
//
// Owner-only behaviour gated server-side. The button that opens
// this modal is also gated, so non-owners shouldn't reach this UI.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { GitMerge, AlertTriangle, ArrowRight } from 'lucide-react'
import { Button, Loading, Modal, Tag } from '@/components/ui'
import { INPUT } from './field-classes'

// MERGEPREV.1 — the preview now calls the SAME function the merge does.
//
// It used to keep a local copy that claimed to mirror pickMergedFields and had
// drifted in both directions:
//   • it previewed `pipeline_stage_slug`, which the merge does not and cannot
//     merge — see the Stage note in the confirm step below; and
//   • it omitted first_name, last_name, trial_credits_remaining,
//     lead_created_at and last_emailed_at, five fields the merge DOES write,
//     so the operator confirmed a change they were never shown.
//
// A second copy of a rule is a copy that drifts, and this one drifted silently
// because nothing compared them. Importing is safe from a client component:
// contact-merge.js pulls in nothing but ./log, which is console-only, and
// pickMergedFields is pure (it takes the two rows, touches no database).
import { pickMergedFields } from '@/lib/contact-merge'

// Field → operator-facing label for the "After merge" list. NOT a whitelist:
// the rows are generated from whatever pickMergedFields actually returns, so a
// field added to the merge shows up here on its own, humanised, rather than
// silently going unmentioned the way five of them already had.
const MERGED_FIELD_LABELS = Object.freeze({
  name: 'Name',
  first_name: 'First name',
  last_name: 'Last name',
  email: 'Email',
  phone: 'Phone',
  label: 'Label',
  glofox_member_id: 'Glofox member ID',
  trial_credits_remaining: 'Trial credits',
  lead_source: 'Source',
  lead_created_at: 'Lead created',
  last_emailed_at: 'Last emailed',
})

const humaniseField = (f) => f.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

export default function ContactMergeModal({ contactIds, contacts, onClose }) {
  const router = useRouter()
  const [survivorId, setSurvivorId] = useState(contactIds[0])
  const [confirmName, setConfirmName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [stage, setStage] = useState('pick') // 'pick' | 'confirm'

  // Impact counts for the loser (what will fold across). Lazy-load
  // when the operator hits "Continue".
  const [impact, setImpact] = useState(null)
  const [impactErr, setImpactErr] = useState(null)
  const [loadingImpact, setLoadingImpact] = useState(false)

  const survivor = contacts.find(c => c.id === survivorId)
  const loser = contacts.find(c => c.id !== survivorId)
  const merged = survivor && loser ? pickMergedFields(survivor, loser) : null
  const expected = (loser?.first_name || loser?.name?.split(' ')[0] || loser?.email || '').trim()

  useEffect(() => {
    if (stage !== 'confirm' || !loser) return
    let cancelled = false
    async function load() {
      setLoadingImpact(true)
      setImpactErr(null)
      try {
        const r = await fetch(`/api/contacts/${loser.id}/impact`, { cache: 'no-store' })
        const j = await r.json()
        if (cancelled) return
        if (!r.ok || j.success === false) {
          setImpactErr(j.error || `Failed to load impact (${r.status})`)
        } else {
          setImpact(j.data)
        }
      } catch (e) {
        if (!cancelled) setImpactErr(e.message || 'Network error')
      } finally {
        if (!cancelled) setLoadingImpact(false)
      }
    }
    load()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, loser?.id])

  async function doMerge() {
    setSubmitting(true)
    setError(null)
    try {
      const r = await fetch('/api/contacts/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ survivor_id: survivorId, loser_id: loser.id }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Merge failed (${r.status})`)
        setSubmitting(false)
        return
      }
      // Success — bounce to the survivor's profile so the operator
      // can verify the result.
      router.push(`/contacts/${survivorId}`)
      router.refresh()
    } catch (e) {
      setError(e.message || 'Network error')
      setSubmitting(false)
    }
  }

  if (!survivor || !loser) return null

  return (
    <Modal
      open
      onClose={() => !submitting && onClose()}
      title="Merge contacts"
      size="lg"
      footer={stage === 'pick' ? (
        <Button onClick={() => setStage('confirm')}>Continue <ArrowRight size={16} aria-hidden="true" /></Button>
      ) : (
        <>
          <Button variant="secondary" onClick={() => setStage('pick')} disabled={submitting}>Back</Button>
          <Button variant="danger" icon={GitMerge} onClick={doMerge} loading={submitting} disabled={confirmName.trim() !== expected}>
            {submitting ? 'Merging…' : 'Merge'}
          </Button>
        </>
      )}
    >
      {stage === 'pick' && (
        <>
          <p className="mb-3 text-sm text-un1t-subtle">
            Pick which contact survives. The other will be deleted and its history folds across.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {contactIds.map((id) => {
              const c = contacts.find(x => x.id === id)
              if (!c) return null
              const chosen = id === survivorId
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => setSurvivorId(id)}
                  className={`rounded-xl border-2 p-3 text-left transition-colors ${
                    chosen ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border hover:border-un1t-muted'
                  }`}
                >
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words font-semibold text-un1t-text">{c.name || c.email || '(no name)'}</span>
                    {chosen && <Tag tone="mint">Survivor</Tag>}
                  </div>
                  <ul className="space-y-0.5 break-words text-sm text-un1t-subtle">
                    <li>{c.email || 'no email'}</li>
                    <li>{c.phone || 'no phone'}</li>
                    <li>Stage: {c.pipeline_stage_slug || 'none'}</li>
                    <li>Source: {c.lead_source || 'none'}</li>
                    <li>Created: {c.created_at ? new Date(c.created_at).toLocaleDateString() : '—'}</li>
                  </ul>
                </button>
              )
            })}
          </div>
        </>
      )}

      {stage === 'confirm' && (
        <div className="space-y-4">
          <div>
            <h3 className="mb-1.5 text-sm font-semibold text-un1t-text">After merge</h3>
            {/* MERGEPREV.1 — rows come from pickMergedFields' own output, so
                every field the merge writes is shown and none that it does
                not write can appear. Fields empty on both sides are skipped:
                there is nothing to say about them. */}
            <ul className="space-y-1 text-sm text-un1t-text">
              {Object.entries(merged)
                .filter(([, v]) => v !== null && v !== undefined && v !== '')
                .map(([field, value]) => (
                  <li key={field}>
                    <span className="text-un1t-subtle">{MERGED_FIELD_LABELS[field] || humaniseField(field)}:</span>{' '}
                    {String(value)}
                  </li>
                ))}
            </ul>
            {/* MERGEPREV.1 — Stage used to be listed above as a merged value.
                It is not one. contacts.pipeline_stage_slug is denormalised and
                owned entirely by sync_contacts_pipeline_stage_slug_trigger
                (mig 155), which recomputes it as the stage of the contact's
                MOST RECENTLY CREATED OPEN DEAL. The merge re-points the
                loser's deals onto the survivor, so the trigger then re-runs
                across the combined set — and the newest open deal is often the
                loser's, which is the OPPOSITE of the "survivor wins unless
                empty" rule the list above states. Predicting it here would
                mean re-implementing the trigger in the browser, so the honest
                thing is to say what decides it. (Checked 2026-08-12: 0 of
                8,580 contacts have a slug that disagrees with the trigger, so
                the column really is fully derived, never operator-set.) */}
            {/* MERGEPREV.1 — the rows above are computed from the columns the
                contacts LIST loaded (CONTACT_LIST_FIELDS, narrowed by PERF.2),
                which is fewer than the eleven pickMergedFields writes. That is
                a display gap, not a correctness one: the client posts two ids
                and mergeContacts re-reads both rows with select('*') on the
                server, so the merge itself always sees every column. The note
                below states the rule that covers the fields not listed. */}
            <p className="mt-2 text-sm text-un1t-subtle">
              Tags from both contacts will union. Any field that&apos;s empty on the survivor is filled from the
              loser, including fields not listed above.
            </p>
            <p className="mt-1 text-sm text-un1t-subtle">
              Stage is not merged. It is recalculated after the merge from the combined deals (the most recent
              open deal wins), so it may end up as either contact&apos;s current stage.
            </p>
          </div>

          {loadingImpact && <Loading inline size="sm" label="Calculating what folds across…" />}
          {impactErr && <p className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">{impactErr}</p>}
          {/* IMPACTCAT.1 — the fold-across list is derived from the FK
              catalog; say so when that derivation could not run. */}
          {impact?.partial && (
            <p className="rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
              Some dependent records could not be counted, so this list may be incomplete.
            </p>
          )}
          {impact && (impact.cascade_on_delete?.length > 0 || impact.keep_on_delete?.length > 0 || impact.block_delete?.length > 0 || impact.redact_on_delete?.length > 0) && (
            <div className="border-t border-un1t-border pt-3">
              <h3 className="mb-1.5 text-sm font-semibold text-un1t-text">Folding across from {loser.name || loser.email}</h3>
              <ul className="space-y-0.5 text-sm text-un1t-subtle">
                {[...(impact.block_delete || []), ...(impact.cascade_on_delete || []), ...(impact.redact_on_delete || []), ...(impact.keep_on_delete || [])].map(t => (
                  <li key={`${t.table}.${t.column}`}>{t.count} {t.label}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="flex items-start gap-2 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span><strong>{loser.name || loser.email}</strong> will be deleted after the merge. This is irreversible.</span>
          </p>

          <div>
            <label htmlFor="merge-confirm" className="mb-1.5 block text-sm text-un1t-text">
              Type <strong>{expected}</strong> to confirm:
            </label>
            <input
              id="merge-confirm"
              type="text"
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              disabled={submitting}
              className={`${INPUT} w-full`}
            />
          </div>
          {error && <p role="alert" className="text-sm font-medium text-un1t-danger">{error}</p>}
        </div>
      )}
    </Modal>
  )
}
