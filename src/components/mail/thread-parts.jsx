'use client'

// The small display pieces of one message in a thread: its files, envelope,
// delivery line, markers and notices. Split out of ConversationThread.jsx,
// which keeps the sandboxed email frame and the image swap.

import { useState } from 'react'
import {
  Lock, ShieldAlert, Download, FileWarning, Check, MailX, ShieldX, Forward, UserPlus, ExternalLink,
} from 'lucide-react'
import { formatBytes, SKIPPED_REASON_LABEL } from '@/lib/email-attachment-quota'
import { AttachmentIcon } from './AttachmentPreview'
import {
  initialsOf, deliveryTimestamp, messageEnvelope, canForwardMessage,
} from '@/lib/mail/conversation-display'

/** "HTML could not be displayed safely" — shown INSTEAD of the HTML, never beside it. */
export function UnsafeHtmlNotice() {
  return (
    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-tone-apricot-ink">
      <ShieldAlert size={11} className="shrink-0" aria-hidden="true" />
      HTML could not be displayed safely — showing the plain-text version.
    </p>
  )
}

/** The formatted version was skipped to keep a pathologically long thread openable. */
export function HtmlOmittedNotice() {
  return (
    <p className="mt-1.5 text-xs text-un1t-subtle">
      Formatted version not loaded — this thread is unusually long.
    </p>
  )
}

/**
 * The files that came with a message (EMAIL-ATTACH.1, restyled as chips in
 * EMAIL-ATTACH-PREVIEW.1).
 *
 * ONE CHIP PER FILE — icon, name, size — which is the resting state every mail
 * client uses and the one Richard asked for. Clicking the chip OPENS it
 * (AttachmentPreview); the small button on the right DOWNLOADS it without
 * opening anything, so the one-click download this row used to be is still one
 * click. Nothing is rendered inline in the thread: a member sending four 2 MB
 * photos must not turn the correspondence into something you scroll past.
 *
 * A NOT-STORED ATTACHMENT IS SHOWN, NOT HIDDEN. That is the whole reason
 * email_ticket_attachments allows a row with no bytes: an oversized or
 * over-quota file that simply vanished from the thread would have staff telling
 * a member "you never sent it". The row keeps the name and the size, so the
 * honest answer — "we have a record of it but not the file, please resend" — is
 * the one on screen. Its reason stays ON THE CHIP, in words, rather than behind
 * a click: there are no bytes, so its chip opens nothing, and an operator must
 * never have to click a file to discover it is not there.
 *
 * The bytes themselves are never in this payload. Both actions ask the server
 * for a short-lived signed URL, which is also where the access check lives.
 */
export function Attachments({ conversationId, attachments, onOpen }) {
  const [busy, setBusy] = useState(null)
  const [failed, setFailed] = useState(null)

  if (!attachments || attachments.length === 0) return null

  const chip = 'border-un1t-border bg-un1t-surface text-un1t-text hover:border-un1t-accent'
  const quiet = 'text-un1t-subtle'

  async function download(att) {
    setBusy(att.id)
    setFailed(null)
    try {
      const res = await fetch(`/api/email/mail/${conversationId}/attachments/${att.id}`)
      const j = await res.json()
      if (!res.ok || !j.success || !j.data?.url) {
        setFailed(j.error || 'That file could not be opened.')
        return
      }
      // noopener/noreferrer: the signed URL points at Supabase Storage, which
      // is a different origin, and the opened tab must not hold a handle back
      // to the CRM. It carries Content-Disposition: attachment, so this saves
      // the file rather than rendering it — which is what makes it the safe
      // fallback for every type that is not previewable.
      window.open(j.data.url, '_blank', 'noopener,noreferrer')
    } catch {
      setFailed('That file could not be opened.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {attachments.map(att => {
        if (!att.stored) {
          return (
            <span
              key={att.id}
              className={`flex max-w-full items-center gap-1.5 rounded-lg border border-dashed px-2 py-1 text-xs ${
                'border-tone-apricot-ink/40 text-tone-apricot-ink'
              }`}
            >
              <FileWarning size={12} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{att.filename}</span>
              <span className={quiet}>{formatBytes(att.size_bytes)}</span>
              <span className="shrink-0">
                {SKIPPED_REASON_LABEL[att.skipped_reason] || 'Not stored'}
              </span>
            </span>
          )
        }
        return (
          <span
            key={att.id}
            className={`flex max-w-[15rem] items-center gap-1 rounded-lg border pl-2 pr-1 text-xs transition-colors ${chip}`}
          >
            <button
              type="button"
              onClick={() => onOpen?.(att)}
              title={`${att.filename} · ${formatBytes(att.size_bytes)}`}
              className="flex min-w-0 items-center gap-1.5 py-1 text-left max-md:min-h-[44px]"
            >
              <AttachmentIcon
                mimeType={att.mime_type}
                filename={att.filename}
                size={12}
                className="shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">{att.filename}</span>
              <span className={`shrink-0 ${quiet}`}>{formatBytes(att.size_bytes)}</span>
            </button>
            <button
              type="button"
              onClick={() => download(att)}
              disabled={busy === att.id}
              aria-label={`Download ${att.filename}`}
              title="Download"
              className="grid shrink-0 place-items-center rounded p-1.5 hover:bg-un1t-control disabled:opacity-60 max-md:h-11 max-md:w-11"
            >
              <Download size={14} aria-hidden="true" />
            </button>
          </span>
        )
      })}
      {failed && (
        <p className="w-full text-xs text-tone-rose-ink" role="alert">
          {failed}
        </p>
      )}
    </div>
  )
}

/**
 * The QUIET half of EMAIL-DELIVERY.1 — one short phrase on the meta line the
 * bubble already has, in the same muted ramp. Confirming that the normal thing
 * happened normally must never compete for attention with the panel below,
 * which is the whole reason that feature exists. There is deliberately NO
 * counterpart for a message with no event yet: that renders as the bare
 * "Sent to …" it always did.
 *
 * 🔴 IT RENDERS `delivery.label`, AND IT USED TO RENDER THE WORD "Delivered".
 * That was correct while `delivered` was the only quiet outcome. MAILBOX-
 * CONNECT.7 then added a second one — "Not tracked", for a send over the
 * mailbox's own SMTP, which no provider event can EVER confirm — and this
 * component still printed "Delivered" for it, so the one row in the thread
 * that can never be confirmed was the row asserting confirmation hardest. The
 * lib had been careful and the component threw the care away. Read the label;
 * do not restate it here.
 *
 * The tick is reserved for a genuine confirmation, so an operator can scan for
 * it. Anything else says its piece in words, with the lib's sentence as the
 * title — that sentence is the only place the REASON nothing was confirmed is
 * written down.
 */
export function DeliveryMarker({ delivery, message }) {
  const confirmed = delivery.status === 'delivered'
  const stamp = deliveryTimestamp(message)
  const title = confirmed
    ? (stamp ? `Delivered ${stamp}` : 'Delivered')
    : (delivery.detail || delivery.label)
  return (
    <span className="inline-flex items-center gap-0.5" title={title}>
      {confirmed && <Check size={11} className="shrink-0" aria-hidden="true" />}
      {delivery.label}
    </span>
  )
}

/**
 * "Sent from the mail client" (MAILBOX-COEXIST.1).
 *
 * Its own line above the envelope, in the shape ForwardedMarker already
 * established, because it changes how the whole bubble reads: this reply is in
 * the CRM's record but was never in the CRM's hands, so there is no author to
 * ask, no delivery to chase and no draft to look back at. On the muted meta
 * line it would be one clause among four and skim past.
 */
export function SendOriginMarker({ origin }) {
  if (!origin) return null
  return (
    <p
      className="mb-1 flex items-center gap-1.5 text-xs text-un1t-subtle"
      title={origin.detail}
    >
      <ExternalLink size={11} className="shrink-0" aria-hidden="true" />
      {origin.label}
    </p>
  )
}

/**
 * The LOUD half. A failed reply gets its own panel OUTSIDE the bubble, full
 * width, in a colour nothing else in the thread uses.
 *
 * Why not a chip on the bubble: the bubble is a dark accent block whose whole
 * visual language says "we answered them". A small marker on it reads as
 * decoration on a message that looks handled. This breaks the rhythm of the
 * thread instead — which is the accurate signal, because the operator's mental
 * model ("I replied, that's done") is exactly what is wrong.
 *
 * Three lines, in the order an operator needs them: WHAT happened, WHAT TO DO,
 * and then the provider's own words — which is where "mailbox full" and "no
 * such address" actually differ, and why the raw text is shown rather than
 * summarised away.
 */
export function DeliveryFailureNotice({ delivery, stamp }) {
  const alarm = delivery.tone === 'alarm'
  const Icon = alarm ? MailX : ShieldX
  const box = alarm
    ? 'border-tone-rose-ink/40 bg-tone-rose text-tone-rose-ink'
    : 'border-tone-apricot-ink/40 bg-tone-apricot text-tone-apricot-ink'

  return (
    <div className={`rounded-xl border px-4 py-3 ${box}`}>
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <Icon size={12} className="shrink-0" aria-hidden="true" />
        {delivery.headline}
      </p>
      <p className="mt-1 text-xs">{delivery.advice}</p>
      {delivery.detail && (
        // The provider's exact words, not our paraphrase of them.
        <p className="mt-1.5 break-words text-xs opacity-90">{delivery.detail}</p>
      )}
      {stamp && <p className="mt-1.5 text-xs opacity-75">Reported {stamp}</p>}
    </div>
  )
}

/**
 * "<address> joined this thread" (EMAIL-PARTICIPANTS.8).
 *
 * A thread EVENT, rendered between the bubbles rather than inside one: someone
 * joining is a fact about the conversation that happens to be datable to a
 * message, and putting it in the bubble would read as something its author
 * did. Centred and quiet for the same reason — it is punctuation in the
 * thread, not correspondence.
 *
 * The addresses come from joinPointsByMessage(), which never reads
 * `bcc_emails`: a Bcc'd person is not visibly on the thread, and a marker
 * naming them would leak the Bcc to everyone reading the conversation.
 */
export function JoinMarkers({ addresses }) {
  if (!addresses || addresses.length === 0) return null
  return (
    <div className="space-y-1 px-4 py-1.5">
      {addresses.map(address => (
        <p
          key={address}
          className="flex items-center justify-center gap-1.5 text-xs text-un1t-subtle"
        >
          <UserPlus size={11} className="shrink-0" aria-hidden="true" />
          {address} joined this thread
        </p>
      ))}
    </div>
  )
}

/**
 * A message's real envelope, COLLAPSED BY DEFAULT (EMAIL-PARTICIPANTS.8,
 * replacing EMAIL-CC.1's always-open recipient lines).
 *
 * The lines themselves come from messageEnvelope() (src/lib/conversation-display.js),
 * which is where the rules about what an envelope contains live — including
 * why the To is unconditional, and the sentence attached to a Bcc. This
 * component decides only how they are shown.
 *
 * Collapsed, because an envelope permanently open on every bubble is what
 * every mail client learned not to do — three lines of addresses above two
 * lines of message, and an operator stops reading either. One click and it is
 * the real header.
 *
 * BCC IS THE EXCEPTION AND STAYS AT THE TOP LEVEL, never behind the toggle. It
 * is the highest-consequence line on a message in this system — there is a
 * whole invariant about a Bcc address never re-entering a recipient list — so
 * putting it one click further away is the wrong direction even with the lock
 * and the sentence retained. It is also rare, so on an ordinary message this
 * costs nothing and keeps the thing that matters in front of the operator.
 *
 * The split is on `staffOnly`, which messageEnvelope() already sets, rather
 * than on the literal key 'bcc': the flag means "this line is not what the
 * recipients saw", and any future line carrying it wants the same treatment.
 *
 * Bcc lives here and nowhere else: never on the header's participant list,
 * never a join marker. On the accent bubble the muted ramp is unreadable,
 * hence the two colour sets.
 */
export function MessageEnvelope({ message }) {
  const [open, setOpen] = useState(false)
  const lines = messageEnvelope(message)
  if (lines.length === 0) return null

  const collapsible = lines.filter(l => !l.staffOnly)
  const alwaysOn = lines.filter(l => l.staffOnly)

  const label = 'text-un1t-subtle'
  const body = 'text-un1t-subtle'
  const toggle = 'text-un1t-subtle hover:text-un1t-text'

  const renderLine = (line) => (
    <p key={line.key} className={`flex flex-wrap items-baseline gap-x-1.5 text-xs ${body}`}>
      <span className={`inline-flex items-center gap-1 font-medium ${label}`}>
        {line.staffOnly && <Lock size={9} className="shrink-0" aria-hidden="true" />}
        {line.label}
      </span>
      <span className="break-all">{line.addresses.join(', ')}</span>
      {line.note && <span className={label}>· {line.note}</span>}
    </p>
  )

  return (
    <div className="mb-1">
      {collapsible.length > 0 && (
        <>
          {/* NAMED BY ITS MESSAGE, not just "Details". A twenty-message thread
              renders twenty of these, and a screen reader listing twenty
              identically-named buttons gives no way to tell which message each
              one opens — on the surface whose entire purpose is making it
              obvious WHICH message came from whom. The visible label stays
              short; the accessible name carries the sender. */}
          <button
            type="button"
            onClick={() => setOpen(v => !v)}
            aria-expanded={open}
            aria-label={`${open ? 'Hide details for' : 'Details for'} the message from ${message?.from_email || 'an unknown sender'}`}
            className={`text-xs max-md:min-h-[44px] ${toggle}`}
          >
            {open ? 'Hide details' : 'Details'}
          </button>
          {open && <div className="mt-1 space-y-0.5">{collapsible.map(renderLine)}</div>}
        </>
      )}
      {/* After the collapsible group so an expanded envelope reads in header
          order — From, To, Cc, then Bcc — and before the body either way. */}
      {alwaysOn.length > 0 && (
        <div className={`space-y-0.5 ${collapsible.length > 0 ? 'mt-1' : ''}`}>
          {alwaysOn.map(renderLine)}
        </div>
      )}
    </div>
  )
}

/** The attachment list itself could not be loaded — say so, don't imply none. */
export function AttachmentsUnavailableNotice() {
  return (
    <p className="flex items-center gap-1.5 border-t border-un1t-border bg-tone-apricot px-4 py-2 text-xs text-tone-apricot-ink">
      <FileWarning size={12} className="shrink-0" aria-hidden="true" />
      Attachments could not be loaded for this conversation. Messages sent with files may look as though
      they had none.
    </p>
  )
}

/**
 * "Forward" on one message (EMAIL-FORWARD.1).
 *
 * Per-message rather than one control on the thread, because a forward is OF a
 * message — a button at the bottom of the pane would have to ask "which one?",
 * and the answer to that is the click that just happened.
 *
 * NEVER RENDERED ON AN INTERNAL NOTE. canForwardMessage() says so and the
 * route refuses one anyway; the two are deliberately independent, because this
 * is the affordance and that is the gate.
 */
export function ForwardAction({ message, onForward }) {
  if (!onForward || !canForwardMessage(message)) return null
  return (
    <button
      type="button"
      onClick={() => onForward(message)}
      className={`inline-flex items-center gap-1 text-xs max-md:min-h-[44px] ${
        'text-un1t-subtle hover:text-un1t-text'
      }`}
    >
      <Forward size={11} className="shrink-0" aria-hidden="true" />
      Forward
    </button>
  )
}

/** "Forwarded the message from …" — only on a message that IS a forward. */
export function ForwardedMarker({ label }) {
  if (!label) return null
  return (
    <p className="mb-1 flex items-center gap-1.5 text-xs text-un1t-subtle">
      <Forward size={11} className="shrink-0" aria-hidden="true" />
      {label}
    </p>
  )
}

/**
 * The initial avatar on a flat message's header row (MAIL-REFINE.1 02). Staff
 * side (replies, notes) is the dark "me" tile; the counterparty is light with
 * a hairline ring. Decorative — the sender's name is always beside it.
 */
export function MessageAvatar({ me, label }) {
  return (
    <span
      aria-hidden="true"
      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${
        me ? 'bg-un1t-accent text-un1t-bg' : 'bg-un1t-control text-un1t-text'
      }`}
    >
      {initialsOf(label)}
    </span>
  )
}
