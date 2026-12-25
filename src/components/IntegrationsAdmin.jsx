'use client'

// /settings/service-credentials editor (ADMIN.2h Task 1 moved it out
// of /admin, was /admin/integrations). Inline expand-to-edit per provider.
// Secrets are write-only after first save: we display a "set"
// indicator but never echo the stored value back to the form.

import { useState } from 'react'
import { Button, EmptyState, Field, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { LIST } from '@/components/requests/row-styles'

const CONTROL = `${INPUT} w-full`

export default function IntegrationsAdmin({ initial }) {
  const [rows, setRows] = useState(initial)
  const [openId, setOpenId] = useState(null)

  /** null when saved, else why not. */
  async function save(id, patch) {
    try {
      const res = await fetch(`/api/admin/integrations/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const json = await res.json()
      if (!json.ok) return json.error || 'Save failed'
      setRows((rs) => rs.map((r) => (r.id === id ? json.integration : r)))
      return null
    } catch {
      return 'Could not reach the server. Nothing was saved. Try again.'
    }
  }

  if (rows.length === 0) return <EmptyState title="No service integrations are set up" />
  return (
    <ul className={LIST}>
      {rows.map((r) => {
        const open = openId === r.id
        const toggle = () => setOpenId(open ? null : r.id)
        return (
          <li key={r.id} className="py-3.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-[1_1_260px]">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-un1t-text">
                  {r.display_name}
                  <Tag tone={r.is_enabled ? 'mint' : 'neutral'}>{r.is_enabled ? 'Enabled' : 'Disabled'}</Tag>
                </p>
                <p className="mt-0.5 text-sm text-un1t-subtle">
                  Client ID {r.client_id ? 'set' : 'missing'} · Secret {r.client_secret ? 'set' : 'missing'}
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={toggle} aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Edit'} ${r.display_name}`} className="max-md:h-11">
                {open ? 'Collapse' : 'Edit'}
              </Button>
            </div>
            {open && <Editor row={r} onDone={toggle} onSave={(p) => save(r.id, p)} />}
          </li>
        )
      })}
    </ul>
  )
}

function Editor({ row, onDone, onSave }) {
  const [clientId, setClientId]    = useState(row.client_id || '')
  const [clientSecret, setSecret]  = useState('')
  const [redirectUri, setRedirect] = useState(row.redirect_uri || '')
  const [scopes, setScopes]        = useState((row.scopes || []).join(','))
  const [isEnabled, setEnabled]    = useState(Boolean(row.is_enabled))
  const [notes, setNotes]          = useState(row.notes || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const patch = {
      client_id: clientId.trim(),
      redirect_uri: redirectUri.trim(),
      scopes: scopes.split(',').map((s) => s.trim()).filter(Boolean),
      is_enabled: isEnabled,
      notes: notes,
    }
    // Only send client_secret if the user typed a new one.
    if (clientSecret.trim()) patch.client_secret = clientSecret.trim()
    const problem = await onSave(patch)
    setBusy(false)
    if (problem) setError(problem)
    else onDone()
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-4 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 sm:p-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Field id="svc-client-id" label="Client ID">
          {(p) => <input {...p} className={CONTROL} type="text" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="from the provider's developer portal" />}
        </Field>
        <Field id="svc-secret" label="Client secret" hint={row.client_secret ? 'Hidden. Leave blank to keep it.' : ''}>
          {(p) => <input {...p} className={CONTROL} type="password" autoComplete="new-password" value={clientSecret} onChange={(e) => setSecret(e.target.value)} placeholder={row.client_secret ? '••••••••' : 'paste from provider'} />}
        </Field>
        <Field id="svc-redirect" label="Redirect URI" hint="Set on the provider's app config.">
          {(p) => <input {...p} className={CONTROL} type="text" value={redirectUri} onChange={(e) => setRedirect(e.target.value)} placeholder="https://app.champfitness.ie/api/oauth/strava/callback" />}
        </Field>
        <Field id="svc-scopes" label="Scopes (comma-separated)">
          {(p) => <input {...p} className={CONTROL} type="text" value={scopes} onChange={(e) => setScopes(e.target.value)} placeholder="activity:write,read" />}
        </Field>
      </div>
      <Field id="svc-notes" label="Notes (operator-only)">
        {(p) => <textarea {...p} className={CONTROL} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}
      </Field>
      {error && <NoteStrip>{error}</NoteStrip>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-h-[44px] items-center gap-2.5 text-sm text-un1t-text">
          <input type="checkbox" className="h-4 w-4 accent-un1t-accent" checked={isEnabled} onChange={(e) => setEnabled(e.target.checked)} />
          Enabled: members can connect this provider
        </label>
        <Button type="submit" loading={busy} className="max-md:h-11">Save</Button>
      </div>
    </form>
  )
}
