'use client'

// CONTACT-COMPOSER.1 — the unified "Message this customer" composer.
//
// DRAWER.4 — channel set is now Note / WhatsApp / Email (SMS was retired
// with Twilio, TWILIO-RETIRE.1), with Note FIRST and the default
// (Richard, 2026-07-13):
//   Note     — staff-visible note; POSTs /api/contacts/[id]/notes so
//              the server attributes the author and pushes the note to
//              Glofox (the ContactActions path).
//   WhatsApp — free text while the 24h customer-service window is
//              open; a utility-template picker once it's closed.
//   Email    — ad-hoc one-off from the company sender
//              (POST /api/contacts/[id]/email; `email` permission).
//
// Window state is computed server-side at load; the send endpoint is
// the source of truth, so a window_expired response flips the WhatsApp
// view to the template picker.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { MessageCircle, Send, StickyNote, Mail } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import { FIELD, Notice, TOUCH } from '@/components/contact/profile-ui'
import {
  resolveContactEmailSend, contactEmailFooter, mailboxesFromListResponse, defaultMailboxId,
  MAILBOXES_UNAVAILABLE,
} from './contact-composer-send'

function formatWhen(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-IE', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
}

function ChannelPill({ active, onClick, icon: Icon, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={chipClasses(active)}
    >
      <Icon size={14} aria-hidden="true" /> {label}
    </button>
  )
}

export default function ContactComposer({
  contactId,
  contactName,
  // PROFILE-MAIL.1 — the Mail-backed email path needs the contact's own
  // location (to load the caller's visible accounts there) and address (the
  // compose route takes recipients, not a contact id). Absent props degrade
  // to the company-sender path, so older render sites keep working.
  contactLocationId = null,
  contactEmail = null,
  // CARDLENS.6 — the contact page's ACTING studio: every note, WhatsApp and
  // company-sender email is sent for it (location_id). Omitted (the pipeline
  // drawer), the routes use the contact's primary studio as before.
  sendLocationId = null,
  canWhatsApp = false,
  canEmail = false,
  hasWaPhone = false,
  hasEmail = false,
  emailBlocked = false,
  whatsappWindowOpen = false,
  whatsappWindowExpiresAt = null,
  templates = [],
  defaultChannel = 'note',
  onSaved = null,
}) {
  const router = useRouter()
  const waAvailable = canWhatsApp && hasWaPhone
  const emailAvailable = canEmail && hasEmail

  const [channel, setChannel] = useState(() => {
    const available = { note: true, whatsapp: waAvailable, email: emailAvailable }
    return available[defaultChannel] ? defaultChannel : 'note'
  })
  const [text, setText] = useState('')
  const [subject, setSubject] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const [flash, setFlash] = useState(null)
  // The window can lapse while the page sits open. The send endpoint
  // re-checks it; a window_expired response flips this to true.
  const [windowClosed, setWindowClosed] = useState(!whatsappWindowOpen)

  const sendable = (templates || []).filter((t) => t.sendable)

  function showFlash(msg) {
    setFlash(msg)
    setTimeout(() => setFlash(null), 5000)
  }

  // The drawer passes onSaved (refetch its bundle); the page relies on
  // a server-component refresh.
  function afterSave() {
    if (onSaved) onSaved()
    else router.refresh()
  }

  // PROFILE-MAIL.1 — the caller's visible email accounts at the CONTACT'S
  // studio. Three states, all decided by contact-composer-send.js off the
  // same inputs the send uses (MAIL-FOLLOWUPS.1, the port of the phone's
  // MOBILE-MAILPARITY.1 review fix):
  //   null  = asked for, not yet answered → `awaiting`: Send is DISABLED and
  //           the footer reads "Checking studio accounts…". (A click in this
  //           window used to go out as the company sender — the very bug
  //           this feature fixes, made timing-dependent.)
  //   []    = a successful empty list: none usable (no connected account) →
  //           the company path, permanently, exactly as before this feature.
  //   MAILBOXES_UNAVAILABLE = the list FAILED (transport blip, route 500, a
  //           non-JSON body) → still the company path, never blocking the
  //           operator on a blip, but the footer names the failure instead
  //           of claiming there are no accounts.
  //   MAILBOXES_FORBIDDEN = the list answered 403 (MAIL-403.1): the operator
  //           holds no Mail access at the contact's studio. A state, not a
  //           fault — company path, footer says so in those words.
  // Default From = the account starred Default on the studio's Email
  // settings card, else the first.
  const [mailboxes, setMailboxes] = useState(null)
  const [mailboxId, setMailboxId] = useState(null)
  useEffect(() => {
    if (!emailAvailable || !contactLocationId || !contactEmail) return
    let alive = true
    ;(async () => {
      try {
        const res = await fetch(`/api/email/mail?location_id=${encodeURIComponent(contactLocationId)}`, { cache: 'no-store' })
        const j = await res.json().catch(() => null)
        if (!alive) return
        // `status` rides along so a 403 (no Mail access at this studio) can be
        // told apart from a failure — MAIL-403.1.
        const boxes = mailboxesFromListResponse({ ok: res.ok, status: res.status, json: j })
        setMailboxes(boxes)
        setMailboxId(defaultMailboxId(boxes))
      } catch {
        if (alive) { setMailboxes(MAILBOXES_UNAVAILABLE); setMailboxId(null) }
      }
    })()
    return () => { alive = false }
  }, [emailAvailable, contactLocationId, contactEmail])

  // Resolved every render from the SAME inputs the send reads at click time,
  // so the footer can never claim one path while the click takes another.
  const sendArgs = { mailboxes, mailboxId, contactEmail, contactLocationId }
  const emailPlan = resolveContactEmailSend(sendArgs)
  const emailFooter = contactEmailFooter(sendArgs)
  // The list is in flight: no send may leave until it answers, because the
  // path it takes is not yet known. Never true when there is nothing to await.
  const awaitingAccounts = emailPlan.path === 'awaiting'
  const atStudio = sendLocationId ? { location_id: sendLocationId } : {}
  async function post(urlPath, payload) {
    setSending(true)
    setError(null)
    try {
      const res = await fetch(urlPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const j = await res.json()
      if (!res.ok || !j.success) {
        if (j.window_expired) setWindowClosed(true)
        setError(j.error || 'Send failed')
        return false
      }
      return true
    } catch (e) {
      setError(e?.message || 'Send failed')
      return false
    } finally {
      setSending(false)
    }
  }

  async function saveNote() {
    if (!text.trim()) return
    const ok = await post(`/api/contacts/${contactId}/notes`, { content: text.trim(), ...atStudio })
    if (ok) { setText(''); showFlash('Note saved'); afterSave() }
  }

  async function sendWhatsAppText() {
    if (!text.trim()) return
    const ok = await post(`/api/contacts/${contactId}/whatsapp`, { text: text.trim(), ...atStudio })
    if (ok) { setText(''); showFlash('WhatsApp message sent'); afterSave() }
  }

  async function sendTemplate(name) {
    const ok = await post(`/api/contacts/${contactId}/whatsapp`, { template_name: name, ...atStudio })
    if (ok) { showFlash('WhatsApp template sent'); afterSave() }
  }

  async function sendEmail() {
    if (!text.trim() || !subject.trim()) return
    // PROFILE-MAIL.1 — with a usable account, the send IS a Mail compose:
    // it goes out from that address and files a conversation the reply
    // threads back into. Without one, the company-sender path is unchanged.
    // The path is re-resolved at click time from the same inputs the footer
    // renders from — never a captured decision from an earlier render.
    const plan = resolveContactEmailSend({ mailboxes, mailboxId, contactEmail, contactLocationId })
    // Belt to the disabled-prop braces: an awaiting plan is not a send.
    if (plan.path === 'awaiting') return
    if (plan.path === 'mail') {
      const ok = await post('/api/email/mail/compose', {
        mailbox_id: plan.mailboxId,
        to: plan.to,
        subject: subject.trim(),
        text: text.trim(),
      })
      if (ok) { setText(''); setSubject(''); showFlash('Email sent — the conversation is in Mail'); afterSave() }
      return
    }
    const ok = await post(`/api/contacts/${contactId}/email`, { subject: subject.trim(), body: text.trim(), ...atStudio })
    if (ok) { setText(''); setSubject(''); showFlash('Email sent'); afterSave() }
  }

  // Note first — Richard's call. Unavailable channels drop out rather
  // than render disabled.
  const pills = [
    { id: 'note', label: 'Note', icon: StickyNote, available: true },
    { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle, available: waAvailable },
    { id: 'email', label: 'Email', icon: Mail, available: emailAvailable },
  ].filter((p) => p.available)

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-un1t-text green:text-lg green:font-bold green:leading-tight">
          {channel === 'note' ? 'Add a note' : `Message ${contactName || 'contact'}`}
        </h3>
        {pills.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {pills.map((p) => (
              <ChannelPill
                key={p.id}
                active={channel === p.id}
                onClick={() => { setChannel(p.id); setError(null) }}
                icon={p.icon}
                label={p.label}
              />
            ))}
          </div>
        )}
      </div>

      {flash && (
        <Notice tone="mint" className="mb-2" role="status">{flash}</Notice>
      )}

      {/* Note */}
      {channel === 'note' && (
        <div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            maxLength={20000}
            placeholder={`Add a note about ${contactName || 'this contact'}…`}
            className={`${FIELD} resize-none`}
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-un1t-subtle">Visible to staff only · syncs to Glofox</span>
            <Button
              type="button"
              disabled={sending || !text.trim()}
              onClick={saveNote}
              size="sm"
              icon={StickyNote}
              className={TOUCH}
            >
              {sending ? 'Saving…' : 'Save note'}
            </Button>
          </div>
        </div>
      )}

      {/* WhatsApp */}
      {channel === 'whatsapp' && waAvailable && (
        windowClosed ? (
          <div>
            <p className="mb-2 text-sm text-un1t-subtle">
              The 24-hour WhatsApp window is closed. Pick a utility template to reopen the
              conversation.
            </p>
            {sendable.length === 0 ? (
              <p className="text-sm text-un1t-subtle">
                No approved utility templates yet. Add one under WhatsApp &rarr; Templates
                (category: Utility) and sync.
              </p>
            ) : (
              <ul className="divide-y divide-un1t-border">
                {sendable.map((t) => (
                  <li key={t.name}
                    className="flex items-start gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium text-un1t-text">{t.name}</p>
                      {t.bodyText && <p className="mt-0.5 break-words text-sm text-un1t-subtle">{t.bodyText}</p>}
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={sending}
                      onClick={() => sendTemplate(t.name)}
                      className={`shrink-0 ${TOUCH}`}
                    >
                      Send
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              maxLength={4096}
              placeholder={`Message ${contactName || 'the customer'} on WhatsApp…`}
              className={`${FIELD} resize-none`}
            />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-un1t-subtle">
                Free-texting open{whatsappWindowExpiresAt ? ` · closes ${formatWhen(whatsappWindowExpiresAt)}` : ''}
              </span>
              <Button
                type="button"
                disabled={sending || !text.trim()}
                onClick={sendWhatsAppText}
                size="sm"
                icon={Send}
                className={TOUCH}
              >
                {sending ? 'Sending…' : 'Send'}
              </Button>
            </div>
          </div>
        )
      )}

      {/* Email */}
      {channel === 'email' && emailAvailable && (
        <div>
          {emailBlocked ? (
            <Notice tone="apricot">
              This contact&rsquo;s email is bounced, complained or unsubscribed — sends are blocked.
            </Notice>
          ) : (
            <>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                maxLength={300}
                placeholder="Subject"
                className={`mb-2 ${FIELD}`}
              />
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={3}
                maxLength={20000}
                placeholder={`Email ${contactName || 'the customer'}…`}
                className={`${FIELD} resize-none`}
              />
              {/* MAIL-READER.1 — no signature preview in a composer. The
                  Mail path still rides /compose, which appends the sender's
                  effective signature for the chosen account's studio; the
                  read-only copy of it now lives only on the account page,
                  beside the field that edits it. */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                {emailPlan.path === 'mail' ? (
                  <label className="flex min-w-0 items-center gap-1.5 text-xs text-un1t-subtle">
                    From
                    <select
                      value={mailboxId || ''}
                      onChange={(e) => setMailboxId(e.target.value)}
                      className={`max-w-[240px] truncate ${INPUT}`}
                    >
                      {mailboxes.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.label ? `${m.label} — ${m.address}` : m.address}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  // Awaiting / unavailable / company wording — one string,
                  // derived from the same inputs the click resolves.
                  <span className="text-xs text-un1t-subtle">{emailFooter}</span>
                )}
                <Button
                  type="button"
                  disabled={sending || awaitingAccounts || !text.trim() || !subject.trim()}
                  onClick={sendEmail}
                  size="sm"
                  icon={Send}
                  className={TOUCH}
                >
                  {sending ? 'Sending…' : 'Send email'}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {error && (
        <Notice className="mt-2">{error}</Notice>
      )}
    </Card>
  )
}
