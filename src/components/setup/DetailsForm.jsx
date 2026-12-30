'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Field } from '@/components/ui'
import { INPUT } from '../field-classes'
import { CARD_NOTE } from '../approvals/card-styles'
import { sendJson } from './send'
import { WIDE } from './parts'

/** `facts`: what the studio entered, [label, words][]. */
export default function DetailsForm({ name: startName, canRename, facts, nextHref, hereBefore = false }) {
  const router = useRouter()
  const [name, setName] = useState(startName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError(null)
    const r = await sendJson('/api/me/setup', { full_name: name })
    if (r.error) { setError(r.error); setBusy(false); return }
    router.push(nextHref)
    router.refresh()
  }
  return (
    <form onSubmit={submit} className="space-y-5">
      <Field id="setup-name" label="Full name" hint={canRename ? 'As it should appear on your contract.' : 'This is the name on your contract. Ask your manager if it needs changing.'}>
        {(p) => <input {...p} type="text" autoComplete="name" required maxLength={200} readOnly={!canRename} value={name} onChange={(e) => setName(e.target.value)} className={`w-full ${INPUT} read-only:bg-un1t-control`} />}
      </Field>
      <dl className="divide-y divide-un1t-border rounded-xl border border-un1t-border px-4">
        {facts.map(([label, words]) => (
          <div key={label} className="flex justify-between gap-4 py-3 text-base">
            <dt className="shrink-0 text-un1t-subtle">{label}</dt>
            <dd className="min-w-0 break-words text-right font-medium text-un1t-text">{words}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-un1t-subtle">Something wrong in the box above? {hereBefore ? 'Tell your manager.' : 'Tell your manager before you sign your contract.'}</p>
      {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
      <Button type="submit" size="lg" className={WIDE} loading={busy} disabled={!name.trim()}>{hereBefore ? 'Save' : 'Save and continue'}</Button>
    </form>
  )
}
