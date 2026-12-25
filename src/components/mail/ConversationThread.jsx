'use client'

// EMAIL-TICKET.4 — the thread pane: the conversation's header, its correspondence in
// order, and the lifecycle control.
//
// THE ONE THING THIS FILE MUST NEVER GET WRONG
// An internal note is stored with direction='outbound' — same as a real sent
// reply. It is rendered here as a full-width amber panel with the words
// "Internal note — not sent to the member" on it, so it can never be mistaken
// for correspondence the member received, and a real reply can never be
// mistaken for a private note. messageKind() (lib/conversation-display.js) makes the
// call; this file only paints it. Notes are PLAIN TEXT — they never go
// through the HTML path below, whatever the payload says.
//
// HTML RENDERING (EMAIL-TICKET.5)
// This file receives `html_document`: a COMPLETE document, already sanitised
// server-side by src/lib/email-html.js and ready to be handed to an iframe's
// srcdoc. It never sees raw html_body, never sanitises anything, and never
// imports the sanitiser — that would ship sanitize-html and its postcss tree
// to the browser and invite someone to sanitise client-side, where it proves
// nothing. React's raw-HTML escape hatch is not used here or anywhere in src/.
//
// The two security-critical literals below (the sandbox attribute and the
// show-images swap) are asserted against this file's source in
// src/lib/email-html.test.js, because a quiet edit to either removes a whole
// layer of protection without breaking anything visible.
//
// ATTACHMENTS (EMAIL-ATTACH-PREVIEW.1)
// A message's files render as CHIPS — icon, name, size — and nothing else. No
// attachment's bytes are ever rendered inside the thread: clicking a chip opens
// ./AttachmentPreview, which is where the one open file lives, and the chip's
// own download button is the path that has to work for every type. Which types
// may be previewed at all is the SERVER's answer (`preview_kind` on the
// attachment row); this file never forms that judgement.
//
// IT IS AN EMAIL INBOX, SO IT HAS TO READ LIKE ONE (EMAIL-PARTICIPANTS.8)
// On 2026-08-12 a conversation whose requester_email was a council's rates office
// was forwarded internally to a named officer, who replied. Every message
// afterwards was with her — and this pane still showed the rates office in the
// header, with nothing anywhere saying a new person had joined. The operator
// answered the wrong name, opened a second conversation, and sent the same reply
// twice. Tasks 2-7 fixed who a reply REACHES; none of that is visible, so none
// of it would have stopped this. Three things here are the visible half:
//   • the header names the LIVE audience (ThreadParticipants), not the address
//     the first message happened to arrive from;
//   • every message can show its real envelope (MessageEnvelope), so a reply
//     from a different person at the same organisation cannot look identical
//     to one from the requester;
//   • the message somebody first appears on is marked (JoinMarkers), so the
//     change of counterparty has a place on the page rather than being
//     something you work out by comparing addresses.
// None of it is stored: it is derived from the messages already on screen.

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  Lock, AlertCircle, MailCheck, ImageOff, Maximize2, Minimize2, Paperclip,
} from 'lucide-react'
import { Loading } from '@/components/ui'
import AttachmentPreview from './AttachmentPreview'
import {
  requesterLabel,
  messageKind,
  messageTimestamp,
  relativeTime,
  deliveryMeta,
  deliveryTimestamp,
  threadSignature,
  forwardedMarker,
  sendOriginMeta,
} from '@/lib/mail/conversation-display'
// MAIL-REFINE.1 (02) — the flat-thread helpers live beside the rest of the
// Mail vocabulary. Pure module (no 'use client', no DOM) so this import adds
// no weight; the layering is fine because Mail is the only surface that
// mounts this pane (RETIRE-TICKETS.1).
import {
  defaultExpandedMessageId,
  messageSnippet,
  collapsedSenderLabel,
} from '@/components/mail/mail-vocabulary'
// MAIL-DOCK.1 — the frame's height is context-sized now (dock/full/legacy
// default), and the operator's Expand choice persists. Both decisions live
// in the pure preferences module; this file only reads them.
import {
  frameHeightClass,
  readBodyExpanded,
  writeBodyExpanded,
} from '@/components/mail/mail-preferences'
import { joinPointsByMessage } from '@/lib/mail/conversation'
import { splitQuotedText } from '@/lib/mail-quote'
import { readableText } from '@/lib/mail-entities'
import ReplyBox from './ReplyBox'
import ThreadHeader from './ThreadHeader'
import PersonPanel from './PersonPanel'
import { useWideMail } from './use-mail-layout'
import {
  UnsafeHtmlNotice, HtmlOmittedNotice, Attachments, DeliveryMarker, SendOriginMarker, DeliveryFailureNotice,
  JoinMarkers, MessageEnvelope, AttachmentsUnavailableNotice, ForwardAction, ForwardedMarker, MessageAvatar,
} from './thread-parts'

export default function ConversationThread({
  hasSelection,
  conversation,
  messages = [],
  // MAIL-REFINE.2 — [{id, subject, merged_at}] per conversation merged into
  // this one; the divider above each absorbed group is keyed off it.
  mergedSources = [],
  onOpenMergedInto,
  // EMAIL-CC.1 — { to, mode } as the server derived it, or null. Handed
  // straight to the composer, which must never re-derive it from `messages`:
  // a second implementation is a second chance to include a bcc address.
  replyRecipients = null,
  // EMAIL-ATTACH.1 — the attachment query failed. The thread below is complete;
  // the FILE lists on it are not, and saying nothing would render as "no files".
  attachmentsUnavailable = false,
  loading = false,
  error,
  onBack,
  // (RETIRE-TICKETS.2 — the onStatusChange/onAssign/onMerge prop family left
  // with the deleted controls fallback; their routes are gone.)
  onSend,
  sending = false,
  // EMAIL-PARTICIPANTS.7 — takes ONE address off the reply audience, stickily.
  // Owned by the inbox like every other mutation here: the audience is derived
  // server-side and re-read, so reflecting a removal is a thread refresh, and
  // this pane has no refresh of its own. Its failures land in `error` above.
  onRemoveRecipient,
  // …and puts one back. Same path, same guards; the participants route is the
  // only thing that writes the exclusion either way.
  onRestoreRecipient,
  participantSaving = false,
  // EMAIL-FORWARD.1 — opens the forward composer for ONE message. Owned by the
  // inbox (like compose), because a forward is a modal over the whole surface
  // rather than something a bubble can render inside itself.
  onForward,

  // ── MAIL-TRIAL.B — three slots, so a SECOND surface can reuse this pane ──
  //
  // The Mail surface (/communications/mail) is an inbox-shaped alternative to
  // the conversation queue, running against the same rows for the trial. Everything
  // below the header — the thread, the HTML sandbox, attachments, the delivery
  // marker, the mail-client marker, join markers, the composer — is identical
  // on both and must stay ONE implementation: this file already carries two
  // security-critical literals that src/lib/email-html.test.js asserts against
  // its own source, and a copy of it would be a copy with nothing asserting
  // those. (This codebase has been bitten by exactly that: two restatements of
  // deliveryMeta drifted inside a week.)
  //
  // What genuinely differs is the conversation-only CHROME, so that is what became a
  // slot. Each prop is a node to render in that position, or null/undefined
  // for nothing. MAIL-ARCH.2 removed the last `undefined → conversation chrome`
  // fallbacks (the statusMeta lifecycle chip, the priority chip, the "Select a
  // conversation" empty state): MailThread is the only mounter and always passes
  // its own node for every slot, the conversation queue that rendered the fallbacks
  // is deleted (RETIRE-TICKETS.1), nothing writes `priority` (every row in
  // prod is 'normal', which priorityMeta already mapped to no chip), and a
  // fallback nobody can reach is the dead code this sweep exists to remove.
  //
  // The names are deliberately about POSITION, not about either surface —
  // this file must not learn which screen is asking.
  statusChip,   // beside the subject: the caller's own chip (Mail: Spam / Archived / Needs reply)
  controls,     // under the header: status + owner + duplicate rows
  // MAIL-REFINE.1 (03) — between the header and the correspondence: the
  // caller's own notice strip (Mail puts its related-conversations nudge
  // here). Same undefined/null/node contract as the other slots; the conversation
  // chrome never had anything in this position, so undefined renders nothing.
  banner,
  // MAIL-READER.1 (05) — the same two slots again, in the ONE-LINE shape the
  // folded header has room for. Reading mode replaces the whole header block
  // with a single line, so the caller's three icon actions and its full nudge
  // chip do not fit — and this file must not learn how to shrink either, for
  // the same reason it does not know what the full ones contain.
  //
  //   compactControls — the ONE action worth keeping in front of an operator
  //                     who is writing (Mail passes Archive, which on that
  //                     surface IS the work). Everything else is one caret
  //                     press away.
  //   compactBanner   — the nudge as a count, e.g. "1 other". Same chip, same
  //                     role="status"; its actions live in its title and on
  //                     the unfolded header.
  //
  // Absent, the folded line simply renders neither — a caller that never
  // passes them still gets reading mode, just without those two pieces.
  compactControls,
  compactBanner,
  emptyState,   // with no selection: the caller's own empty state
  // Forwarded verbatim to the composer — the one sentence in there written in
  // the conversation lifecycle's vocabulary. See ReplyBox.jsx.
  archivedHint,
  // MAIL-DOCK.1 — which window the thread is rendering into ('dock' |
  // 'full'). Only the email frames read it (via frameHeightClass); absent,
  // they keep the exact heights they had before the dock existed, which is
  // what every render without the prop still gets.
  frameSize,
  // MAIL-DOCK.1 — the composer opens as a slim pill until clicked (or until
  // a saved draft auto-expands it). Default false: every pre-dock caller and
  // test keeps the always-open composer byte-for-byte.
  replyStartCollapsed = false,
  // MAIL-DOCK.1 audit A1 — any overlay that owns Escape must be visible to
  // MailSurface's keyboard guard, or the same keydown that closes the
  // attachment preview also closes the whole reader card (the house Modal
  // has no focus trap and stops no propagation).
  onOverlayOpenChange,
}) {
  const endRef = useRef(null)
  // EMAIL-ATTACH-RACE.1 — scroll on a NEW message, not on every re-read.
  // The thread now re-reads itself every few seconds while it is settling, so
  // keying this on `messages` (a fresh array each time) would yank an operator
  // back to the bottom mid-read. An attachment row landing on a message that
  // is already on screen is precisely the case where nothing should move.
  const threadKey = threadSignature(messages)
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [threadKey])

  // EMAIL-ATTACH-PREVIEW.1 — the attachment overlay is owned HERE, not by the
  // message that holds the file: exactly one may be open at a time, it must
  // cover the whole pane rather than a bubble, and switching conversations has to
  // close it. Only the row is held; the signed URL is minted by the overlay
  // when it opens and lives no longer than it does.
  const [openAttachment, setOpenAttachment] = useState(null)
  useEffect(() => {
    onOverlayOpenChange?.(!!openAttachment)
    return () => onOverlayOpenChange?.(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report open-state changes only
  }, [openAttachment])
  const conversationId = conversation?.id
  useEffect(() => { setOpenAttachment(null) }, [conversationId])

  // MAIL-REFINE.1 (02) — which messages are open. Only the NEWEST message
  // expands by default (defaultExpandedMessageId); everything older collapses
  // to a single line until tapped. `overrides` holds only what the operator
  // has explicitly toggled, keyed by message id, so a poll delivering a new
  // message naturally collapses the previous newest (it loses its default)
  // without touching anything the operator opened by hand. Reset on conversation
  // switch — message ids are globally unique, but a stale map is still a
  // stale map.
  const [expandOverrides, setExpandOverrides] = useState({})
  useEffect(() => { setExpandOverrides({}) }, [conversationId])
  const newestId = defaultExpandedMessageId(messages)
  const isMessageExpanded = (id) => expandOverrides[id] ?? (id === newestId)
  const toggleMessage = (id) =>
    setExpandOverrides(prev => ({ ...prev, [id]: !(prev[id] ?? (id === newestId)) }))

  // EMAIL-CONTACT-CHIP.2 — "Add to contacts" on an unlinked thread. Every
  // other mutation on this pane (status, assign, merge, participants) is a
  // callback prop the INBOX owns, because the actual write has to happen
  // exactly once no matter which of the two surfaces is rendering this file.
  // A callback here would need BOTH TicketInbox and MailSurface — owned by
  // other agents on this branch — to wire it up, so this one mutation is
  // self-contained instead: it POSTs its own route and holds the result in
  // local state, same shape as openAttachment above (reset on conversation change,
  // never mixed with another conversation's result).
  const [linkedContact, setLinkedContact] = useState(null)
  const [linkingContact, setLinkingContact] = useState(false)
  const [linkContactError, setLinkContactError] = useState(null)
  useEffect(() => {
    setLinkedContact(null)
    setLinkingContact(false)
    setLinkContactError(null)
  }, [conversationId])

  // ── MAIL-READER.1 (05) — READING MODE ──────────────────────────────────
  //
  // Richard chose this over "scroll only" and "fold on demand". When the
  // composer is expanded AND the operator focuses it, the header folds to one
  // line: subject, sender, the nudge as a count, Archive, and a caret. The
  // pane is short; a header the operator has stopped reading is the cheapest
  // thing on it to spend.
  //
  // NOTHING MOVES THAT THE OPERATOR DID NOT ACT ON. That is the whole rule,
  // and it is why the state lives HERE rather than in the composer: the three
  // exits (the composer collapsing, the caret, scrolling the thread back to
  // the top) are facts about three different children, and only their common
  // parent can hold them all.
  //
  //   • `reading`          — is the header folded right now.
  //   • `manuallyUnfolded` — the operator pressed the caret, so a focus must
  //     NOT re-fold it. It sticks until the composer collapses back to the
  //     pill, which is the one event that means "I am done writing". Without
  //     it, the caret would be a no-op: unfolding puts focus nowhere near the
  //     textarea, but the very next click into it would fold it straight back
  //     and read as the header refusing to stay open.
  //
  // Reset on conversation switch alongside every other piece of per-conversation
  // state above — a fold belongs to the thread it was made on.
  const [reading, setReading] = useState(false)
  const [manuallyUnfolded, setManuallyUnfolded] = useState(false)
  useEffect(() => {
    setReading(false)
    setManuallyUnfolded(false)
  }, [conversationId])

  // Focusing the composer is what enters reading mode. It arrives from
  // ReplyBox's textarea, so it already means "expanded" — a collapsed pill has
  // no textarea to focus. Expanding ALONE does not fold: clicking Reply and
  // then reading on is not writing.
  function handleComposerFocus() {
    if (!manuallyUnfolded) setReading(true)
  }

  // The composer collapsing back to the pill ends reading mode AND clears the
  // manual unfold: the next time the operator opens the composer and focuses
  // it, they get the fold again.
  function handleComposerCollapsedChange(collapsed) {
    if (collapsed) {
      setReading(false)
      setManuallyUnfolded(false)
    }
  }

  // The caret. Unfolds, and says so stickily.
  function unfoldHeader() {
    setReading(false)
    setManuallyUnfolded(true)
  }

  // Scrolling the thread back to its top unfolds too — going back to the start
  // of the correspondence is reading, not writing. Only while folded, and only
  // at exactly the top: a scroll event anywhere else is the operator moving
  // through the thread with the composer focused, which is the state this mode
  // exists for.
  function handleThreadScroll(e) {
    if (reading && e.currentTarget.scrollTop === 0) setReading(false)
  }

  async function handleLinkContact() {
    if (!conversationId || linkingContact) return
    setLinkingContact(true)
    setLinkContactError(null)
    try {
      const res = await fetch(`/api/email/mail/${conversationId}/link-contact`, { method: 'POST' })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.success) {
        setLinkContactError(body?.error || 'Could not add this contact. Try again.')
        return
      }
      setLinkedContact(body.data?.contact || null)
    } catch {
      setLinkContactError('Could not add this contact. Try again.')
    } finally {
      setLinkingContact(false)
    }
  }

  const wide = useWideMail()
  if (!hasSelection) return emptyState ?? null

  // Only in the column layout: the full-screen reader is a single reading column.
  const detailsBeside = wide && frameSize === 'dock' && !!conversation

  const name = requesterLabel(conversation)
  // EMAIL-CONTACT-CHIP.2 — the conversation's own embed wins; local state only fills
  // in right after a successful link, before the next full fetch replaces
  // `conversation` with the server's own copy (which will carry `contact` too).
  const effectiveContact = conversation?.contact?.id ? conversation.contact : linkedContact
  // EMAIL-FORWARD.1 — so a forward's bubble can name the message it passed on.
  // Built once per render rather than inside the map, which would be quadratic
  // on a thread at the 200-message cap.
  const messagesById = new Map(messages.map(m => [m.id, m]))
  // MAIL-REFINE.2 — the "Merged in" divider renders ONCE per absorbed
  // conversation, above its first message in display order. Provenance is on
  // the rows (merged_from_ticket_id, mig 536); the subject comes from
  // mergedSources and degrades to generic wording when unresolvable.
  const mergedSubjectById = new Map((mergedSources || []).map(t => [t.id, t.subject]))
  const mergedDividerAt = new Map()
  for (const m of messages) {
    const from = m.merged_from_ticket_id
    if (from && !mergedDividerAt.has(from)) mergedDividerAt.set(from, m.id)
  }
  const mergedCountBySource = new Map()
  for (const m of messages) {
    if (m.merged_from_ticket_id) {
      mergedCountBySource.set(m.merged_from_ticket_id,
        (mergedCountBySource.get(m.merged_from_ticket_id) || 0) + 1)
    }
  }
  // EMAIL-PARTICIPANTS.8 — message id → the addresses first seen on it. Pure,
  // derived, and computed once per render for the same reason as the map above.
  const joinPoints = joinPointsByMessage(messages)

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ThreadHeader
        reading={reading}
        onUnfold={unfoldHeader}
        conversation={conversation}
        name={name}
        replyRecipients={replyRecipients}
        contact={effectiveContact}
        onBack={onBack}
        onLinkContact={handleLinkContact}
        linkingContact={linkingContact}
        linkContactError={linkContactError}
        statusChip={statusChip}
        controls={controls}
        banner={banner}
        compactControls={compactControls}
        compactBanner={compactBanner}
        detailsBeside={detailsBeside}
      />

      {/* Thread — MAIL-REFINE.1 (02): flat full-width messages separated by
          hairlines, not chat bubbles. Each message owns its padding and its
          bottom border; the container only scrolls.

          MAIL-READER.1 — `min-h-0` is what makes THIS the part that absorbs the
          card's height. Without it a flex item's automatic minimum size is its
          content, so a composer that had grown would push the thread out of the
          card rather than be capped by its own max-h. */}
      <div className="min-h-0 flex-1 overflow-y-auto bg-un1t-bg" onScroll={handleThreadScroll}>
        {loading && messages.length === 0 ? (
          <Loading label="Loading thread…" />
        ) : messages.length === 0 ? (
          // Only claim the thread is empty when we actually loaded it — the
          // error banner below owns the "we could not read it" case.
          !error && (
            <p className="py-6 text-center text-xs text-un1t-subtle">
              No messages on this conversation yet.
            </p>
          )
        ) : (
          messages.map(m => (
            // The marker is a sibling of the message, not part of it: someone
            // joining is a fact about the THREAD that happens to be datable to
            // a message, and putting it inside the message would attribute it
            // to whoever wrote that message.
            <Fragment key={m.id}>
              {[...mergedDividerAt.entries()]
                .filter(([, firstId]) => firstId === m.id)
                .map(([sourceId]) => (
                  <div
                    key={`merged-${sourceId}`}
                    data-testid="merged-in-divider"
                    className="flex items-center gap-2 border-b border-un1t-border bg-un1t-surface px-4 py-2 text-xs text-un1t-subtle"
                  >
                    <span aria-hidden="true">⛓</span>
                    <span className="min-w-0 truncate">
                      Merged in{mergedSubjectById.get(sourceId)
                        ? <>: <span className="font-semibold text-un1t-text">“{mergedSubjectById.get(sourceId)}”</span></>
                        : ' from another conversation'}
                      {' · '}
                      {mergedCountBySource.get(sourceId)} message{mergedCountBySource.get(sourceId) === 1 ? '' : 's'}
                    </span>
                  </div>
                ))}
              <JoinMarkers addresses={joinPoints.get(m.id)} />
              <ThreadMessage
                message={m}
                conversation={conversation}
                conversationId={conversationId}
                expanded={isMessageExpanded(m.id)}
                onToggle={() => toggleMessage(m.id)}
                onOpenAttachment={setOpenAttachment}
                onForward={onForward}
                messagesById={messagesById}
                frameSize={frameSize}
              />
            </Fragment>
          ))
        )}
        <div ref={endRef} />
      </div>

      <AttachmentPreview
        conversationId={conversationId}
        attachment={openAttachment}
        onClose={() => setOpenAttachment(null)}
      />

      {attachmentsUnavailable && <AttachmentsUnavailableNotice />}

      {error && (
        <p
          className="flex items-center gap-1.5 border-t border-un1t-border bg-tone-rose px-4 py-2 text-xs text-tone-rose-ink"
          role="alert"
        >
          <AlertCircle size={12} className="shrink-0" />
          {error}
        </p>
      )}

      {/* NO COMPOSER ON A TOMBSTONE (EMAIL-MERGE.6).
          The reply route gates on loadConversationForUser, which deliberately does
          not care whether a conversation has been merged — so a reply sent from here
          WOULD reach the member and would then be filed on a conversation
          scopeToUnmerged hides from every queue and count. That is the
          duplicate-reply failure this whole feature exists to end, wearing the
          feature's own hat, and merging now LEAVES the operator on this conversation
          (so the undo stays reachable), which puts them in front of that box.
          The correspondence lives on the survivor; so does replying to it. */}
      {conversation?.merged_into_id ? (
        <p className="border-t border-un1t-border px-4 py-3 md:px-5 text-xs text-un1t-subtle">
          This conversation was merged, so it is read-only.{' '}
          {onOpenMergedInto ? (
            // MAIL-REFINE.2 — the pointer is a VERB, not a sentence: mobile
            // got a tappable banner, web's dead-end text was the gap.
            <button
              type="button"
              className="font-semibold text-un1t-text underline"
              onClick={() => onOpenMergedInto(conversation.merged_into_id)}
            >
              Open the conversation it lives in now →
            </button>
          ) : (
            'Open the conversation it was merged into to reply.'
          )}
        </p>
      ) : (
        /* Keyed on the conversation so switching conversations REMOUNTS the composer.
           Its draft text, reply/note mode, added Cc/Bcc and attached files are
           all local state — carried across a switch, member A's half-written
           reply (and Bcc chips) would send to member B's requester
           (TICKET-COMPOSER-LEAK.1, pinned in ConversationThread.composer-reset.test.jsx).
           The inbox already clears the server-derived replyRecipients on
           switch; this is the same rule for the operator-typed half. */
        <ReplyBox
          key={conversationId}
          conversation={conversation}
          startCollapsed={replyStartCollapsed}
          replyRecipients={replyRecipients}
          onSend={onSend}
          onRemoveRecipient={onRemoveRecipient}
          onRestoreRecipient={onRestoreRecipient}
          participantSaving={participantSaving}
          sending={sending}
          archivedHint={archivedHint}
          reading={reading}
          onComposerFocus={handleComposerFocus}
          onCollapsedChange={handleComposerCollapsedChange}
        />
      )}
    </div>
    {detailsBeside && (
      <PersonPanel
        // A list row does not carry the account or the contact, so until the
        // thread arrives they are not known, rather than missing.
        loading={loading && messages.length === 0}
        conversation={conversation}
        name={name}
        contact={effectiveContact}
        onLinkContact={handleLinkContact}
        linkingContact={linkingContact}
        linkContactError={linkContactError}
      />
    )}
    </div>
  )
}

// The show-images swap, and the ONLY thing this file does to the sanitised
// document. Both halves are renames of values the server already proved to be
// absolute http(s) URLs and already HTML-escaped:
//   ` data-original-src="` → ` src="`   (a blocked <img>)
//   `x-un1t-blocked:`      → ``         (a blocked CSS url())
// See src/lib/email-html.js. Anything cleverer than a rename here — a parse, a
// regex over the whole document — is a change to the security model.
const UNBLOCK_IMG_FROM = ' data-original-src="'
const UNBLOCK_IMG_TO = ' src="'
const UNBLOCK_CSS_PREFIX = 'x-un1t-blocked:'

function showImagesIn(doc) {
  return String(doc)
    .split(UNBLOCK_IMG_FROM).join(UNBLOCK_IMG_TO)
    .split(UNBLOCK_CSS_PREFIX).join('')
}

/**
 * A stranger's HTML, in a box it cannot get out of.
 *
 * THE SANDBOX ATTRIBUTE IS LAYER 1 AND IT IS WRITTEN OUT LITERALLY BELOW so a
 * reviewer sees it at the point of use. It grants NEITHER `allow-scripts` (so
 * nothing executes, even if the sanitiser were bypassed) NOR
 * `allow-same-origin` (so the frame is an opaque origin that cannot touch this
 * page's DOM, its cookies or the Supabase session). `allow-popups` and its
 * escape are the entire remaining grant, and only so a link an operator clicks
 * actually opens — with no scripts in the frame, nothing can open one by
 * itself.
 *
 * A consequence worth knowing: with no scripts the frame cannot report its own
 * height, so it gets a fixed box that scrolls — vertically, and horizontally
 * for the 600px-wide tables marketing email is built from. The email scrolls
 * inside its box; it never widens the CRM.
 *
 * MAIL-DOCK.1 — the box is sized to the WINDOW it renders in (`frameSize`:
 * dock/full, absent = the pre-dock heights), and the operator's Expand choice
 * persists across messages and sessions (readBodyExpanded/writeBodyExpanded —
 * try/caught both directions in the lib). The lazy initial state is safe
 * because this frame only ever mounts after a client-side fetch delivers a
 * message; nothing about the SANDBOX changes, and nothing here may ever
 * change it — heights move, the sandbox never (email-html.test.js reads the
 * attribute below as code).
 */
function EmailFrame({ html, blockedImages = 0, label, frameSize }) {
  const [showImages, setShowImages] = useState(false)
  const [expanded, setExpanded] = useState(() => readBodyExpanded())

  function toggleExpanded() {
    // Audit A6 — the storage write stays OUTSIDE the updater: StrictMode
    // re-invokes updaters, and a side effect inside one runs twice.
    const next = !expanded
    setExpanded(next)
    writeBodyExpanded(next)
  }

  return (
    <div className="mt-1.5">
      <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        {blockedImages > 0 && (
          <button
            type="button"
            onClick={() => setShowImages(v => !v)}
            className="flex items-center gap-1 text-xs text-un1t-accent hover:underline max-md:min-h-[44px]"
          >
            <ImageOff size={11} className="shrink-0" aria-hidden="true" />
            {showImages ? 'Hide images' : `Show images (${blockedImages})`}
          </button>
        )}
        <button
          type="button"
          onClick={toggleExpanded}
          className="flex items-center gap-1 text-xs text-un1t-subtle hover:text-un1t-text max-md:min-h-[44px]"
        >
          {expanded
            ? <><Minimize2 size={11} className="shrink-0" aria-hidden="true" />Collapse</>
            : <><Maximize2 size={11} className="shrink-0" aria-hidden="true" />Expand</>}
        </button>
        {blockedImages > 0 && !showImages && (
          // Said plainly, because it is a privacy decision made on the
          // member's behalf: a remote image in an email is usually a tracking
          // pixel, and loading it reports the read to a stranger.
          <span className="text-xs text-un1t-subtle">
            Remote images blocked — loading them tells the sender you read this
          </span>
        )}
      </div>
      <iframe
        srcDoc={showImages ? showImagesIn(html) : html}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        loading="lazy"
        title={label}
        className={`w-full rounded-lg border border-un1t-border bg-white ${frameHeightClass(frameSize, expanded)}`}
      />
    </div>
  )
}

/**
 * MAIL-REPLY-QUOTE.1 — the folded chain under a message. A mail client hides
 * the quoted history by default and offers it on demand; this is that pill.
 * Without it, one reply in a five-deep thread renders the whole thread again.
 *
 * `text` is the plain quoted block, `html` a SECOND sanitised srcdoc — never
 * both, and the HTML path goes through EmailFrame above rather than an iframe
 * of its own: there is exactly one sandbox literal in this file, and
 * src/lib/email-html.test.js reads that as code.
 *
 * State is local and per message: opening one message's history says nothing
 * about anyone else's.
 */
function QuotedText({ text, html, frameSize, label }) {
  const [open, setOpen] = useState(false)
  if (!text && !html) return null
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="rounded-full border border-un1t-border bg-un1t-surface px-2.5 py-0.5 text-xs text-un1t-subtle hover:text-un1t-text max-md:min-h-[44px]"
      >
        {open ? 'Hide quoted text' : '··· Show quoted text'}
      </button>
      {open && (html
        ? <EmailFrame html={html} label={`${label}, quoted text`} frameSize={frameSize} />
        : <p className="mt-2 whitespace-pre-wrap break-words border-l-2 border-un1t-border pl-3 text-sm text-un1t-subtle">{text}</p>
      )}
    </div>
  )
}

/**
 * One message, flattened (MAIL-REFINE.1 02): full width, a one-line header
 * (avatar · sender · address · time), hairline underneath — email, not chat.
 * No right-alignment and no bubble for outbound; the dark avatar and the
 * "Sent to …" meta line carry "we said this".
 *
 * ALL BUT THE NEWEST MESSAGE ARRIVE COLLAPSED (`expanded` is decided by the
 * parent): a single line — avatar, sender, snippet, time — on the un1t-surface
 * tint, expanding (and collapsing again) on click. Two things deliberately
 * refuse to collapse away:
 *   • an internal note keeps its amber styling in BOTH states, so a private
 *     line can never be skimmed as correspondence (the one thing this file
 *     must never get wrong — see the file header);
 *   • a delivery FAILURE renders even when its message is collapsed. The loud
 *     panel exists because "I replied, that's done" is exactly the wrong
 *     mental model, and a collapsed row must not make it quietly right again.
 */
function ThreadMessage({ message, conversation, conversationId, expanded, onToggle, onOpenAttachment, onForward, messagesById, frameSize }) {
  const kind = messageKind(message)
  const stamp = messageTimestamp(message.sent_at || message.created_at)
  // MAIL-READER.M2 — decoded HERE, once, before anything reads it.
  //
  // htmlToPlainText runs at INGEST (the Postmark inbound webhook and
  // sent-lane.js both store `TextBody || htmlToPlainText(HtmlBody)`), and
  // until MAIL-READER.M1 it decoded a handful of NAMED entities and no
  // numeric ones — so `&#38;` is sitting in text_body on every row that
  // arrived before that fix, estate-wide. Fixing the ingest path only helps
  // mail that arrives from now on, which is why the phone also decodes at
  // render; this is the desk's half of the same fix, and without it the two
  // surfaces disagreed about the same row.
  //
  // stripInvisibleChars rides along for the reason it does at ingest: a
  // zero-width character decoded out of `&#8204;` is invisible but present.
  //
  // At the derivation and not at the two render sites below, so the QUOTED
  // half gets it too — splitQuotedText runs on this same string.
  const plain = useMemo(() => readableText(message.text_body), [message.text_body])
  const body = plain || '(no text content)'
  // MAIL-REPLY-QUOTE.1 — what the person WROTE, and the chain under it. The
  // note branch below keeps `body` whole: a note is never a reply to mail.
  const split = useMemo(() => splitQuotedText(plain), [plain])
  const textBody = split.body || body
  // Notes never take the HTML path, whatever the payload contains: the route
  // does not emit a document for them, and this guard says so twice.
  const html = kind === 'note' ? null : message.html_document || null
  const forwarded = forwardedMarker(message, messagesById)
  const isNote = kind === 'note'
  const me = kind !== 'inbound'
  const senderLabel = collapsedSenderLabel(message, conversation)
  const avatarLabel = kind === 'outbound' ? (message.author_name || 'Me') : senderLabel
  // EMAIL-DELIVERY.1 — null for "sent, no event yet", which is most messages
  // and every message written before mig 498. Nothing is rendered for it.
  const delivery = kind === 'outbound' ? deliveryMeta(message) : null
  const failure = delivery && delivery.tone !== 'quiet' && (
    <div className="border-b border-un1t-border/60 px-4 py-2">
      <DeliveryFailureNotice delivery={delivery} stamp={deliveryTimestamp(message)} />
    </div>
  )

  if (!expanded) {
    const snippet = messageSnippet(message)
    return (
      <>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded="false"
          aria-label={`Expand the message from ${senderLabel}${stamp ? `, ${stamp}` : ''}`}
          className={`flex w-full items-center gap-2.5 border-b border-un1t-border px-4 py-2 text-left max-md:min-h-[44px] md:px-5 ${
            isNote ? 'bg-tone-apricot' : 'bg-un1t-surface'
          }`}
        >
          <MessageAvatar me={me} label={avatarLabel} />
          {isNote && <Lock size={11} className="shrink-0 text-tone-apricot-ink" aria-hidden="true" />}
          <span className={`min-w-0 flex-1 truncate text-xs ${isNote ? 'text-tone-apricot-ink' : 'text-un1t-subtle'}`}>
            <span className={`font-semibold ${isNote ? 'text-tone-apricot-ink' : 'text-un1t-text'}`}>{senderLabel}</span>
            {isNote && <span className="font-semibold"> · Staff only</span>}
            {snippet && <> — {snippet}</>}
          </span>
          {(message.attachments?.length > 0) && (
            <Paperclip size={11} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
          )}
          <span className="shrink-0 text-xs tabular-nums text-un1t-subtle">
            {relativeTime(message.sent_at || message.created_at)}
          </span>
        </button>
        {failure}
      </>
    )
  }

  if (isNote) {
    return (
      <div className="border-b border-un1t-border bg-tone-apricot px-4 py-3 md:px-5">
        {/* The label line doubles as the collapse control — same click that
            opened it. It stays the first thing on the block either way. */}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded="true"
          aria-label={`Collapse the note by ${senderLabel}${stamp ? `, ${stamp}` : ''}`}
          className="mb-1.5 flex w-full items-center gap-1.5 text-left max-md:min-h-[44px] text-xs font-semibold text-tone-apricot-ink"
        >
          <Lock size={12} className="shrink-0" aria-hidden="true" />
          Internal note — not sent to the member
          <span className="ml-auto shrink-0 font-normal">{stamp}</span>
        </button>
        <p className="whitespace-pre-wrap break-words text-sm text-un1t-text">{body}</p>
        <p className="mt-1.5 text-xs text-un1t-subtle">
          {/* Who left it. On a shared queue an anonymous note is a note you
              cannot ask anyone about. author_name is NULL for anything written
              before mig 493, so the address is still the fallback. */}
          {message.author_name
            ? `Note by ${message.author_name}`
            : (message.from_email || 'Staff')}
        </p>
      </div>
    )
  }

  if (kind === 'outbound') {
    // MAILBOX-COEXIST.1 — null for everything composed in the CRM, which is
    // every outbound row this thread had before Phase 8 polled a Sent folder.
    const origin = sendOriginMeta(message)
    return (
      <>
        <div className="border-b border-un1t-border px-4 py-3 md:px-5">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded="true"
            aria-label={`Collapse the reply from ${message.author_name || 'the studio'}${stamp ? `, ${stamp}` : ''}`}
            className="flex w-full items-center gap-2 text-left max-md:min-h-[44px]"
          >
            <MessageAvatar me label={avatarLabel} />
            <span className="min-w-0 truncate text-sm font-semibold text-un1t-text">
              {message.author_name || 'You'}
            </span>
            {message.from_email && (
              <span className="min-w-0 truncate text-xs text-un1t-subtle">{message.from_email}</span>
            )}
            <span className="ml-auto shrink-0 text-xs text-un1t-subtle">{stamp}</span>
          </button>
          {/* The recipient + delivery facts, quiet, directly under the header
              — the flat layout's replacement for the bubble's meta line. */}
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-un1t-subtle">
            <MailCheck size={12} className="shrink-0" aria-hidden="true" />
            Sent to {message.to_email || 'the member'}
            {message.author_name && ` · Replied by ${message.author_name}`}
            {delivery?.tone === 'quiet' && <>{' · '}<DeliveryMarker delivery={delivery} message={message} /></>}
          </p>
          {/* Above the recipients, because "this was a forward" changes how
              the To line reads: those addresses are a third party, not the
              member. Origin above both: it changes how EVERYTHING under it
              reads, including the absent "Replied by" in the line above —
              a mail-client reply has no CRM author to name, and without this
              marker that gap looks like missing data rather than a fact. */}
          <div className="mt-1.5">
            <SendOriginMarker origin={origin} />
            <ForwardedMarker label={forwarded} />
            <MessageEnvelope message={message} />
            {html ? (
              <EmailFrame
                html={html}
                blockedImages={message.html_blocked_images}
                label={`Reply sent to ${message.to_email || 'the member'}`}
                frameSize={frameSize}
              />
            ) : (
              <p className="whitespace-pre-wrap break-words text-sm text-un1t-text">{textBody}</p>
            )}
            <QuotedText
              text={html ? '' : split.quoted}
              html={html ? message.html_quoted_document : null}
              frameSize={frameSize}
              label={`Reply sent to ${message.to_email || 'the member'}`}
            />
            {message.html_unsafe && <UnsafeHtmlNotice />}
            {message.html_omitted && <HtmlOmittedNotice />}
            <Attachments conversationId={conversationId} attachments={message.attachments} onOpen={onOpenAttachment} />
            <div className="mt-1.5">
              <ForwardAction message={message} onForward={onForward} />
            </div>
          </div>
        </div>
        {failure}
      </>
    )
  }

  return (
    <div className="border-b border-un1t-border px-4 py-3 md:px-5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded="true"
        aria-label={`Collapse the message from ${message.from_email || 'the member'}${stamp ? `, ${stamp}` : ''}`}
        className="flex w-full items-center gap-2 text-left max-md:min-h-[44px]"
      >
        <MessageAvatar me={false} label={senderLabel} />
        <span className="min-w-0 truncate text-sm font-semibold text-un1t-text">{senderLabel}</span>
        {message.from_email && senderLabel !== message.from_email && (
          <span className="min-w-0 truncate text-xs text-un1t-subtle">{message.from_email}</span>
        )}
        <span className="ml-auto shrink-0 text-xs text-un1t-subtle">{stamp}</span>
      </button>
      <div className="mt-1.5">
        {/* THE MEMBER'S OWN Cc. This is the point of capturing it inbound: a
            reply that reaches only the sender, when they copied two
            colleagues, drops those colleagues out of their own conversation. */}
        <MessageEnvelope message={message} />
        {html ? (
          <EmailFrame
            html={html}
            blockedImages={message.html_blocked_images}
            label={`Email from ${message.from_email || 'the member'}`}
            frameSize={frameSize}
          />
        ) : (
          <p className="whitespace-pre-wrap break-words text-sm text-un1t-text">{textBody}</p>
        )}
        <QuotedText
          text={html ? '' : split.quoted}
          html={html ? message.html_quoted_document : null}
          frameSize={frameSize}
          label={`Email from ${message.from_email || 'the member'}`}
        />
        {message.html_unsafe && <UnsafeHtmlNotice />}
        {message.html_omitted && <HtmlOmittedNotice />}
        <Attachments conversationId={conversationId} attachments={message.attachments} onOpen={onOpenAttachment} />
        <div className="mt-1.5">
          <ForwardAction message={message} onForward={onForward} />
        </div>
      </div>
    </div>
  )
}
