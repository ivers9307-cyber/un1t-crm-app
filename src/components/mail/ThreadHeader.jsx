'use client'

// The top of an open conversation: subject, who it is with, which account it
// arrived at, the linked contact and the caller's controls. Split out of
// ConversationThread.jsx, which owns the state and the thread below.

import Link from 'next/link'
import { ArrowLeft, ChevronDown } from 'lucide-react'
import { initialsOf, mailboxLabel } from '@/lib/mail/conversation-display'
import { Button } from '@/components/ui'
import { StageTag } from './PersonPanel'

// MAIL-READER.1 (05) — the header, folded. ONE line where the full
// block is four bands: subject, who it is with, the nudge as a count,
// the caller's one kept action, and the caret back.
//
// It is the same <div> region, not a live region and not a new
// landmark: the fold is a layout change the operator just caused by
// clicking into the composer, and announcing it would talk over the
// thing they clicked into. Nothing here takes focus either — the caret
// is focusable but never focused, because folding must not pull the
// caret out from under a keystroke aimed at the textarea.
//
// NO <h2>. The subject is still the first thing on the line, but a
// heading that appears and disappears as the operator types is a
// document outline that changes shape mid-sentence; the full header
// owns the heading and this line is a status strip.
export default function ThreadHeader({
  reading, onUnfold, conversation, name, replyRecipients, contact,
  onBack, onLinkContact, linkingContact = false, linkContactError = null,
  statusChip, controls, banner, compactControls, compactBanner,
  // The person's details have a column of their own, so they are not repeated here.
  detailsBeside = false,
}) {
  if (reading) {
    return (
      <div className="flex items-center gap-2 border-b border-un1t-border px-4 py-1.5">
        <span className="min-w-0 truncate text-xs font-semibold text-un1t-text">
          {conversation?.subject || '(no subject)'}
        </span>
        {/* The same name and address the full header shows, so folding
            cannot change WHO the operator believes they are writing to —
            the one thing EMAIL-PARTICIPANTS.8 exists to keep true. */}
        <span className="min-w-0 shrink-[2] truncate text-xs text-un1t-subtle">
          {' · '}{name}
          {conversation?.requester_email && <>{' · '}{conversation.requester_email}</>}
        </span>
        {compactBanner}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {compactControls}
          <Button
            variant="ghost"
            size="icon"
            icon={ChevronDown}
            onClick={onUnfold}
            aria-label="Show details"
            aria-expanded="false"
            title="Show details"
            className="max-md:h-11 max-md:w-11"
          />
        </span>
      </div>
    )
  }

  return (
    <div className="border-b border-un1t-border px-4 py-3 md:px-5">
      <div className="flex items-start gap-x-3 gap-y-1 max-md:flex-wrap">
        <Button
          variant="ghost"
          size="sm"
          icon={ArrowLeft}
          onClick={onBack}
          aria-label="Back to the queue"
          className="-ml-3 min-h-[44px] md:hidden"
        >
          Back
        </Button>

        <span className={`hidden h-9 w-9 shrink-0 place-items-center rounded-full bg-un1t-control text-sm font-semibold text-un1t-text ${detailsBeside ? '' : 'md:grid'}`}>
          {initialsOf(name)}
        </span>

        <div className="min-w-0 flex-1 max-md:order-last max-md:basis-full">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 break-words text-base font-semibold leading-snug text-un1t-text">
              {conversation?.subject || '(no subject)'}
            </h2>
            {statusChip}
          </div>

          <ThreadParticipants
            conversation={conversation}
            name={name}
            replyRecipients={replyRecipients}
          />

          {/* MAIL-READER.1 — the caller's notice (Mail's related-conversations
              nudge) sits INSIDE the header column, on the participants line,
              because it is a fact about this correspondent rather than a
              separate announcement. It used to be a full-width bar with its
              own bottom border wedged between the header and the first
              message: a whole row of the reader, in the loudest treatment on
              the screen, spent on a DIFFERENT conversation. The caller owns
              the shape (Mail renders a chip); this file only says where. */}
          {banner}

          {!detailsBeside && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-un1t-subtle">
            {conversation?.mailbox ? (
              <span title={conversation.mailbox.address || undefined}>
                To {mailboxLabel(conversation.mailbox)}
              </span>
            ) : (
              // mailbox_id is ON DELETE SET NULL, so a deleted address
              // orphans its correspondence rather than hiding it.
              <span>No mailbox on this conversation</span>
            )}
            {/* On a phone both reach 44px without making the line any taller. */}
            {contact?.id ? (
              <>
                <Link href={`/contacts/${contact.id}`} className="relative max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3.5 max-md:after:content-[''] text-un1t-accent hover:underline">
                  View contact
                </Link>
                {/* EMAIL-CONTACT-CHIP.1 — human label, never the raw slug;
                    absent entirely on a null/unrecognised stage. Reads
                    'glofox_membership_status' NEVER: prod never contains
                    'active' there (a recorded trap) — pipeline_stage_slug is
                    the one the funnel classifier actually maintains. */}
                <StageTag slug={contact.pipeline_stage_slug} />
              </>
            ) : conversation?.requester_email ? (
              <button
                type="button"
                onClick={onLinkContact}
                disabled={linkingContact}
                className="relative max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3.5 max-md:after:content-[''] text-un1t-accent hover:underline disabled:cursor-default disabled:opacity-50"
              >
                {linkingContact ? 'Adding…' : 'Add to contacts'}
              </button>
            ) : (
              <span>Not linked to a contact</span>
            )}
            {linkContactError && (
              <span className="text-tone-rose-ink" role="alert">{linkContactError}</span>
            )}
          </div>
          )}
        </div>

        {/* RETIRE-TICKETS.2 — the `controls` slot survives; its FALLBACK is
            gone. The fallback was the conversation queue's chrome (four-state
            lifecycle, assignment, duplicate folding) rendered when no slot
            was passed — and since RETIRE-TICKETS.1 deleted that queue, the
            only mounter (MailThread) always passes its own controls, the
            handlers' routes are deleted, and a fallback nobody can reach is
            exactly the dead code this sweep exists to remove. Merge lives on
            as DATA (tombstones, scopeToUnmerged, the merge route) — offering
            it on Mail again means building a Mail affordance, not reviving
            this block.

            MAIL-READER.1 — the slot moved INTO this flex row, right-aligned
            beside the subject, instead of a `mt-3` row of its own beneath the
            whole header. Three labelled buttons on their own line is a row of
            the card; the same three as icons on the subject's line is none.
            `shrink-0` because the subject truncates and the actions must
            not. */}
        <div className="ml-auto shrink-0">{controls}</div>
      </div>
    </div>
  )
}

/**
 * WHO THE TICKET IS ACTUALLY WITH (EMAIL-PARTICIPANTS.8).
 *
 * This line used to be the requester: `requester_name || requester_email`,
 * plus the address, on every conversation unconditionally. That is the person the
 * FIRST message came from and nothing more. When a shared mailbox hands a
 * thread to a named person — a rates office forwarding to an officer,
 * 2026-08-12 — every message afterwards is with somebody this header never
 * named, and an operator reading it answers the wrong person.
 *
 * So it shows the LIVE audience: `replyRecipients.to`, exactly as the server
 * derived it from the whole thread and exactly as the composer below will send
 * to. It is never re-derived here. A second implementation of the audience is
 * a second chance to disagree with the one that actually sends — the same rule
 * that keeps the composer off `messages`.
 *
 * "OPENED BY …" APPEARS ONLY WHEN THE TWO HAVE DIVERGED, i.e. when the
 * requester is not the first person on that list. On an ordinary conversation they
 * are the same address and the line would be noise on every conversation — which is
 * exactly how the one conversation that needed it would get skipped over.
 *
 * With no derived audience (the server could not work one out — an own-address
 * lookup blip) this falls back to the requester line it replaced. That is the
 * honest answer at that point, and it is what the header always showed.
 *
 * THE FALLBACK STOPS AT `empty` (EMAIL-PARTICIPANTS.12). "We could not derive
 * anybody" and "the operator took everybody off" are different answers and
 * only the first one is a gap the requester fills. Falling back on the second
 * printed the person who had just been removed at the top of the pane, named
 * as who the conversation is with, directly above a composer saying nobody is left
 * and a route that 400s the send. ReplyBox.jsx has forbidden exactly
 * that since EMAIL-PARTICIPANTS.7 — never name somebody who will not be
 * mailed — and this header was contradicting it one component up. It says the
 * true thing instead, in the composer's own words, and the removed addresses
 * stay visible where they are restorable: on the composer's own chips.
 */
function ThreadParticipants({ conversation, name, replyRecipients }) {
  const people = (Array.isArray(replyRecipients?.to) ? replyRecipients.to : []).filter(Boolean)
  const requester = conversation?.requester_email || ''

  if (replyRecipients?.empty) {
    return (
      <p className="mt-0.5 truncate text-xs text-un1t-subtle">
        Nobody is left on this thread — every recipient was removed.
      </p>
    )
  }

  if (people.length === 0) {
    return (
      <p className="mt-0.5 truncate text-xs text-un1t-subtle">
        {name}
        {requester && requester !== name && (
          <span className="text-un1t-subtle"> · {requester}</span>
        )}
      </p>
    )
  }

  // Compared normalised, because these two come from different places: one is
  // a stored column, the other is derived off message headers a stranger's
  // mail client wrote. A case difference is not a change of counterparty, and
  // announcing it as one is the same noise the condition exists to avoid.
  const norm = (a) => String(a || '').trim().toLowerCase()
  const diverged = !!requester && norm(people[0]) !== norm(requester)

  // THE REQUESTER'S NAME GOES ON THEIR ADDRESS, not on a line of its own.
  // A human name is what an operator actually scans this header for, so
  // dropping it for raw addresses reads worse — but a name floating above the
  // participants is the wrong name in the most prominent place the moment the
  // thread moves to somebody else, which is the bug this task exists for.
  // Mail-client form ("Ada Lovelace <ada@x.com>") attributes it to exactly one
  // participant and leaves everyone else as the address they are. It is the
  // only name we hold: requester_name is a column, the rest are bare addresses
  // off message headers.
  const requesterName = conversation?.requester_name || ''
  const withName = (address) => (
    requesterName && norm(address) === norm(requester)
      ? `${requesterName} <${address}>`
      : address
  )
  const onThread = people.map(withName).join(', ')

  return (
    <>
      {/* Label and addresses in ONE text run, deliberately: the composer below
          renders this same joined list as its "sends to" summary, and a line
          that is only the addresses is indistinguishable from it — on screen
          and to a test. The words are what make this the header's answer. */}
      {/* `title` because this line truncates: a wide audience clips at the
          pane edge, and a clipped participant is an invisible one — the whole
          failure this header exists to prevent, reintroduced by CSS. */}
      <p className="mt-0.5 truncate text-xs text-un1t-subtle" title={onThread}>
        On this thread: {onThread}
      </p>
      {diverged && (
        <p className="truncate text-xs text-un1t-subtle">Opened by {withName(requester)}</p>
      )}
    </>
  )
}
