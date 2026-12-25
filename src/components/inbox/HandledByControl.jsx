'use client'

// INBOX-REDESIGN.2.4 — unified "Handled by Mia ⇄ You" control, shared by
// the WhatsApp and Instagram thread headers. The two channels pause/resume
// the agent through different columns: WA uses the sticky agent_paused_at
// timestamp (mig 435 — WA's agent_active already auto-flips on every staff
// reply and auto-rearms after handoff_cooldown_hours, so it can't express
// an explicit "stay off until I resume"); IG flips agent_active directly.
// Both PATCH endpoints share the same { active: boolean } body and
// { success: true, ... } response shape — see
// src/app/api/{whatsapp,instagram}/conversations/[id]/agent/route.js.
//
// Presentational + self-contained: no store, just a local `busy` guard
// against double-clicks and an onChanged() ping so the parent thread
// re-fetches the fresh row. C126 INBOXCONTROLS.1: a failed flip (a non-OK
// answer, success:false, or no answer) shows the route's error under the
// control; it used to be swallowed, so the operator believed Mia was paused. WA/IG are the only channels — email has no
// customer agent, and since INBOX-SPLIT.1 it is not an inbox channel at
// all (its surface is /communications/mail).

import { useState } from 'react'
import { Sparkles, UserCheck } from 'lucide-react'
import { TOUCH } from './styles'
import { handledBy } from '@/lib/inbox-queues'

const FLIP_FAILED = 'Could not change who handles this thread. Try again.'

const AGENT_ENDPOINT = {
  wa: (id) => `/api/whatsapp/conversations/${id}/agent`,
  ig: (id) => `/api/instagram/conversations/${id}/agent`,
}

// INBOXFOLLOW.1 — the shared rule: a paused, unclaimed or coach-owned thread is
// on the "You" side, so pressing "Mia" can hand it back.

// INBOXFOLLOW.2 — the short line under the toggle that says who actually has
// the thread. Mia has it: nothing extra. The name is the route's first name
// (assignee, else the newest staff sender); a null name reads "A coach".
function statusLabel(state, conversation) {
  if (state === 'person') return conversation?.handled_by_name || 'A coach'
  if (state === 'paused') return 'Mia paused'
  if (state === 'unclaimed') return 'Waiting for a person'
  return null
}

export default function HandledByControl({ channel, conversation, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const state = handledBy(conversation, channel === 'ig' ? 'ig' : 'wa')
  const handledByMia = state === 'mia'
  const status = statusLabel(state, conversation)
  const buildUrl = AGENT_ENDPOINT[channel]

  async function flip(active) {
    if (busy || !conversation?.id || !buildUrl) return
    if (active === handledByMia) return // already on that side — no-op

    setBusy(true)
    setError(null)
    try {
      const res = await fetch(buildUrl(conversation.id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.success) onChanged?.()
      else setError(data?.error || FLIP_FAILED)
    } catch {
      // No answer at all. The buttons re-enable so staff can retry.
      setError(FLIP_FAILED)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1 max-md:items-start">
      <div className="flex items-center gap-1.5">
        <span className="text-sm text-un1t-subtle">
          Handled by
        </span>
        <div className="inline-flex items-center gap-0.5 rounded-lg border border-un1t-border p-0.5">
          <button
            type="button"
            onClick={() => flip(true)}
            disabled={busy}
            aria-pressed={handledByMia}
            className={`flex min-h-[28px] items-center gap-1 rounded-md px-2.5 text-sm font-semibold transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${TOUCH} ${
              handledByMia ? 'bg-mia/10 text-mia' : 'text-un1t-subtle hover:text-un1t-text'
            }`}
          >
            <Sparkles size={14} aria-hidden="true" />
            Mia
          </button>
          <button
            type="button"
            onClick={() => flip(false)}
            disabled={busy}
            aria-pressed={!handledByMia}
            className={`flex min-h-[28px] items-center gap-1 rounded-md px-2.5 text-sm font-semibold transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${TOUCH} ${
              !handledByMia ? 'bg-un1t-accent text-white' : 'text-un1t-subtle hover:text-un1t-text'
            }`}
          >
            <UserCheck size={14} aria-hidden="true" />
            You
          </button>
        </div>
      </div>
      {status && (
        <p data-testid="handled-by-status" className="max-w-[18rem] md:text-right text-xs text-un1t-subtle">{status}</p>
      )}
      {error && (
        <p role="alert" className="max-w-[18rem] md:text-right text-xs font-semibold text-un1t-danger">{error}</p>
      )}
    </div>
  )
}
