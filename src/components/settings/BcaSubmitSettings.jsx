'use client'

// Per-location BCA Submit configuration editor.
// Master-only. Rendered by BcaIntegrationTab, hosted in the Integrations
// hub's Manage drawer (/settings/integrations-hub?manage=bca&location=<id>,
// INTEGONE.1).
//
// Edits: send-from address, send-to address, subject template, body
// template, the 10 doc slot labels. Slugs (doc_01..doc_10) are stable
// — operator never edits them, but they're displayed as small badges
// so renames / reorders in the UI are unambiguous about which slot is
// which.
//
// Saves via PUT /api/locations/[id]/bca-config which runs the same
// validateBcaConfig() this component does, so a payload that passes
// client-side always passes server-side too.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { useAsk } from '@/components/use-ask'
import { TEXT_LINK } from '@/components/field-classes'
import { Box, CODE, ErrorNote, FULL, Group, noAnswer, SavedNote, SaveRow, TOUCH } from './integrations/parts'
import {
  validateBcaConfig,
  DEFAULT_BCA_CONFIG,
  DEFAULT_BCA_DOCUMENTS,
  BCA_MERGE_TAGS,
  MIN_BCA_DOCUMENTS,
  MAX_BCA_DOCUMENTS,
  nextBcaSlotSlug,
} from '@/lib/bca'

export default function BcaSubmitSettings({ location, initialConfig, sampleCar }) {
  const router = useRouter()
  const [config, setConfig] = useState(initialConfig)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [fieldErrors, setFieldErrors] = useState({})
  const [savedAt, setSavedAt] = useState(null)
  const [showPreview, setShowPreview] = useState(true)
  const [ask, askDialog] = useAsk()

  function update(patch) {
    setConfig(c => ({ ...c, ...patch }))
    // Clear field errors as soon as the operator touches anything.
    if (Object.keys(fieldErrors).length) setFieldErrors({})
  }
  function updateDoc(i, patch) {
    setConfig(c => ({
      ...c,
      documents: c.documents.map((d, idx) => idx === i ? { ...d, ...patch } : d),
    }))
    if (fieldErrors.documents) setFieldErrors(fe => ({ ...fe, documents: undefined }))
  }
  function resetDoc(i) {
    // For positions beyond the default-10, fall back to a generic
    // "Document N (placeholder)" label.
    const fallback = DEFAULT_BCA_CONFIG.documents[i]?.label || `Document ${i + 1} (placeholder)`
    updateDoc(i, { label: fallback })
  }
  function addDoc() {
    setConfig(c => {
      if (c.documents.length >= MAX_BCA_DOCUMENTS) return c
      const slug = nextBcaSlotSlug(c.documents)
      if (!slug) return c
      // Default label numbered by the new slot's position, not its
      // slug — operator-friendly when there are gaps in the slug
      // sequence ("Document 4" reads better than the slug suggests).
      const label = `Document ${c.documents.length + 1} (placeholder)`
      return { ...c, documents: [...c.documents, { slug, label }] }
    })
    if (fieldErrors.documents) setFieldErrors(fe => ({ ...fe, documents: undefined }))
  }
  async function removeDoc(i) {
    if (config.documents.length <= MIN_BCA_DOCUMENTS) return
    const doc = config.documents[i]
    if (!(await ask({
      title: `Remove slot ${i + 1} (${doc.label})?`,
      body: `If any file is currently staged in this slot on a car, it'll stay in storage but won't be visible — re-adding the slot later (same slug ${doc.slug.toUpperCase()}) brings it back.`,
      confirmLabel: 'Remove slot',
      danger: true,
    }))) return
    setConfig(c => ({ ...c, documents: c.documents.filter((_, idx) => idx !== i) }))
    if (fieldErrors.documents) setFieldErrors(fe => ({ ...fe, documents: undefined }))
  }

  async function save() {
    setBusy(true); setError(null); setFieldErrors({}); setSavedAt(null)
    // Run the same validator the server runs, locally first, for
    // immediate field-level feedback.
    const v = validateBcaConfig(config)
    if (!v.ok) {
      setFieldErrors(v.errors)
      setError('Please fix the highlighted fields.')
      setBusy(false)
      return
    }
    try {
      const r = await fetch(`/api/locations/${location.id}/bca-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(v.value),
      }).catch(noAnswer())
      const j = await r.json()
      if (!r.ok || j.success === false) {
        if (j.errors) setFieldErrors(j.errors)
        setError(j.error || `Save failed (${r.status})`)
        setBusy(false)
        return
      }
      setConfig(j.data.config)
      setSavedAt(new Date())
      router.refresh()
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  // Render-time merge preview for subject + body. Uses a sample car
  // (most recent pending at this location, server-passed) or fallback
  // synthetic values if no real one exists yet.
  const previewCar = sampleCar || {
    uk_reg: 'AB12 XYZ', irish_reg: '241-D-12345', vin: 'WBA1234567890',
    make: 'Tesla', model: 'Model 3', vehicle_year: 2023,
    buyer_name: 'Sample Buyer', buyer_email: 'buyer@example.com',
    xero_invoice_number: 'INV-0042',
  }
  const renderedSubject = renderPreview(config.subject_template, previewCar)
  const renderedBody = renderPreview(config.body_template, previewCar)

  return (
    <div className="space-y-5">
      <Group
        first
        title="Email"
        hint={(
          <>
            The send-from address must be approved in Postmark on this account. Add it under{' '}
            <a href="https://account.postmarkapp.com/signature_domains" target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
              Postmark → Sender Signatures
            </a>{' '}
            first, or the pack will be refused when you submit it.
          </>
        )}
      >
        <Box
          type="email"
          label="Send from"
          hint="Branded address like vat-claims@ccfautos.com. Must be approved in Postmark."
          error={fieldErrors.send_from}
          value={config.send_from}
          onChange={e => update({ send_from: e.target.value })}
          placeholder="vat-claims@ccfautos.com"
        />
        <Box
          type="email"
          label="Send to (BCA recipient)"
          hint="BCA's claims address. Confirm with the operator before saving."
          error={fieldErrors.send_to}
          value={config.send_to}
          onChange={e => update({ send_to: e.target.value })}
          placeholder="vatclaims@bca.example"
        />
        <Box
          type="email"
          label="CC (optional)"
          hint="Use this when the send-from address only sends and has no inbox. The copy goes to a mailbox you read, so you can confirm BCA received the pack. Leave blank for no CC."
          error={fieldErrors.cc}
          value={config.cc || ''}
          onChange={e => update({ cc: e.target.value })}
          placeholder="ops@ccfautos.com"
        />
        <Box
          label="Subject template"
          hint={<>You can use: {BCA_MERGE_TAGS.map(t => <code key={t} className={`${CODE} mr-1 inline-block`}>{'{{'}{t}{'}}'}</code>)}</>}
          error={fieldErrors.subject_template}
          mono
          value={config.subject_template}
          onChange={e => update({ subject_template: e.target.value })}
          placeholder={DEFAULT_BCA_CONFIG.subject_template}
        />
        <Box
          as="textarea"
          label="Body template"
          hint="Plain text. The same tags work here as in the subject."
          error={fieldErrors.body_template}
          mono
          rows={8}
          value={config.body_template}
          onChange={e => update({ body_template: e.target.value })}
          placeholder={DEFAULT_BCA_CONFIG.body_template}
        />

        <Button variant="ghost" size="sm" aria-expanded={showPreview} onClick={() => setShowPreview(p => !p)} className={TOUCH}>
          <ChevronDown size={16} aria-hidden="true" className={`transition-transform ${showPreview ? '' : '-rotate-90'}`} />
          {showPreview ? 'Hide' : 'Show'} preview with sample car
        </Button>
        {showPreview && (
          <div className="space-y-3 rounded-lg bg-un1t-control p-3 text-sm">
            <div>
              <p className="text-un1t-subtle">Subject</p>
              <p className="break-words font-mono text-un1t-text">{renderedSubject}</p>
            </div>
            <div>
              <p className="text-un1t-subtle">Body</p>
              <pre className="whitespace-pre-wrap break-words font-mono text-un1t-text">{renderedBody}</pre>
            </div>
            <p className="text-un1t-subtle">
              Preview uses {sampleCar ? 'the most recent pending car at this location' : 'made-up sample values'}.
            </p>
          </div>
        )}
      </Group>

      <Group
        title="Document slots"
        hint={(
          <>
            The documents BCA requires for the UK VAT claim. Edit labels to match BCA&apos;s checklist;
            add or remove slots if their requirements change. Slot keys (DOC_01…) never change when you rename a slot, and
            a removed slot added again later keeps the same key.
            Currently {config.documents.length} slot{config.documents.length === 1 ? '' : 's'}
            {' '}(min {MIN_BCA_DOCUMENTS}, max {MAX_BCA_DOCUMENTS}).
          </>
        )}
      >
        <ErrorNote>{fieldErrors.documents}</ErrorNote>
        <ul className="space-y-2">
          {config.documents.map((d, i) => (
            <li key={d.slug} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="w-14 shrink-0 font-mono text-xs text-un1t-subtle">{d.slug.toUpperCase()}</span>
              <input
                type="text"
                aria-label={`Label of ${d.slug.toUpperCase()}`}
                value={d.label}
                onChange={e => updateDoc(i, { label: e.target.value })}
                maxLength={80}
                className={`${FULL} flex-[1_1_180px]`}
                placeholder={DEFAULT_BCA_DOCUMENTS[i]?.label || `Document ${i + 1} (placeholder)`}
              />
              <span className="ml-auto flex shrink-0">
                <Button variant="ghost" size="icon" icon={RotateCcw} onClick={() => resetDoc(i)} title="Reset to placeholder label" className="max-md:h-11 max-md:w-11" />
                <Button
                  variant="ghost"
                  size="icon"
                  icon={X}
                  onClick={() => removeDoc(i)}
                  disabled={config.documents.length <= MIN_BCA_DOCUMENTS}
                  title={config.documents.length <= MIN_BCA_DOCUMENTS
                    ? `Can't remove — at least ${MIN_BCA_DOCUMENTS} slot required.`
                    : 'Remove this slot'}
                  className="max-md:h-11 max-md:w-11"
                />
              </span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" icon={Plus} onClick={addDoc} disabled={config.documents.length >= MAX_BCA_DOCUMENTS} className={TOUCH}>
            Add document slot
          </Button>
          {config.documents.length >= MAX_BCA_DOCUMENTS && (
            <span className="text-sm text-un1t-subtle">Maximum {MAX_BCA_DOCUMENTS} reached.</span>
          )}
        </div>
      </Group>

      <ErrorNote>{error}</ErrorNote>
      <SaveRow onSave={save} saving={busy} saved={savedAt && !error && <SavedNote>Saved at {savedAt.toLocaleTimeString()}</SavedNote>} />
      {askDialog}
    </div>
  )
}

// Client-side preview renderer — duplicates renderBcaTemplate from
// src/lib/bca.js so we don't bundle the entire lib (and the validator)
// twice. Tiny and lockstep with the server-side renderer.
function renderPreview(tmpl, car) {
  if (typeof tmpl !== 'string') return ''
  return tmpl.replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (!BCA_MERGE_TAGS.includes(k)) return m
    const v = car?.[k]
    return v == null ? '' : String(v)
  })
}
