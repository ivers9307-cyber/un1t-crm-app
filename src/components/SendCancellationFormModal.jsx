'use client'

// CANCEL-FORM.4 — "Send cancellation form": staff pick a channel, see the
// exact text the member will get (operator copy, rendered), optionally edit
// it for this one send, and send. Reached from PersonActionBar.
//
// Reads GET /api/contacts/[id]/cancellation-form for what is possible right
// now (address bounced? phone? WhatsApp window open? template ready?) and
// the latest issued link, so a re-send is a deliberate choice.

import { useEffect, useState } from 'react'
import { Mail, MessageCircle, X } from 'lucide-react'
import { Button, Loading } from '@/components/ui'
import { FIELD, Notice, TOUCH } from '@/components/contact/profile-ui'

function channelClasses(active) {
  return `flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-sm text-un1t-text disabled:opacity-40 ${active ? 'border-un1t-accent bg-un1t-selected font-semibold' : 'border-un1t-border'}`
}

function ago(iso) {
  if (!iso) return ''
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return `${days} days ago`
}

export function linkStatus(link) {
  if (!link) return null
  if (link.revoked_at) return { key: 'revoked', label: 'Last link failed to send' }
  if (link.used_at) return { key: 'submitted', label: `Form submitted ${ago(link.used_at)}` }
  if (Date.parse(link.expires_at || '') < Date.now()) return { key: 'expired', label: `Last link expired` }
  if (link.opened_at) return { key: 'opened', label: `Form opened ${ago(link.opened_at)}, not submitted` }
  return { key: 'sent', label: `Form sent ${ago(link.issued_at)} by ${link.channel === 'whatsapp' ? 'WhatsApp' : 'email'}, not opened yet` }
}

export default function SendCancellationFormModal({ contactId, onClose, onSent }) {
  const [info, setInfo] = useState(null)
  const [channel, setChannel] = useState(null)
  const [editing, setEditing] = useState(false)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/contacts/${contactId}/cancellation-form`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return
        if (!j.success) { setError(j.error || 'Could not load'); return }
        setInfo(j.data)
        setChannel(j.data.can.email ? 'email' : j.data.can.whatsapp ? 'whatsapp' : null)
      })
      .catch(() => { if (!cancelled) setError('Could not load') })
    return () => { cancelled = true }
  }, [contactId])

  async function send() {
    if (!channel) return
    setSending(true); setError(null)
    try {
      const res = await fetch(`/api/contacts/${contactId}/cancellation-form`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, ...(editing && message.trim() ? { message: message.trim() } : {}) }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.success) {
        setError(j.error || 'Could not send')
        if (j.needs_template && info?.can?.email) setChannel('email')
        return
      }
      setDone(j.data)
      onSent?.(j.data)
    } catch {
      setError('Could not send')
    } finally {
      setSending(false)
    }
  }

  const status = linkStatus(info?.latest)
  const preview = info?.preview
  const previewText = channel === 'whatsapp' ? preview?.whatsapp_text : preview?.email_body

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="max-h-[calc(100vh-8rem)] w-[28rem] max-w-full space-y-3 overflow-y-auto rounded-xl border border-un1t-border bg-un1t-bg p-4 shadow-lg"
      role="dialog"
      aria-label="Send cancellation form"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-un1t-text">Send cancellation form</h3>
          <p className="mt-0.5 text-sm text-un1t-subtle">
            A private, single-use link where the member can pause or cancel. Their answer lands in Approvals.
          </p>
        </div>
        <button type="button" onClick={onClose} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-un1t-subtle hover:text-un1t-text md:h-8 md:w-8" aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </div>

      {!info && !error && <Loading size="sm" inline />}

      {done ? (
        <div className="text-sm text-un1t-text">
          Sent by {done.channel === 'whatsapp' ? 'WhatsApp' : 'email'}. The link works for 30 days and once.
          <div className="mt-3 flex justify-end">
            <Button type="button" size="sm" className={TOUCH} onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : info && (
        <>
          {status && (
            <Notice tone={status.key === 'submitted' ? 'rose' : status.key === 'opened' ? 'apricot' : 'neutral'}>
              {status.label}.{status.key === 'submitted' ? ' Sending again issues a fresh link.' : ''}
            </Notice>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!info.can.email}
              onClick={() => setChannel('email')}
              title={!info.can.has_email ? 'No email address on file' : info.can.email_blocked ? 'Address has bounced or complained' : ''}
              aria-pressed={channel === 'email'}
              className={channelClasses(channel === 'email')}
            >
              <Mail size={16} aria-hidden="true" /> Email
            </button>
            <button
              type="button"
              disabled={!info.can.whatsapp}
              onClick={() => setChannel('whatsapp')}
              title={!info.can.has_phone ? 'No phone number on file' : !info.can.whatsapp_window_open && !info.can.whatsapp_template_ready ? 'No open 24h window and no approved template configured' : ''}
              aria-pressed={channel === 'whatsapp'}
              className={channelClasses(channel === 'whatsapp')}
            >
              <MessageCircle size={16} aria-hidden="true" /> WhatsApp
            </button>
          </div>
          {channel === 'whatsapp' && !info.can.whatsapp_window_open && info.can.whatsapp_template_ready && (
            <p className="text-sm text-un1t-subtle">Their 24h window is closed, so this goes as the approved template with the link on its button.</p>
          )}
          {!info.can.email && !info.can.whatsapp && (
            <Notice>Neither channel can carry this right now: check the email address and phone number, or configure the WhatsApp template in Settings → Customer agent.</Notice>
          )}

          {channel && (
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="min-w-0 break-words text-sm font-medium text-un1t-text">{channel === 'email' ? `Email: ${preview.email_subject}` : 'WhatsApp message'}</span>
                <button type="button" onClick={() => { setEditing((e) => !e); if (!editing) setMessage(previewText || '') }} className={`shrink-0 text-sm text-un1t-subtle underline underline-offset-4 hover:text-un1t-text ${TOUCH}`}>
                  {editing ? 'Use the default' : 'Edit this message'}
                </button>
              </div>
              {editing ? (
                <textarea className={FIELD} aria-label="Message" rows={6} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
              ) : (
                <pre className="max-h-48 whitespace-pre-wrap break-words rounded-lg bg-un1t-surface p-3 text-sm text-un1t-text overflow-auto font-body">{previewText}</pre>
              )}
              <p className="mt-1 text-xs text-un1t-subtle">
                {channel === 'email' ? 'The link is inserted where {link} appears (or appended). ' : 'The link goes on a tappable button under the message. '}
                Defaults are editable in Settings → Customer agent.
              </p>
            </div>
          )}

          {error && <Notice role="alert">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" className={TOUCH} onClick={onClose}>Cancel</Button>
            <Button type="button" size="sm" className={TOUCH} disabled={!channel || sending} onClick={send}>
              {sending ? 'Sending…' : status?.key === 'sent' || status?.key === 'opened' ? 'Send again' : 'Send'}
            </Button>
          </div>
        </>
      )}
      {error && !info && <Notice role="alert">{error}</Notice>}
    </div>
  )
}
