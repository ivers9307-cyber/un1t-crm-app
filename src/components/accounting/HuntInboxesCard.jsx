'use client'

// RCOV.P1 — Hunt inboxes card on /accounting, rendered above
// CoverageBoard. Lists the Gmail app-password inboxes the hunt engine
// searches for invoices matching unreconciled bank lines, and lets an
// operator add/remove them. Mailboxes are a GLOBAL resource (no
// per-location scoping) so this card has no locationName prop and no
// location filter — same list regardless of active location.
//
// Save flow mirrors AdsIntegrationTab's save() shape: POST JSON, clear the
// password field on success, re-fetch, inline error.

import { useCallback, useEffect, useState } from 'react'
import { Button, Field, Loading, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import { FIELD, Notice, TOUCH } from '@/components/contact/profile-ui'
import { NOT_KNOWN, changeProblem, readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'

export default function HuntInboxesCard() {
  const [inboxes, setInboxes] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [busyId, setBusyId] = useState(null)

  const [adding, setAdding] = useState(false)
  const [label, setLabel] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [removeError, setRemoveError] = useState(null)
  const [ask, askDialog] = useAsk()

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch('/api/accounting/mailboxes')
      const json = await res.json()
      if (!json.success) { setLoadError(json.error || 'Could not load the inboxes. Try again.'); return }
      setInboxes(json.data)
    } catch (e) {
      setLoadError(readProblem(e, 'the inboxes'))
    }
  }, [])

  useEffect(() => { load() }, [load])

  function resetAddForm() {
    setLabel('')
    setEmail('')
    setPassword('')
    setSaveError(null)
    setAdding(false)
  }

  async function save() {
    setSaving(true)
    setSaveError(null)
    try {
      const res = await fetch('/api/accounting/mailboxes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, email, password }),
      })
      const json = await res.json()
      if (!json.success) {
        setSaveError(json.error || NOT_KNOWN)
        return
      }
      setPassword('')
      setLabel('')
      setEmail('')
      setAdding(false)
      await load()
    } catch (e) {
      setSaveError(changeProblem(e))
    } finally {
      setSaving(false)
    }
  }

  async function remove(mb) {
    if (!(await ask({ title: 'Remove this inbox?', body: `${mb.label}, ${mb.email}. It will no longer be searched for receipts.`, confirmLabel: 'Remove inbox', danger: true }))) return
    setBusyId(mb.id)
    setRemoveError(null)
    try {
      const res = await fetch(`/api/accounting/mailboxes/${mb.id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!json.success) { setRemoveError(json.error || NOT_KNOWN); return }
      await load()
    } catch (e) {
      setRemoveError(changeProblem(e))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <FormSection
      title="Receipt inboxes"
      hint="The email accounts searched for invoices matching this location's unreconciled bank lines. Inboxes are per location and never shared across locations. A Gmail app password is needed (2-Step Verification must be on)."
      action={!adding && <Button variant="secondary" size="sm" className={TOUCH} onClick={() => setAdding(true)}>Add inbox</Button>}
    >
      {removeError && <Notice role="alert">{removeError}</Notice>}
      {loadError && (
        <Notice role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 flex-1">{loadError}</span>
          <Button variant="secondary" size="sm" className={TOUCH} onClick={load}>Try again</Button>
        </Notice>
      )}

      {inboxes === null ? (!loadError && <Loading inline />) : inboxes.length === 0 ? (
        !adding && <p className="text-sm text-un1t-subtle">No inboxes added yet.</p>
      ) : (
        <ul className="divide-y divide-un1t-border">
          {inboxes.map((mb) => (
            <li key={mb.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm first:pt-0 last:pb-0">
              <div className="min-w-0 break-words">
                <div className="font-medium text-un1t-text">{mb.label}</div>
                <div className="text-un1t-subtle">{mb.email}</div>
                {mb.last_error && <div className="text-un1t-danger">{mb.last_error}</div>}
              </div>
              <div className="flex items-center gap-2">
                <Tag tone={mb.last_error ? 'rose' : 'mint'}>{mb.last_error ? 'Sign-in failed' : 'Connected'}</Tag>
                <Button variant="ghost" size="sm" className={TOUCH} onClick={() => remove(mb)} disabled={busyId === mb.id} aria-label={`Remove ${mb.label}`}>Remove</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <div className="max-w-md space-y-4 border-t border-un1t-border pt-4">
          <Field id="inbox-label" label="Label">
            {(p) => <input {...p} type="text" value={label} onChange={(e) => setLabel(e.target.value)} disabled={saving} placeholder="Studio invoices" className={FIELD} />}
          </Field>
          <Field id="inbox-email" label="Email">
            {(p) => <input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={saving} placeholder="invoices@example.com" className={FIELD} />}
          </Field>
          <Field id="inbox-password" label="App password" hint="The 16-character Gmail app password.">
            {(p) => <input {...p} type="password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={saving} autoComplete="off" className={FIELD} />}
          </Field>
          {saveError && <Notice role="alert">{saveError}</Notice>}
          <div className="flex gap-2 max-md:[&>button]:min-h-[44px]">
            <Button onClick={save} variant="secondary" disabled={saving || !label || !email || !password}>{saving ? 'Verifying…' : 'Save'}</Button>
            <Button variant="ghost" onClick={resetAddForm} disabled={saving}>Cancel</Button>
          </div>
        </div>
      )}
      {askDialog}
    </FormSection>
  )
}
