'use client'

// POLICIES.1 — admin form for publishing a new version of a policy.
// Posts to /api/admin/policies/[slug]/versions. On success, refreshes
// the server-rendered detail page so the new version appears at the
// top of the history.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Send } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import FormSection from './FormSection'
import { INPUT } from './field-classes'
import { CARD_NOTE } from './approvals/card-styles'
import { useAsk } from './use-ask'

function todayISO() {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export default function PublishPolicyVersionForm({ slug, nextVersionNumber }) {
  const router = useRouter()
  const [bodyMarkdown, setBodyMarkdown] = useState('')
  const [changeSummary, setChangeSummary] = useState('')
  const [effectiveDate, setEffectiveDate] = useState(todayISO())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    if (!bodyMarkdown.trim()) {
      setError('Body cannot be empty.')
      return
    }
    if (!effectiveDate) {
      setError('Effective date is required.')
      return
    }
    const ok = await ask({
      title: `Publish v${nextVersionNumber}?`,
      body: 'Every active employee will show as not opened until they open the new version.',
      confirmLabel: `Publish v${nextVersionNumber}`,
    })
    if (!ok) return
    setBusy(true)
    try {
      const res = await fetch(`/api/admin/policies/${encodeURIComponent(slug)}/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          body_markdown: bodyMarkdown,
          change_summary: changeSummary.trim() || null,
          effective_date: effectiveDate,
        }),
      })
      const j = await res.json()
      if (!j.success) {
        setError(j.error || 'Publish failed.')
        setBusy(false)
        return
      }
      setBodyMarkdown('')
      setChangeSummary('')
      setEffectiveDate(todayISO())
      router.refresh()
    } catch (e) {
      setError(e.message || 'Network error.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <FormSection
        title="Publish new version"
        hint={<>Publishing as <strong>v{nextVersionNumber}</strong>. Once published, the previous version becomes archived and every active employee shows as not opened until they open the new one.</>}
      >
        <Field id="policy-body" label="Policy text" hint={`${bodyMarkdown.length.toLocaleString()} / 200,000 characters`}>
          {(p) => (
            <textarea
              {...p}
              rows={16}
              value={bodyMarkdown}
              onChange={(e) => setBodyMarkdown(e.target.value)}
              placeholder="Paste the policy text here. Plain text with ALL-CAPS headings and numbered sections renders best."
              className={`w-full leading-relaxed ${INPUT}`}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
          <Field id="policy-effective" label="Effective date">
            {(p) => <input {...p} type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} className={`w-full ${INPUT}`} />}
          </Field>
          <Field id="policy-summary" label="Change summary (optional, shown to staff)">
            {(p) => (
              <input
                {...p}
                type="text"
                value={changeSummary}
                onChange={(e) => setChangeSummary(e.target.value)}
                placeholder="e.g. Updated sick-pay procedure to match Sick Leave Act 2022."
                maxLength={2000}
                className={`w-full ${INPUT}`}
              />
            )}
          </Field>
        </div>
        {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
        <div className="flex justify-end">
          <Button type="submit" icon={Send} disabled={busy} className="max-md:min-h-[44px] max-md:w-full">{busy ? 'Publishing…' : `Publish v${nextVersionNumber}`}</Button>
        </div>
      </FormSection>
      {askDialog}
    </form>
  )
}
