'use client'

// FLOW-GRAPH Phase 3 (PR2) — "Build with AI" panel. Sends a plain-English ask to
// POST /api/sequences/[id]/graph/agent, which saves the agent's flow as a DRAFT.
// On success we router.refresh() so the server page re-resolves the graph
// (draft takes precedence) and the builder re-renders with the draft for review.
// Nothing is published — the operator reviews + clicks Publish.
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { FoldHeader } from './parts'

export default function AgentPanel({ sequenceId }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const generate = async () => {
    if (!prompt.trim()) return
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/sequences/${sequenceId}/graph/agent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt }),
      })
      const data = await res.json()
      if (data.success) { setOpen(false); router.refresh() }
      else setError(data.error || 'Could not build the flow. Try rephrasing.')
    } catch { setError('Network error talking to the AI.') } finally { setBusy(false) }
  }

  return (
    <section>
      <FoldHeader open={open} onToggle={() => setOpen(o => !o)} icon={Sparkles} label="Build with AI" aside="Describe it in plain English" />
      {open && (
        <div className="max-w-3xl space-y-3 px-4 pb-5 sm:px-6">
          <textarea
            value={prompt} onChange={e => setPrompt(e.target.value)} rows={3} disabled={busy} aria-label="Describe the automation"
            placeholder="e.g. A 3-day welcome flow: email straight away, wait a day then WhatsApp, and if they still haven’t booked, send a follow-up email."
            className={`${INPUT} w-full resize-y`}
          />
          <p className="text-sm text-un1t-subtle">The AI picks a trigger, names the sequence and builds the flow for you to review below. Nothing goes live until you Publish. <strong className="text-un1t-text">This replaces the current draft and recommended settings.</strong></p>
          {error && <NoteStrip>{error}</NoteStrip>}
          <Button onClick={generate} variant="secondary" icon={Sparkles} loading={busy} disabled={busy || !prompt.trim()}>
            {busy ? 'Drafting…' : 'Generate draft'}
          </Button>
        </div>
      )}
    </section>
  )
}
