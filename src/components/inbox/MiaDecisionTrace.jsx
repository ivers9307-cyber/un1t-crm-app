'use client'

// FEAT-AGENT-TRACE.2 — the staff-facing surface for agent_decisions (mig 436).
// A compact, on-demand "why did Mia reply or stay silent" trace that sits in
// the WA/IG thread header next to HandledByControl. Deliberately NOT a debug
// dump: each decision is rendered as a plain-language line a coach can read at
// a glance ("Mia stayed silent — a staff member had already replied"), with
// the raw reason token mapped through REASON_LABELS.
//
// Lazy + self-contained: nothing is fetched until the panel is opened, so
// switching threads costs zero extra requests. Backs onto
// GET /api/agent/decisions?conversation_id= (whatsapp-permission gated,
// location-scoped, newest-first, capped at 10).

import { useEffect, useRef, useState } from 'react'
import { ScrollText, Sparkles, MessageSquare, CircleSlash } from 'lucide-react'
import { buttonClasses } from '@/components/ui'
import { POPOVER, TOUCH } from './styles'
import { formatRelative } from '@/lib/dates'

// Raw reason tokens (from src/lib/agent/auto-reply.js) → staff-readable text.
// Anything not listed falls back to humanise() so the model's own free-text
// handoff reasons still render sensibly.
export const REASON_LABELS = {
  // VOICENOTE.1 — a WhatsApp voice note Mia could not answer (a real hand-off).
  voice_unclear: "Voice note Mia couldn't make out",
  voice_too_long: 'Voice note over 3 minutes',
  voice_unavailable: 'Voice note: transcription unavailable',
  human_took_over: 'A staff member had already replied',
  staff_owned: 'A coach is handling this conversation',
  verify_failed: "Couldn't verify the member's identity",
  rate_limited: 'Hourly reply cap reached',
  location_daily_cap: 'Daily reply cap reached',
  ai_cap: 'AI usage cap reached',
  wallet_empty: 'Messaging credit exhausted',
  in_flight: 'Already handling a newer message',
  no_history: 'No conversation history yet',
  no_api_key: 'AI replies are not configured',
  missing_context: 'Missing conversation context',
  model_error: 'The AI model failed to respond',
  model_exception: 'The AI model errored',
  send_failed: 'The reply failed to send',
  soft_handoff_debounced: 'Handoff note already sent',
  no_history_yet: 'No conversation history yet',
  // MIAQUIET.1 — Mia chose not to answer a closing message.
  no_reply_needed: 'The message needed no reply (a thank-you or sign-off)',
  no_reply_left_waiting: 'Mia saw nothing to answer, but the message may need a person',
  // MIAFIRST.1 — the turn's deadline, and the five-minute check.
  turn_deadline: 'Mia ran out of time; the customer got the holding message and staff were told',
  claim_lost: 'Another turn took this conversation over',
  unanswered_retry: 'The message had no answer after a few minutes, so it was tried again',
  unanswered_alert: 'The message had no answer after a second try; staff were told',
}

function humanise(token) {
  if (!token) return ''
  const label = REASON_LABELS[token]
  if (label) return label
  const spaced = String(token).replace(/[_:]+/g, ' ').trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

export default function MiaDecisionTrace({ conversationId }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [decisions, setDecisions] = useState(null)
  const wrapRef = useRef(null)

  // Close on outside click / Escape while open.
  useEffect(() => {
    if (!open) return
    function onDown(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false)
    }
    function onKey(e) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  async function toggle() {
    const next = !open
    setOpen(next)
    if (!next || !conversationId) return
    // Always refetch on open so the trace is live (cheap — capped at 10 rows).
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/agent/decisions?conversation_id=${encodeURIComponent(conversationId)}`)
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.success) setDecisions(data.decisions || [])
      else setError(data.error || 'Could not load Mia’s decisions')
    } catch {
      setError('Could not load Mia’s decisions')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={toggle}
        aria-label="Why Mia replied or stayed silent"
        aria-expanded={open}
        title="Mia’s recent decisions"
        className={buttonClasses({ variant: 'secondary', size: 'sm', className: `${TOUCH} ${open ? '!text-mia' : ''}` })}
      >
        <ScrollText size={16} aria-hidden="true" />
        Why?
      </button>

      {open && (
        <div className={`${POPOVER} w-80 rounded-xl border border-un1t-border bg-un1t-bg shadow-lg`}>
          <div className="flex items-center gap-1.5 border-b border-un1t-border px-4 py-3">
            <Sparkles size={16} className="text-mia" aria-hidden="true" />
            <span className="text-sm font-bold text-un1t-text">
              Mia’s recent decisions
            </span>
          </div>

          <div className="max-h-72 overflow-y-auto">
            {loading && (
              <p className="px-4 py-4 text-sm text-un1t-subtle">Loading…</p>
            )}
            {!loading && error && (
              <p className="px-4 py-4 text-sm font-semibold text-un1t-danger">{error}</p>
            )}
            {!loading && !error && decisions && decisions.length === 0 && (
              <p className="px-4 py-4 text-sm text-un1t-subtle">
                No agent activity recorded on this conversation yet.
              </p>
            )}
            {!loading && !error && decisions && decisions.length > 0 && (
              <ul className="divide-y divide-un1t-border">
                {decisions.map((d) => {
                  const replied = d.decision === 'reply'
                  return (
                    <li key={d.id} className="flex items-start gap-2.5 px-4 py-3">
                      <span className={`mt-0.5 shrink-0 ${replied ? 'text-tone-mint-ink' : 'text-un1t-subtle'}`}>
                        {replied ? <MessageSquare size={16} aria-hidden="true" /> : <CircleSlash size={16} aria-hidden="true" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-un1t-text">
                          {replied ? 'Mia replied' : 'Mia stayed silent'}
                        </p>
                        {!replied && d.reason && (
                          <p className="mt-0.5 text-sm text-un1t-subtle">{humanise(d.reason)}</p>
                        )}
                      </div>
                      <span className="shrink-0 text-xs text-un1t-subtle" title={new Date(d.created_at).toLocaleString('en-IE')}>
                        {formatRelative(d.created_at)}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
