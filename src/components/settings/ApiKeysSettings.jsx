'use client'

// APIKEYS.2 — manage per-org API keys. Lists active/revoked keys, creates
// a new key (revealing the raw secret exactly once), and revokes. Built
// on the shared components/ui primitives (UI-FOUND.2).

import { useState } from 'react'
import { Copy, Check, KeyRound } from 'lucide-react'
import { Button, EmptyState, Field, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { LIST } from '@/components/requests/row-styles'
import { useAsk } from '@/components/use-ask'

function fmtDate(s, none = '–') {
  if (!s) return none
  try { return new Date(s).toLocaleDateString('en-IE', { day: '2-digit', month: 'short', year: 'numeric' }) } catch { return s }
}

export default function ApiKeysSettings({ initialKeys = [] }) {
  const [keys, setKeys] = useState(initialKeys)
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState(null)
  const [revealed, setRevealed] = useState(null) // { prefix, secret } shown once
  const [copied, setCopied] = useState(false)
  const [revokingId, setRevokingId] = useState(null)
  const [revokeError, setRevokeError] = useState(null)
  const [ask, askDialog] = useAsk()

  async function createKey() {
    if (!name.trim() || creating) return
    setCreating(true)
    setError(null)
    try {
      const res = await fetch('/api/settings/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      })
      const j = await res.json()
      if (!res.ok || !j.success) throw new Error(j.error || `HTTP ${res.status}`)
      setRevealed({ prefix: j.key.key_prefix, secret: j.secret })
      setKeys((prev) => [{ ...j.key, last_used_at: null, revoked_at: null }, ...prev])
      setName('')
    } catch (e) {
      setError(e.message || 'Failed to create key')
    } finally {
      setCreating(false)
    }
  }

  async function revoke(id) {
    const yes = await ask({
      title: 'Revoke this key?',
      body: 'Any integration using it will immediately lose access. This cannot be undone.',
      confirmLabel: 'Revoke key',
      danger: true,
    })
    if (!yes) return
    setRevokingId(id)
    setRevokeError(null)
    try {
      const res = await fetch(`/api/settings/api-keys/${id}`, { method: 'DELETE' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.success) throw new Error(j.error || `HTTP ${res.status}`)
      setKeys((prev) => prev.map((k) => (k.id === id ? { ...k, revoked_at: new Date().toISOString() } : k)))
    } catch (e) {
      setRevokeError(e.message || 'Failed to revoke key')
    } finally {
      setRevokingId(null)
    }
  }

  function copySecret() {
    if (!revealed?.secret) return
    navigator.clipboard?.writeText(revealed.secret)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="space-y-8">
      <FormSection
        title="Create an API key"
        hint={(
          <>
            Keys are scoped to this organization. Use them as a <code>Bearer</code> token from your
            integrations. The secret is shown once, so store it somewhere safe.
          </>
        )}
      >
        <div className="flex flex-wrap items-end gap-3">
          <Field id="api-key-name" label="Name" className="min-w-0 flex-[1_1_220px]">
            {(p) => (
              <input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Zapier lead-capture" className={`${INPUT} w-full`} />
            )}
          </Field>
          <Button icon={KeyRound} loading={creating} disabled={!name.trim()} onClick={createKey} className="max-sm:h-11 max-sm:w-full">
            Create key
          </Button>
        </div>
        {error && <NoteStrip>{error}</NoteStrip>}

        {revealed && (
          <NoteStrip tone="apricot">
            <p>Copy this now, it won&apos;t be shown again. We only store a hash.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-[1_1_220px] select-all break-all rounded-lg bg-un1t-bg px-3 py-2 font-mono text-sm text-un1t-text">
                {revealed.secret}
              </code>
              <Button variant="secondary" size="sm" icon={copied ? Check : Copy} onClick={copySecret} className="max-md:h-11">
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </NoteStrip>
        )}
      </FormSection>

      <section>
        <h2 className="mb-3 text-lg font-bold text-un1t-text">Keys</h2>
        {revokeError && <NoteStrip className="mb-3">{revokeError}</NoteStrip>}
        {keys.length === 0 ? (
          <EmptyState title="No API keys yet" />
        ) : (
          <ul className={LIST}>
            {keys.map((k) => {
              const revoked = !!k.revoked_at
              return (
                <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
                  <div className="min-w-0 flex-[1_1_240px]">
                    <p className="flex flex-wrap items-center gap-2 break-words font-semibold text-un1t-text">
                      {k.name}
                      {revoked && <Tag>Revoked</Tag>}
                    </p>
                    <p className="mt-0.5 text-sm text-un1t-subtle">
                      <span className="font-mono">{k.key_prefix}…</span> · created {fmtDate(k.created_at)} · last used {fmtDate(k.last_used_at, 'never')}
                      {revoked && ` · revoked ${fmtDate(k.revoked_at)}`}
                    </p>
                  </div>
                  {!revoked && (
                    <Button variant="secondary" size="sm" loading={revokingId === k.id} onClick={() => revoke(k.id)}
                      title="Revoke key" aria-label={`Revoke ${k.name}`} className="max-md:h-11">
                      Revoke
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
      {askDialog}
    </div>
  )
}
