import { describe, it, expect } from 'vitest'
import {
  TICKET_VIEW_TABS,
  DEFAULT_TICKET_VIEW,
  mailStatusChip,
  ticketViewTab,
  ticketViewWire,
  conversationMessageKind,
  conversationMessageRecipients,
  sentToLabel,
  conversationReplyAudienceMeta,
  conversationReplyPlaceholder,
  conversationThreadAudienceLines,
  conversationDeliveryMeta,
  conversationSendOriginMeta,
  requesterLabel,
  mailboxLabel,
  conversationToInboxRow,
  conversationsToInboxRows,
  formatAttachmentSize,
  conversationAttachmentSkippedLabel,
  conversationAttachmentIcon,
  threadRefreshMs,
  newestMessageAt,
  THREAD_SETTLE_MS,
  THREAD_STEADY_MS,
  THREAD_SETTLE_WINDOW_MS,
  mailRowDisplay,
  flatThreadPlan,
  flatMessageMeta,
  spamActionLabel,
  shortMailboxLabel,
  accountChipLabel,
  NO_MAILBOX_LINE,
  headerDetailLines,
  audienceSummary,
  composerCap,
  attachmentOpenPlan,
} from './mail-conversations'

describe('conversationMessageKind', () => {
  // THE regression guard for this surface. A note is written with
  // direction='outbound' (the reply route), so testing direction first would
  // paint staff-only text exactly like a reply the member received.
  it('calls an internal note a note even though it is stored as outbound', () => {
    expect(conversationMessageKind({ direction: 'outbound', is_internal_note: true })).toBe('note')
  })

  it('calls an inbound-flagged note a note too', () => {
    expect(conversationMessageKind({ direction: 'inbound', is_internal_note: true })).toBe('note')
  })

  it('calls a real reply outbound', () => {
    expect(conversationMessageKind({ direction: 'outbound', is_internal_note: false })).toBe('outbound')
  })

  it('calls the member inbound', () => {
    expect(conversationMessageKind({ direction: 'inbound' })).toBe('inbound')
  })

  it('defaults to inbound for junk', () => {
    expect(conversationMessageKind(null)).toBe('inbound')
    expect(conversationMessageKind({})).toBe('inbound')
  })

  // MAILBOX-COEXIST.1 — a reply typed in Gmail IS outbound: it reached the
  // member and it is not a note. Where it came FROM is a separate rule
  // (conversationSendOriginMeta), deliberately not a fourth value in the one
  // function on this screen whose three-case ordering is the safety property.
  it('calls a mail-client reply outbound — no fourth kind', () => {
    expect(conversationMessageKind({
      direction: 'outbound', is_internal_note: false, source: 'mail_client',
    })).toBe('outbound')
  })
})

// MAILBOX-COEXIST.1 — rule 3 in the module header, and a mirror of
// sendOriginMeta's block in src/lib/conversation-display.test.js. Phase 8 polls a
// connected mailbox's Sent folder, so an outbound row can now be a reply
// somebody typed in Gmail with no CRM author on it. The phase exists to stop
// two people answering one member, and this screen is where the second of them
// would start typing — so it has to be able to say a reply came from outside.
describe('conversationSendOriginMeta (MAILBOX-COEXIST.1)', () => {
  const mailClient = (extra) => ({
    direction: 'outbound',
    is_internal_note: false,
    source: 'mail_client',
    postmark_message_id: null,
    rfc_message_id: 'CAF=9x@mail.gmail.com',
    author_profile_id: null,
    ...extra,
  })

  it('marks a reply sent from someone’s own mail client, in the same words as web', () => {
    const origin = conversationSendOriginMeta(mailClient())
    expect(origin).not.toBeNull()
    expect(origin.source).toBe('mail_client')
    expect(origin.label).toBe('Sent from the mail client')
    expect(origin.detail).toMatch(/cannot say which person/i)
    // An Ionicons name, so the screen can render it without choosing one.
    expect(origin.icon).toBe('open-outline')
  })

  it('says NOTHING about a reply composed in the CRM', () => {
    expect(conversationSendOriginMeta(mailClient({ source: 'operator' }))).toBeNull()
    // Every outbound row written before Phase 8 stamped a source.
    expect(conversationSendOriginMeta(mailClient({ source: null }))).toBeNull()
    expect(conversationSendOriginMeta(mailClient({ source: undefined }))).toBeNull()
  })

  it('says nothing about inbound mail or an internal note', () => {
    expect(conversationSendOriginMeta({ direction: 'inbound', source: 'mail_client' })).toBeNull()
    expect(conversationSendOriginMeta(mailClient({ is_internal_note: true }))).toBeNull()
  })

  it('does not throw on a malformed row', () => {
    expect(conversationSendOriginMeta(null)).toBeNull()
    expect(conversationSendOriginMeta({})).toBeNull()
  })
})

describe('mail status (RETIRE-TICKETS.1 — the lifecycle chips left with the queue)', () => {
  it('chips Archived for closed; a stampless legacy solved row is LIVE, as the server stamps it (MAIL-ARCH.4)', () => {
    expect(mailStatusChip({ status: 'closed' }).label).toBe('Archived')
    expect(mailStatusChip({ status: 'solved', needs_reply: false })).toBeNull()
    // On the wire the stamp decides — and it says the same thing.
    expect(mailStatusChip({ status: 'solved', archived: true }).label).toBe('Archived')
  })

  it('chips Needs reply only when their word was last on an open conversation', () => {
    expect(mailStatusChip({ status: 'open', last_message_direction: 'inbound' }).label).toBe('Needs reply')
    expect(mailStatusChip({ status: 'open', last_message_direction: 'outbound' })).toBeNull()
    expect(mailStatusChip({ status: 'pending', last_message_direction: 'inbound' })).toBeNull()
  })

  it('uses the shared label tones on both chips', () => {
    for (const row of [{ status: 'closed' }, { status: 'open', last_message_direction: 'inbound' }]) {
      const { cls, text } = mailStatusChip(row)
      expect(cls).toMatch(/^bg-(tone-[a-z]+|un1t-selected)$/)
      expect(text).toMatch(/^text-(tone-[a-z]+-ink|un1t-[a-z-]+)$/)
    }
  })

  it('chips nothing for the quiet case — an inbox row needs no label', () => {
    expect(mailStatusChip(null)).toBeNull()
    expect(mailStatusChip({ status: 'open', last_message_direction: null })).toBeNull()
  })

  it('honours server-stamped flags over re-derivation (audit F2 class)', () => {
    // A solved row the server calls LIVE must not wear an Archived chip…
    expect(mailStatusChip({ status: 'solved', archived: false, needs_reply: false })).toBeNull()
    // …and a stamped needs_reply outranks the status/direction derivation.
    expect(mailStatusChip({ status: 'open', last_message_direction: 'outbound', needs_reply: true }).label)
      .toBe('Needs reply')
    expect(mailStatusChip({ status: 'open', last_message_direction: 'inbound', needs_reply: false }))
      .toBeNull()
  })

  // MAIL-ARCH.3 retired `isArchivedStatus`; MAIL-ARCH.4 retired its shared
  // successor archivedOrStatus (the stampless solved||closed fallback for the
  // deploy window). The chip reads shared's isArchived and nothing else, so
  // the ONLY stampless row that wears the chip is `closed` — the word on disk.
  it('with no stamp, only a closed row wears the Archived chip (isArchived is the one reading)', () => {
    expect(mailStatusChip({ status: 'closed' })?.label).toBe('Archived')
    expect(mailStatusChip({ status: 'solved', needs_reply: false })).toBeNull()
    expect(mailStatusChip({ status: 'open', last_message_direction: 'outbound' })).toBeNull()
    expect(mailStatusChip({ status: 'pending' })).toBeNull()
  })
})

describe('views', () => {
  // The mail route 400s on anything outside this set, and an absent param is
  // the inbox — so the default view MUST send no param at all.
  const WIRE_WHITELIST = ['inbox', 'needs_reply', 'archived', 'sent', 'spam']

  it('only ever puts a route-whitelisted value on the wire', () => {
    for (const v of TICKET_VIEW_TABS) {
      if (v.wire === null) continue
      expect(WIRE_WHITELIST).toContain(v.wire)
    }
  })

  it('sends no view param for the default (inbox) view', () => {
    expect(DEFAULT_TICKET_VIEW).toBe('inbox')
    expect(ticketViewWire(DEFAULT_TICKET_VIEW)).toBeNull()
    expect(TICKET_VIEW_TABS.filter(v => v.wire === null)).toHaveLength(1)
  })

  it('gives every view its own empty copy — an empty list must say which one', () => {
    const titles = TICKET_VIEW_TABS.map(v => v.emptyTitle)
    expect(new Set(titles).size).toBe(titles.length)
    for (const v of TICKET_VIEW_TABS) {
      expect(v.label.length).toBeGreaterThan(0)
      expect(v.emptyBody.length).toBeGreaterThan(0)
    }
  })

  it('falls back to the inbox rather than undefined on a junk id', () => {
    expect(ticketViewTab('nonsense').id).toBe('inbox')
    expect(ticketViewWire(undefined)).toBeNull()
  })
})

describe('requesterLabel', () => {
  it('prefers the name, falls back to the address', () => {
    expect(requesterLabel({ requester_name: 'Ada', requester_email: 'ada@x.com' })).toBe('Ada')
    expect(requesterLabel({ requester_email: 'ada@x.com' })).toBe('ada@x.com')
    expect(requesterLabel({})).toBe('Unknown sender')
    expect(requesterLabel(null)).toBe('Unknown sender')
  })
})

describe('mailboxLabel', () => {
  it('prefers the label, then the address', () => {
    expect(mailboxLabel({ label: 'Accounts', address: 'accounts@x.com' })).toBe('Accounts')
    expect(mailboxLabel({ address: 'sales@x.com' })).toBe('sales@x.com')
    expect(mailboxLabel({})).toBe('Mailbox')
  })

  it('names the orphaned case rather than rendering nothing', () => {
    // mailbox_id is ON DELETE SET NULL — an elevated caller still sees the
    // correspondence of a deleted address.
    expect(mailboxLabel(null)).toBe('No mailbox')
  })
})

describe('conversationToInboxRow', () => {
  const base = {
    id: 't1',
    status: 'open',
    subject: 'Membership question',
    requester_name: 'Ada Lovelace',
    requester_email: 'ada@x.com',
    last_message_at: '2026-08-07T10:00:00Z',
    last_message_direction: 'inbound',
    last_message_preview: 'Can I freeze?',
    unread_count: 2,
    mailbox_id: 'mb1',
  }

  it('carries the fields the merged Messages list renders', () => {
    const row = conversationToInboxRow(base)
    expect(row).toMatchObject({
      id: 't1',
      channel: 'email',
      status: 'open',
      subject: 'Membership question',
      last_message_direction: 'inbound',
      last_message_preview: 'Can I freeze?',
      unread_count: 2,
    })
  })

  it('never carries a pending approval — there is no agent on email', () => {
    expect(conversationToInboxRow(base).pending_approval).toBe(false)
  })

  it('leaves an open conversation unresolved so it lands in the needs-reply queue', () => {
    expect(conversationToInboxRow(base).resolved_at).toBeNull()
    expect(conversationToInboxRow({ ...base, status: 'pending' }).resolved_at).toBeNull()
  })

  it('maps an archived conversation onto resolved_at so it never reads as needing a reply', () => {
    // Stamped archived: the timestamp follows the verdict, whatever the status.
    expect(conversationToInboxRow({ ...base, status: 'solved', archived: true, solved_at: 'S' }).resolved_at).toBe('S')
    expect(conversationToInboxRow({ ...base, status: 'closed', closed_at: 'C' }).resolved_at).toBe('C')
    // No stamp: `closed` still reads as resolved, not as unresolved.
    expect(conversationToInboxRow({ ...base, status: 'closed', updated_at: 'U' }).resolved_at).toBe('U')
    // MAIL-ARCH.4 — a stampless legacy `solved` is LIVE (the server's own
    // reading), so it carries NO resolution time; the old solved||closed
    // fallback that gave it one is gone.
    expect(conversationToInboxRow({ ...base, status: 'solved', solved_at: 'S' }).resolved_at).toBeNull()
  })

  it('falls back to created_at when a conversation has no message yet', () => {
    const row = conversationToInboxRow({ id: 't2', created_at: '2026-01-01T00:00:00Z' })
    expect(row.last_message_at).toBe('2026-01-01T00:00:00Z')
    expect(row.unread_count).toBe(0)
  })

  it('survives a null conversation rather than throwing in a list render', () => {
    expect(conversationToInboxRow(null).channel).toBe('email')
  })

  // MOBILE-MAIL.1 — the mail list's own facts ride the row, strictly typed:
  // only a literal true reads as true, so an absent field (a conversation-era
  // response, or a counts-unavailable page) can never claim unread mail or a
  // phantom paperclip.
  it('carries the mail fields — unread, needs_reply, has_attachments — as strict booleans', () => {
    const mailRow = conversationToInboxRow({
      ...base, unread: true, needs_reply: true, has_attachments: true,
    })
    expect(mailRow.unread).toBe(true)
    expect(mailRow.needs_reply).toBe(true)
    expect(mailRow.has_attachments).toBe(true)

    const bare = conversationToInboxRow(base)
    expect(bare.unread).toBe(false)
    expect(bare.needs_reply).toBe(false)
    expect(bare.has_attachments).toBe(false)
  })

  // Audit F2 — the server counts legacy `solved` rows as LIVE (they list in
  // the Inbox, stamped archived:false). The stamp must WIN over the status
  // fallback, or the swipe verb inverts: "archive" sends {archived:false}
  // and reopens a resolved conversation.
  it('honours a server-stamped archived:false over the solved-status fallback', () => {
    const row = conversationToInboxRow({ ...base, status: 'solved', archived: false })
    expect(row.archived).toBe(false)
  })

  it('falls back to status only when the stamp is absent — and that fallback is `closed`, never `solved` (MAIL-ARCH.4)', () => {
    expect(conversationToInboxRow({ ...base, status: 'closed' }).archived).toBe(true)
    expect(conversationToInboxRow({ ...base, status: 'solved' }).archived).toBe(false)
    expect(conversationToInboxRow({ ...base, status: 'closed', archived: true }).archived).toBe(true)
    expect(conversationToInboxRow({ ...base, status: 'solved', archived: true }).archived).toBe(true)
  })

  it('prefers the mail response\'s per-message unread count over the conversation-era column', () => {
    expect(conversationToInboxRow({ ...base, unread_count_messages: 5 }).unread_count).toBe(5)
    // 0 is a real answer, not an absence — ?? not ||.
    expect(conversationToInboxRow({ ...base, unread_count_messages: 0 }).unread_count).toBe(0)
    // Absent → the conversation-era fallback.
    expect(conversationToInboxRow(base).unread_count).toBe(2)
  })
})

describe('conversationsToInboxRows', () => {
  const mailboxes = [
    { id: 'mb1', label: 'Accounts', address: 'accounts@x.com' },
    { id: 'mb2', label: 'Sales', address: 'sales@x.com' },
  ]
  const conversations = [
    { id: 't1', mailbox_id: 'mb1', status: 'open' },
    { id: 't2', mailbox_id: 'mb2', status: 'open' },
  ]

  it('labels each row with the account it arrived at when there is more than one', () => {
    const rows = conversationsToInboxRows({ conversations, mailboxes })
    expect(rows.map(r => r.mailbox_label)).toEqual(['Accounts', 'Sales'])
  })

  it('omits the chip when there is only one account to see', () => {
    const rows = conversationsToInboxRows({ conversations: [conversations[0]], mailboxes: [mailboxes[0]] })
    expect(rows[0].mailbox_label).toBeNull()
  })

  it('says "No mailbox" for an orphaned conversation in a multi-account studio', () => {
    const rows = conversationsToInboxRows({ conversations: [{ id: 't3', mailbox_id: null }], mailboxes })
    expect(rows[0].mailbox_label).toBe('No mailbox')
  })

  it('handles the empty payload a studio with no addresses returns', () => {
    expect(conversationsToInboxRows({})).toEqual([])
    expect(conversationsToInboxRows({ conversations: [], mailboxes: [] })).toEqual([])
  })
})

// EMAIL-DELIVERY.1 — mobile's copy of the delivery rules.
//
// This surface's tests exist because the web and mobile helpers are a
// deliberate RE-STATEMENT, not an import (mobile cannot reach into src/lib).
// A re-statement drifts unless both sides are pinned, and the two rules that
// must never drift are the ones asserted here: NULL says nothing, and a note
// never claims delivery.
describe('conversationDeliveryMeta (EMAIL-DELIVERY.1)', () => {
  const outbound = (extra) => ({ direction: 'outbound', is_internal_note: false, ...extra })

  it('says NOTHING about a message with no provider event yet', () => {
    expect(conversationDeliveryMeta(outbound({ delivery_status: null }))).toBeNull()
    expect(conversationDeliveryMeta(outbound({}))).toBeNull()
    expect(conversationDeliveryMeta(null)).toBeNull()
  })

  it('never claims anything about an internal note or an inbound message', () => {
    expect(conversationDeliveryMeta({ direction: 'outbound', is_internal_note: true, delivery_status: 'delivered' })).toBeNull()
    expect(conversationDeliveryMeta({ direction: 'inbound', delivery_status: 'delivered' })).toBeNull()
  })

  // MAILBOX-CONNECT.7 — web/mobile parity on the SMTP case. The first pass
  // shipped this branch on web only, so the same message read "Not tracked" on
  // a desktop and said nothing on a phone. The header of this section lists the
  // rules that must not diverge; this is one of them.
  it('says NOT TRACKED for an SMTP send, matching web', () => {
    const meta = conversationDeliveryMeta(outbound({
      delivery_status: null, postmark_message_id: null, rfc_message_id: 'a@theirgym.ie',
    }))
    expect(meta).not.toBeNull()
    expect(meta.label).toBe('Not tracked')
    expect(meta.tone).toBe('quiet')
  })

  // 🔴 MAILBOX-COEXIST.1 — THE HONESTY CASE, and rule 3 of the module header.
  // A mail-client row matches the SMTP predicate byte for byte, so without its
  // own branch it would inherit that branch's copy and tell an operator this
  // was sent from the mailbox's own server. Nothing of ours sent it: the
  // poller read a copy of it out of a folder.
  it('does NOT tell an operator a mail-client reply went out over our SMTP', () => {
    const meta = conversationDeliveryMeta(outbound({
      delivery_status: null, source: 'mail_client',
      postmark_message_id: null, rfc_message_id: 'CAF=9x@mail.gmail.com',
    }))
    expect(meta).not.toBeNull()
    expect(meta.detail).not.toMatch(/mailbox.s own server/i)
    expect(meta.detail).not.toMatch(/does not report delivery/i)
  })

  it('says NOT TRACKED for a mail-client reply, in web’s words', () => {
    const meta = conversationDeliveryMeta(outbound({
      delivery_status: null, source: 'mail_client',
      postmark_message_id: null, rfc_message_id: 'CAF=9x@mail.gmail.com',
    }))
    // Same label as the SMTP case deliberately: the delivery fact is identical
    // (nothing known, nothing coming), only the reason differs.
    expect(meta.label).toBe('Not tracked')
    expect(meta.tone).toBe('quiet')
    expect(meta.detail).toMatch(/did not send this/i)
    expect(meta.detail).toMatch(/Sent folder/i)
    expect(meta.detail).toMatch(/none can arrive/i)
  })

  it('reads a mail-client row by its source, not by the shape of its ids', () => {
    const meta = conversationDeliveryMeta(outbound({
      delivery_status: null, source: 'mail_client',
      postmark_message_id: null, rfc_message_id: null,
    }))
    expect(meta?.label).toBe('Not tracked')
  })

  // Both orderings the branch rests on: below the status branches, above the
  // SMTP one. Nothing else would notice if it moved.
  it('keeps a real outcome on a mail-client row, and beats the SMTP branch', () => {
    expect(conversationDeliveryMeta(outbound({
      delivery_status: 'bounced', source: 'mail_client',
      postmark_message_id: null, rfc_message_id: 'a@b.com',
    })).label).toBe('Not delivered')

    expect(conversationDeliveryMeta(outbound({
      delivery_status: null, source: 'mail_client',
      postmark_message_id: null, rfc_message_id: 'a@b.com',
    })).detail).toMatch(/did not send this/i)
  })

  it('does not invent provenance for a row carrying neither id', () => {
    // Keying on the missing Postmark id alone would also match the whole
    // back-catalogue and the degraded-sender path, and tell the operator those
    // went out over SMTP. Saying nothing is the honest answer.
    expect(conversationDeliveryMeta(outbound({
      delivery_status: null, postmark_message_id: null, rfc_message_id: null,
    }))).toBeNull()
  })

  it('renders a delivery quietly — no panel classes at all', () => {
    const m = conversationDeliveryMeta(outbound({ delivery_status: 'delivered' }))
    expect(m).toMatchObject({ tone: 'quiet', label: 'Delivered' })
    expect(m.cls).toBeUndefined()
    expect(m.headline).toBeUndefined()
  })

  it('renders a bounce loudly, with the light-theme chip ramp and an icon', () => {
    const m = conversationDeliveryMeta(outbound({
      delivery_status: 'bounced', delivery_bounce_type: 'hard', delivery_detail: 'User unknown',
    }))
    expect(m.tone).toBe('alarm')
    expect(m.headline).toMatch(/never got this reply/i)
    expect(m.detail).toBe('User unknown')
    // RN does not inherit text colour through a View, so background and
    // foreground are separate — never the -300/-400 ramp.
    expect(m.cls).toContain('bg-tone-rose')
    expect(m.text).toBe('text-tone-rose-ink')
    expect(m.icon).toBeTruthy()
  })

  it('gives hard and soft bounces different advice', () => {
    const hard = conversationDeliveryMeta(outbound({ delivery_status: 'bounced', delivery_bounce_type: 'hard' }))
    const soft = conversationDeliveryMeta(outbound({ delivery_status: 'bounced', delivery_bounce_type: 'soft' }))
    expect(hard.advice).not.toBe(soft.advice)
    expect(soft.advice).toMatch(/mailbox full/i)
  })

  it('treats a spam complaint as its own problem, not as non-delivery', () => {
    const m = conversationDeliveryMeta(outbound({ delivery_status: 'complained' }))
    expect(m.tone).toBe('warn')
    expect(m.text).toBe('text-tone-apricot-ink')
    expect(m.headline).not.toMatch(/never got/i)
  })

  it('says nothing about an unrecognised status', () => {
    expect(conversationDeliveryMeta(outbound({ delivery_status: 'opened' }))).toBeNull()
  })
})

// ── EMAIL-CC.1 — recipient lines on mobile ───────────────────────────
//
// Mobile SHOWS recipients and does not edit them: the reply box posts
// `{ text, internal }`, so the server derives everybody on the thread and a
// mobile reply on a multi-party thread is automatically a reply-all. What this
// screen must get right is the RENDERING, and specifically that a Bcc line is
// never mistaken for something the other recipients could see.
describe('conversationMessageRecipients', () => {
  // MOBILE-ENV.1 — the two bubbles carry DIFFERENT headers, and the old rule
  // was written as though they carried the same one.
  it('shows a single To on the INBOUND bubble — its header names the sender, not us', () => {
    const [line] = conversationMessageRecipients({ to_emails: ['ada@example.com'] })
    expect(line).toMatchObject({ key: 'to', label: 'To', staffOnly: false })
    expect(line.addresses).toEqual(['ada@example.com'])
  })

  it('omits a single To on the OUTBOUND bubble — "Sent to …" already names it in full', () => {
    expect(conversationMessageRecipients({ to_emails: ['ada@example.com'] }, { toShownInHeader: true }))
      .toEqual([])
  })

  it('shows the To on the OUTBOUND bubble once the header can only name the first', () => {
    const [line] = conversationMessageRecipients(
      { to_emails: ['ada@x.com', 'bob@x.com'] },
      { toShownInHeader: true },
    )
    expect(line).toMatchObject({ key: 'to', label: 'To', staffOnly: false })
    expect(line.addresses).toEqual(['ada@x.com', 'bob@x.com'])
  })

  it('shows the member’s Cc — the reason inbound capture exists', () => {
    const lines = conversationMessageRecipients({ to_emails: ['a@x.com'], cc_emails: ['bob@x.com'] })
    const line = lines.find(l => l.key === 'cc')
    expect(line).toMatchObject({ key: 'cc', staffOnly: false })
    expect(line.addresses).toEqual(['bob@x.com'])
  })

  it('marks Bcc staffOnly so the screen can say no recipient could see it', () => {
    const lines = conversationMessageRecipients({ to_emails: ['a@x.com'], bcc_emails: ['secret@x.com'] })
    expect(lines.find(l => l.key === 'bcc')).toMatchObject({ key: 'bcc', staffOnly: true })
  })

  it('reads the scalar to_email on a row written before mig 499', () => {
    const [line] = conversationMessageRecipients({ to_email: 'a@x.com', cc_emails: ['b@x.com'] })
    expect(line).toMatchObject({ key: 'to' })
    expect(line.addresses).toEqual(['a@x.com'])
  })

  // EMAIL-PARTICIPANTS.12 — a NON-EMPTY array of nothing is still nothing.
  // Every reader of this field filters before measuring; this one always did,
  // and now says so out loud.
  it('takes the scalar fallback for a to_emails array holding nothing usable', () => {
    const [line] = conversationMessageRecipients({ to_emails: [null], to_email: 'a@x.com' })
    expect(line.addresses).toEqual(['a@x.com'])
  })

  it('omits empty lists rather than rendering a blank Cc', () => {
    expect(conversationMessageRecipients({ to_emails: ['a@x.com'], cc_emails: [], bcc_emails: [] }))
      .toEqual([{ key: 'to', label: 'To', addresses: ['a@x.com'], staffOnly: false }])
    expect(conversationMessageRecipients({ to_emails: [], cc_emails: [], bcc_emails: [] })).toEqual([])
    expect(conversationMessageRecipients(null)).toEqual([])
  })
})

// ── MOBILE-ENV.1 — the outbound bubble's "Sent to …" header ───────────
//
// The reply route writes `to_email: recipients.to[0]` and `to_emails:
// recipients.to`, so the scalar is the FIRST recipient, not the audience. The
// bubble rendered the scalar, which on a four-person reply read "Sent to
// alice@x.com" — one name for a reply that reached four. Nothing was hidden
// (the To line below listed them all) but the header contradicted it.
describe('sentToLabel', () => {
  it('names the one recipient when there is only one', () => {
    expect(sentToLabel({ to_emails: ['ada@x.com'] })).toBe('ada@x.com')
  })

  it('says how many more there are rather than naming only the first', () => {
    expect(sentToLabel({ to_emails: ['ada@x.com', 'bob@x.com', 'cara@x.com', 'dan@x.com'] }))
      .toBe('ada@x.com +3 more')
  })

  it('reads the scalar to_email on a pre-mig-499 row', () => {
    expect(sentToLabel({ to_email: 'ada@x.com' })).toBe('ada@x.com')
  })

  it('takes the scalar fallback for a to_emails array holding nothing usable', () => {
    expect(sentToLabel({ to_emails: [null], to_email: 'ada@x.com' })).toBe('ada@x.com')
  })

  it('falls back to the generic phrase rather than rendering "Sent to "', () => {
    expect(sentToLabel({})).toBe('the member')
    expect(sentToLabel(null)).toBe('the member')
    expect(sentToLabel({ to_emails: [null] })).toBe('the member')
  })
})

// ── Reply audience (EMAIL-PARTICIPANTS.9) ─────────────────────────────
//
// GET .../[id] now derives the reply audience from the WHOLE thread
// (reply_recipients = { to, mode, over_cap, empty } — the same shape
// ConversationReplyBox.jsx reads on web). Before this, mobile's composer footer
// said "Sends an email to <requester>" unconditionally, even though a reply
// from this screen has always reached everyone the server derives (the file
// header's RECIPIENTS note — mobile posts { text, internal } only). That
// understated the true audience on every multi-party thread, a known
// standing defect as of the 2026-08-09 audit.
describe('conversationReplyAudienceMeta (EMAIL-PARTICIPANTS.9)', () => {
  const conversation = (extra) => ({ requester_email: 'ada@x.com', ...extra })
  const audience = (to, extra) => ({ to, mode: to.length > 1 ? 'reply_all' : 'reply', over_cap: false, empty: false, ...extra })

  it('names the one recipient on a one-person thread', () => {
    const m = conversationReplyAudienceMeta(conversation(), audience(['ada@x.com']))
    expect(m).toEqual({ disabled: false, text: 'Sends an email to ada@x.com' })
  })

  it('names the first and counts the rest on a wider thread — the first is the live counterparty, server-ordered', () => {
    const m = conversationReplyAudienceMeta(conversation(), audience(['bob@x.com', 'ada@x.com', 'carol@x.com']))
    expect(m).toEqual({ disabled: false, text: 'Sends an email to bob@x.com and 2 others' })
  })

  it('says "1 other" rather than "1 others" for exactly two people', () => {
    const m = conversationReplyAudienceMeta(conversation(), audience(['bob@x.com', 'ada@x.com']))
    expect(m.text).toBe('Sends an email to bob@x.com and 1 other')
  })

  it('names where replies land when the conversation has a mailbox', () => {
    const m = conversationReplyAudienceMeta(
      conversation({ mailbox: { address: 'accounts@x.com' } }),
      audience(['ada@x.com']),
    )
    expect(m.text).toBe('Sends an email to ada@x.com · replies come back to accounts@x.com')
  })

  it('disables send and says there is nobody to reply to once every recipient has been removed', () => {
    const m = conversationReplyAudienceMeta(conversation(), audience([], { empty: true }))
    expect(m).toEqual({
      disabled: true,
      text: 'Every recipient has been removed from this thread, so there is nobody to reply to. '
        + 'You can still add an internal note.',
    })
  })

  it('disables send and explains the recipient cap — an enabled button here would be a dead click (the route 400s)', () => {
    const wide = Array.from({ length: 30 }, (_, i) => `p${i}@x.com`)
    const m = conversationReplyAudienceMeta(conversation(), audience(wide, { mode: 'reply_all', over_cap: true }))
    expect(m).toEqual({
      disabled: true,
      text: 'This thread has 30 recipients — too many for one reply. Remove some on the web before replying.',
    })
  })

  it('disables send when the conversation has no requester address, regardless of what reply_recipients says', () => {
    const m = conversationReplyAudienceMeta(conversation({ requester_email: null }), audience(['ada@x.com']))
    expect(m.disabled).toBe(true)
    expect(m.text).toBe(
      'This conversation has no requester address, so it cannot be replied to. You can still add an internal note.',
    )
  })

  it('falls back to the requester address when the route could not derive one (null) — same as web', () => {
    const m = conversationReplyAudienceMeta(conversation(), null)
    expect(m).toEqual({ disabled: false, text: 'Sends an email to ada@x.com' })
  })

  it('never invents an over_cap/empty refusal off a null reply_recipients', () => {
    // null means "we don't know", not "we checked and it's fine" — but it must
    // ALSO not be misread as a refusal. The one-person fallback above is the
    // only safe reading, same as ConversationReplyBox.jsx's lockedTo on web.
    expect(conversationReplyAudienceMeta(conversation(), null).disabled).toBe(false)
  })
})

// ── The screen's OTHER two requester_email sites (EMAIL-PARTICIPANTS.12) ──
//
// EMAIL-PARTICIPANTS.9 moved mobile's composer FOOTER onto the real audience
// and left the two most prominent strings on the screen still reading
// `conversation.requester_email` raw: the header line under the conversation subject, and
// the composer's own placeholder. Web changed both in .8, citing this exact
// defect. On the 2026-08-12 conversation that left the phone saying "Reply to
// ratesoffice@dublincity.ie" in the box an operator types into, directly above
// a footer saying the mail goes to Eleanor and one other — the composer
// contradicting itself in two adjacent lines.
//
// MOBILE STAYS READ-ONLY. These describe the audience the server settled on;
// there is no remove/restore on this screen and these add none.
describe('conversationReplyPlaceholder (EMAIL-PARTICIPANTS.12)', () => {
  const conversation = (extra) => ({ requester_email: 'rates@council.ie', ...extra })
  const audience = (to, extra) => ({ to, mode: to.length > 1 ? 'reply_all' : 'reply', over_cap: false, empty: false, ...extra })

  it('names the live counterparty, not the address the conversation arrived from', () => {
    const p = conversationReplyPlaceholder(conversation(), audience(['erin@council.ie', 'rates@council.ie']))
    expect(p).toBe('Reply to erin@council.ie and 1 other…')
  })

  it('names the only recipient on a one-person thread', () => {
    expect(conversationReplyPlaceholder(conversation(), audience(['rates@council.ie'])))
      .toBe('Reply to rates@council.ie…')
  })

  it('says "others" once there are more than two', () => {
    expect(conversationReplyPlaceholder(conversation(), audience(['a@x.com', 'b@x.com', 'c@x.com'])))
      .toBe('Reply to a@x.com and 2 others…')
  })

  // The same rule ConversationReplyBox.jsx's lockedTo enforces on web: an emptied
  // audience must never put the removed person back into a prompt, because the
  // route would refuse the send to them.
  it('names NOBODY once every recipient has been removed', () => {
    const p = conversationReplyPlaceholder(conversation(), audience([], { empty: true }))
    expect(p).toBe('Reply…')
    expect(p).not.toContain('rates@council.ie')
  })

  it('falls back to the requester when the route derived no audience (null)', () => {
    expect(conversationReplyPlaceholder(conversation(), null)).toBe('Reply to rates@council.ie…')
  })

  it('says a conversation with no requester address cannot be replied to at all', () => {
    expect(conversationReplyPlaceholder(conversation({ requester_email: null }), audience(['a@x.com'])))
      .toBe('No requester address — add an internal note instead')
  })
})

describe('conversationThreadAudienceLines (EMAIL-PARTICIPANTS.12)', () => {
  const conversation = (extra) => ({
    requester_email: 'rates@council.ie', requester_name: 'Rates Office', ...extra,
  })
  const audience = (to, extra) => ({ to, mode: to.length > 1 ? 'reply_all' : 'reply', over_cap: false, empty: false, ...extra })

  it('names the live audience in the header, with the requester demoted to "Opened by"', () => {
    const lines = conversationThreadAudienceLines(
      conversation(), audience(['erin@council.ie', 'rates@council.ie']),
    )
    expect(lines).toEqual({
      primary: 'On this thread: erin@council.ie, Rates Office <rates@council.ie>',
      opener: 'Opened by Rates Office <rates@council.ie>',
    })
  })

  it('says nothing about who opened it while the requester is still the counterparty', () => {
    const lines = conversationThreadAudienceLines(conversation(), audience(['rates@council.ie', 'clerk@council.ie']))
    expect(lines.primary).toBe('On this thread: Rates Office <rates@council.ie>, clerk@council.ie')
    expect(lines.opener).toBeNull()
  })

  // Two different places wrote these addresses — a stored column and headers a
  // stranger's mail client produced — so a case difference is not a change of
  // counterparty and must not be announced as one.
  it('does not call a case difference a change of counterparty', () => {
    expect(conversationThreadAudienceLines(conversation(), audience(['Rates@Council.IE'])).opener).toBeNull()
  })

  it('never names the removed requester once the audience is empty', () => {
    const lines = conversationThreadAudienceLines(conversation(), audience([], { empty: true }))
    expect(lines.primary).toBe('Nobody is left on this thread — every recipient was removed.')
    expect(lines.primary).not.toContain('rates@council.ie')
    expect(lines.opener).toBeNull()
  })

  it('keeps the plain requester line when the route derived no audience (null)', () => {
    // Not an operator act — an own-address lookup blip. The requester address
    // is the honest answer, and it is what this line has always shown.
    expect(conversationThreadAudienceLines(conversation(), null))
      .toEqual({ primary: 'rates@council.ie', opener: null })
  })

  it('still says so when the conversation has no requester address', () => {
    expect(conversationThreadAudienceLines(conversation({ requester_email: null }), null))
      .toEqual({ primary: 'No requester address', opener: null })
  })
})

// ── Attachments (EMAIL-ATTACH-PREVIEW.1) ────────────────────────────
//
// These are the two strings mobile duplicates from the web helpers, plus the
// icon picker. Tested here because a phone showing "0 B" or a blank reason for
// a file a member definitely sent is exactly the "we never got it" conversation
// the whole not-stored ROW exists to prevent.

describe('formatAttachmentSize', () => {
  it('matches the web helper on the sizes that actually turn up', () => {
    expect(formatAttachmentSize(0)).toBe('0 B')
    expect(formatAttachmentSize(512)).toBe('512 B')
    expect(formatAttachmentSize(1024)).toBe('1.0 KB')
    expect(formatAttachmentSize(2_100_000)).toBe('2.0 MB')
    expect(formatAttachmentSize(26_214_400)).toBe('25 MB')
  })

  it('never renders a negative, absent or nonsense size as a number', () => {
    for (const bad of [null, undefined, -1, NaN, Infinity, 'x', {}]) {
      expect(formatAttachmentSize(bad)).toBe('0 B')
    }
  })
})

describe('conversationAttachmentSkippedLabel', () => {
  it('names every reason the DB allows, in words staff can act on', () => {
    expect(conversationAttachmentSkippedLabel('quota')).toMatch(/full/i)
    expect(conversationAttachmentSkippedLabel('too_large')).toMatch(/size limit/i)
    // Its own sentence rather than folded into too_large: staff ACT on this,
    // and "over the size limit" would send them asking a member to compress a
    // file that was never oversized.
    expect(conversationAttachmentSkippedLabel('too_many')).toMatch(/too many files/i)
    expect(conversationAttachmentSkippedLabel('rehost_failed')).toMatch(/upload failed/i)
    expect(conversationAttachmentSkippedLabel('pruned')).toMatch(/free space/i)
  })

  it('still says SOMETHING for an unknown reason — never an empty chip', () => {
    expect(conversationAttachmentSkippedLabel('invented')).toBe('Not stored')
    expect(conversationAttachmentSkippedLabel(null)).toBe('Not stored')
  })
})

describe('attachmentOpenPlan', () => {
  // The bug Richard hit: tapping a PDF opened Chrome, and the file downloaded
  // rather than displaying. Two causes, and this function owns the first —
  // the screen asked for a preview URL only when preview_kind was 'image', so
  // a PDF took the DOWNLOAD url, whose Content-Disposition: attachment means
  // no viewer anywhere can render it inline. The server has served 'pdf'
  // inline since EMAIL-ATTACH-PREVIEW.1; the phone never asked.
  it('views an image in the app', () => {
    expect(attachmentOpenPlan({ stored: true, preview_kind: 'image' }))
      .toEqual({ action: 'image', preview: true })
  })

  it('opens a PDF inline, in the in-app browser', () => {
    expect(attachmentOpenPlan({ stored: true, preview_kind: 'pdf' }))
      .toEqual({ action: 'browser', preview: true })
  })

  it('downloads anything the server will not preview', () => {
    // A Word document, a HEIC photo, an SVG. No browser renders these, so the
    // download URL and the OS are genuinely the right answer.
    expect(attachmentOpenPlan({ stored: true, preview_kind: null }))
      .toEqual({ action: 'browser', preview: false })
    expect(attachmentOpenPlan({ stored: true }))
      .toEqual({ action: 'browser', preview: false })
  })

  it('treats a preview_kind it does not know as not previewable', () => {
    // The server owns this allow-list and may grow it. A kind this build has
    // never heard of must fall to the path that works for everything, not to
    // an inline render it cannot draw.
    expect(attachmentOpenPlan({ stored: true, preview_kind: 'video' }))
      .toEqual({ action: 'browser', preview: false })
  })

  it('refuses an attachment with no bytes', () => {
    // Not stored: there is nothing to open, and the chip is not tappable.
    expect(attachmentOpenPlan({ stored: false, preview_kind: 'pdf' })).toEqual({ action: 'none' })
    expect(attachmentOpenPlan(null)).toEqual({ action: 'none' })
  })
})

describe('conversationAttachmentIcon', () => {
  it('reads the type first', () => {
    expect(conversationAttachmentIcon('image/jpeg', 'x.jpg')).toBe('image-outline')
    expect(conversationAttachmentIcon('application/pdf', 'x.pdf')).toBe('document-text-outline')
    expect(conversationAttachmentIcon('text/csv', 'members.csv')).toBe('grid-outline')
    // A .png name on a PDF must not turn it into a photo.
    expect(conversationAttachmentIcon('application/pdf', 'invoice.png')).toBe('document-text-outline')
  })

  it('falls back to the filename when the type says nothing', () => {
    // The real .pptx MIME subtype is 61 characters and safeMimeType caps a
    // subtype at 60, so every PowerPoint deck is stored as octet-stream.
    expect(conversationAttachmentIcon('application/octet-stream', 'Q3 deck.pptx')).toBe('easel-outline')
    expect(conversationAttachmentIcon('application/octet-stream', 'photos.zip')).toBe('archive-outline')
    expect(conversationAttachmentIcon('application/octet-stream', 'letter.docx')).toBe('document-outline')
  })

  it('always returns a glyph, never undefined', () => {
    expect(conversationAttachmentIcon(null, null)).toBe('attach-outline')
    expect(conversationAttachmentIcon('', 'noextension')).toBe('attach-outline')
    expect(conversationAttachmentIcon(undefined, undefined)).toBe('attach-outline')
  })
})

// EMAIL-ATTACH-RACE.1 — mobile's copy of the thread re-read cadence. The
// numbers must match web (src/lib/conversation-display.js): an operator watching one
// conversation on a phone and a laptop should not see one of them catch up first.
describe('threadRefreshMs', () => {
  const NOW = Date.parse('2026-08-07T21:00:00.000Z')
  const at = (iso) => [{ id: 'm1', created_at: iso }]

  it('polls fast while the newest message is still settling', () => {
    expect(threadRefreshMs(at('2026-08-07T20:59:58.000Z'), NOW)).toBe(THREAD_SETTLE_MS)
  })

  it('drops to the steady cadence once nothing is recent', () => {
    expect(threadRefreshMs(at('2026-08-07T20:00:00.000Z'), NOW)).toBe(THREAD_STEADY_MS)
  })

  it('treats the settle window as exclusive at its far edge', () => {
    const justInside = new Date(NOW - THREAD_SETTLE_WINDOW_MS + 1).toISOString()
    const exactlyOut = new Date(NOW - THREAD_SETTLE_WINDOW_MS).toISOString()
    expect(threadRefreshMs(at(justInside), NOW)).toBe(THREAD_SETTLE_MS)
    expect(threadRefreshMs(at(exactlyOut), NOW)).toBe(THREAD_STEADY_MS)
  })

  it('treats a future timestamp as brand new rather than ancient', () => {
    expect(threadRefreshMs(at('2026-08-07T21:00:30.000Z'), NOW)).toBe(THREAD_SETTLE_MS)
  })

  it('uses the steady cadence for an empty or unparseable thread', () => {
    expect(threadRefreshMs([], NOW)).toBe(THREAD_STEADY_MS)
    expect(threadRefreshMs(at('not a date'), NOW)).toBe(THREAD_STEADY_MS)
  })

  it('finds the newest message wherever it sits in the array', () => {
    const rows = [
      { id: 'b', created_at: '2026-08-07T20:59:59.000Z' },
      { id: 'a', created_at: '2026-08-07T18:00:00.000Z' },
    ]
    expect(newestMessageAt(rows)).toBe(Date.parse('2026-08-07T20:59:59.000Z'))
    expect(threadRefreshMs(rows, NOW)).toBe(THREAD_SETTLE_MS)
  })

  // The two platforms are separate statements of one rule (mobile cannot
  // import src/lib). Drift is the failure mode, so it is asserted here.
  it('agrees with the web constants', () => {
    expect([THREAD_SETTLE_MS, THREAD_STEADY_MS, THREAD_SETTLE_WINDOW_MS])
      .toEqual([5_000, 60_000, 120_000])
  })
})

// ═══ MOBILE-MAIL-REDESIGN.B — the inbox list's own mechanics ═══════════
//
// The redesigned Mail tab (mockup §01/§02/§06) keeps every branchable
// decision here, per the house rule: screens have no render harness, so the
// screen stays thin and these carry the behaviour.

import {
  mergeMailPages,
  mailRowTime,
  mailboxFilterChips,
  mailRowMarks,
  archiveToggleMeta,
  readToggleMeta,
  mailListState,
  segCountLabel,
  ARCHIVE_UNDO_MS,
  MAIL_ERROR_STATE,
  ARCHIVED_FOOTNOTE,
} from './mail-conversations'

describe('mergeMailPages (keyset paging, INCLUSIVE cursor)', () => {
  const r = (id) => ({ id, subject: `s-${id}` })

  it('appends the next page after the rows already loaded', () => {
    expect(mergeMailPages([r('a'), r('b')], [r('c'), r('d')]).map(x => x.id))
      .toEqual(['a', 'b', 'c', 'd'])
  })

  // THE reason this function exists: `before` is inclusive on last_message_at,
  // so every page repeats the previous page's boundary row — deliberately
  // (established fact in the contract). Without the dedupe the same
  // conversation renders twice and FlatList throws duplicate-key warnings.
  it('drops the repeated boundary row, keeping the copy already on screen', () => {
    const merged = mergeMailPages([r('a'), r('b')], [r('b'), r('c')])
    expect(merged.map(x => x.id)).toEqual(['a', 'b', 'c'])
    expect(merged[1].subject).toBe('s-b')
  })

  it('drops a dupe anywhere in the incoming page, not just at its head', () => {
    expect(mergeMailPages([r('a'), r('b')], [r('c'), r('a'), r('d')]).map(x => x.id))
      .toEqual(['a', 'b', 'c', 'd'])
  })

  it('dedupes within the incoming page too — one server hiccup must not crash FlatList', () => {
    expect(mergeMailPages([r('a')], [r('b'), r('b')]).map(x => x.id)).toEqual(['a', 'b'])
  })

  it('skips incoming rows with no id — they cannot be deduped or keyed', () => {
    expect(mergeMailPages([r('a')], [{ subject: 'ghost' }, null, r('b')]).map(x => x.id))
      .toEqual(['a', 'b'])
  })

  it('handles missing halves and never mutates its inputs', () => {
    expect(mergeMailPages(undefined, [r('a')]).map(x => x.id)).toEqual(['a'])
    expect(mergeMailPages([r('a')], undefined).map(x => x.id)).toEqual(['a'])
    const existing = [r('a')]
    const incoming = [r('b')]
    mergeMailPages(existing, incoming)
    expect(existing).toHaveLength(1)
    expect(incoming).toHaveLength(1)
  })
})

describe('mailRowTime (mockup §01 — 10:42 / Yest / Tue / 12 Aug)', () => {
  // Local wall-clock "now", Saturday 29 Aug 2026 midday.
  const NOW = new Date(2026, 7, 29, 12, 0, 0)
  const local = (...args) => new Date(...args).toISOString()

  it('is empty for nothing and for garbage', () => {
    expect(mailRowTime(null, NOW)).toBe('')
    expect(mailRowTime(undefined, NOW)).toBe('')
    expect(mailRowTime('not a date', NOW)).toBe('')
  })

  it('shows the time of day for today', () => {
    const s = mailRowTime(local(2026, 7, 29, 10, 42), NOW)
    expect(s).toMatch(/:\d{2}/)
    expect(s).not.toMatch(/Aug/)
  })

  it('treats a future timestamp (clock skew) as today, not as a date', () => {
    expect(mailRowTime(local(2026, 7, 29, 13, 5), NOW)).toMatch(/:\d{2}/)
    // Even a future DAY — a phone clock a day behind the server must see a
    // slightly odd time, never tomorrow's weekday.
    expect(mailRowTime(local(2026, 7, 30, 9, 0), NOW)).toMatch(/:\d{2}/)
  })

  it('says Yest for yesterday — by calendar day, not by 24 hours', () => {
    expect(mailRowTime(local(2026, 7, 28, 23, 55), NOW)).toBe('Yest')
    // 23.9h ago but the same calendar day as yesterday? No — 12:06 on the
    // 28th is still yesterday even though it is >24h before NOW's evening
    // reads; and 00:05 on the 29th is today even though it is <13h away.
    expect(mailRowTime(local(2026, 7, 28, 12, 6), NOW)).toBe('Yest')
    expect(mailRowTime(local(2026, 7, 29, 0, 5), NOW)).toMatch(/:\d{2}/)
  })

  it('shows the weekday inside the last week', () => {
    const d = new Date(2026, 7, 25, 9, 0) // Tuesday, 4 days back
    expect(mailRowTime(d.toISOString(), NOW))
      .toBe(d.toLocaleDateString(undefined, { weekday: 'short' }))
  })

  it('falls to day-month at exactly a week, and never wears a weekday there', () => {
    const d = new Date(2026, 7, 22, 9, 0) // Saturday, 7 days back — same weekday as NOW
    expect(mailRowTime(d.toISOString(), NOW))
      .toBe(d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))
  })

  it('adds the year once it is not this year', () => {
    const d = new Date(2025, 11, 20, 9, 0)
    expect(mailRowTime(d.toISOString(), NOW))
      .toBe(d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }))
  })
})

describe('mailboxFilterChips (mockup §01 — All accounts / accounts@ / stillorgan@)', () => {
  it('renders nothing for zero or one account — a filter over one mailbox is noise', () => {
    expect(mailboxFilterChips([])).toEqual([])
    expect(mailboxFilterChips(undefined)).toEqual([])
    expect(mailboxFilterChips([{ id: 'm1', address: 'a@x.com' }])).toEqual([])
  })

  it('leads with All accounts (id null = no filter param), then one chip per mailbox in order', () => {
    const chips = mailboxFilterChips([
      { id: 'm1', address: 'accounts@hatchstreetfitness.com' },
      { id: 'm2', address: 'stillorgan@un1t.com' },
    ])
    expect(chips).toEqual([
      { id: null, label: 'All accounts' },
      { id: 'm1', label: 'accounts@' },
      { id: 'm2', label: 'stillorgan@' },
    ])
  })

  it('falls back to the label, then a plain word, when the address cannot be shortened', () => {
    const chips = mailboxFilterChips([
      { id: 'm1', label: 'Front desk' },
      { id: 'm2' },
      { id: 'm3', address: '@broken' },
    ])
    expect(chips.map(c => c.label)).toEqual(['All accounts', 'Front desk', 'Mailbox', 'Mailbox'])
  })

  it('ignores holes and mailboxes without an id — and hides the row if that leaves one', () => {
    expect(mailboxFilterChips([null, { address: 'x@y.com' }, { id: 'm1', address: 'a@b.com' }]))
      .toEqual([])
  })
})

describe('mailRowMarks (mockup §01 note 4 — ✓ means "our word was last")', () => {
  it('shows the check only for outbound-last — a null direction must not claim we answered', () => {
    expect(mailRowMarks({ last_message_direction: 'outbound' }).showCheck).toBe(true)
    expect(mailRowMarks({ last_message_direction: 'inbound' }).showCheck).toBe(false)
    expect(mailRowMarks({ last_message_direction: null }).showCheck).toBe(false)
    expect(mailRowMarks({}).showCheck).toBe(false)
  })

  it('shows the paperclip only for a stored real attachment', () => {
    expect(mailRowMarks({ has_attachments: true }).showClip).toBe(true)
    expect(mailRowMarks({ has_attachments: false }).showClip).toBe(false)
    expect(mailRowMarks({ has_attachments: 1 }).showClip).toBe(false)
  })

  it('is safe on junk', () => {
    expect(mailRowMarks(null)).toEqual({ showCheck: false, showClip: false })
  })
})

describe('archiveToggleMeta (mockup §02 — swipe right, five-second undo)', () => {
  it('archives a live row, and undo puts it back to not-archived', () => {
    expect(archiveToggleMeta({ status: 'open', archived: false })).toEqual({
      next: true, undoTo: false, snack: 'Conversation archived', underlay: 'ARCHIVE',
    })
  })

  it('brings an archived row back, and undo re-archives it', () => {
    expect(archiveToggleMeta({ status: 'closed', archived: true })).toEqual({
      next: false, undoTo: true, snack: 'Moved to inbox', underlay: 'INBOX',
    })
  })

  // MAIL-ARCH.2 — 🔴 THE SWIPE-REOPEN BUG, pinned. The server counts legacy
  // `solved` rows as LIVE and stamps them `archived:false` (they list in the
  // Inbox). This derivation used to OR the status back in
  // (`row.archived === true || isArchivedStatus(row.status)`), so a live
  // solved row was presented as archived: the underlay said INBOX and the
  // swipe sent `{archived:false}` — a "reopen" of a conversation that was
  // never closed, while the operator believed they had archived it. The stamp
  // is the whole answer; status is never OR-ed back in.
  it('a solved row the server stamped LIVE archives on swipe — it is not presented as archived', () => {
    expect(archiveToggleMeta({ status: 'solved', archived: false })).toEqual({
      next: true, undoTo: false, snack: 'Conversation archived', underlay: 'ARCHIVE',
    })
    // …and needs_reply on the same row changes nothing about the verb.
    expect(archiveToggleMeta({ status: 'solved', archived: false, needs_reply: true }).next).toBe(true)
  })

  it('with no stamp at all, only `closed` reads as archived — the same fallback the server and web use', () => {
    // Unreachable from the Mail tab (conversationToInboxRow always stamps a
    // boolean), pinned so the fallback agrees with shared/mail-vocabulary's
    // isArchived rather than the conversation-era solved||closed reading.
    expect(archiveToggleMeta({ status: 'closed' }).next).toBe(false)
    expect(archiveToggleMeta({ status: 'solved' }).next).toBe(true)
    expect(archiveToggleMeta({ status: 'open' }).next).toBe(true)
  })

  it('treats junk as a live row — the common case, and the safe direction', () => {
    expect(archiveToggleMeta(null).next).toBe(true)
  })
})

describe('readToggleMeta (mockup §02 note 1 — left swipe toggles read state)', () => {
  it('marks an unread row read (seen=true is the wire value)', () => {
    expect(readToggleMeta({ unread: true })).toEqual({ seen: true, label: 'READ' })
  })

  it('marks a read row unread — the "deal with this later" gesture', () => {
    expect(readToggleMeta({ unread: false })).toEqual({ seen: false, label: 'UNREAD' })
    expect(readToggleMeta({})).toEqual({ seen: false, label: 'UNREAD' })
    expect(readToggleMeta(null)).toEqual({ seen: false, label: 'UNREAD' })
  })
})

describe('mailListState (mockup §06 — the honest states, in the honest ORDER)', () => {
  it('renders the list whenever there are rows, even alongside an error banner', () => {
    expect(mailListState({ error: 'boom', rows: [{ id: 'a' }], mailboxes: [] })).toBe('list')
  })

  // The documented ordering: a failed fetch also leaves zero mailboxes, and
  // that has nothing to do with access — so error is judged BEFORE the
  // no-mailbox state. A failure must never wear an empty state's clothes.
  it('calls a failed empty fetch an error, never "no accounts" and never "inbox zero"', () => {
    expect(mailListState({ error: 'boom', rows: [], mailboxes: [] })).toBe('error')
    expect(mailListState({ error: 'boom', rows: [], mailboxes: [{ id: 'm' }] })).toBe('error')
  })

  it('separates "no accounts here" from a genuinely empty view', () => {
    expect(mailListState({ error: null, rows: [], mailboxes: [] })).toBe('no_mailboxes')
    expect(mailListState({ error: null, rows: [], mailboxes: [{ id: 'm' }] })).toBe('empty')
  })
})

describe('segCountLabel (the Needs reply count on the view strip)', () => {
  it('renders nothing at zero or below, or for junk — a "0" pill is noise', () => {
    expect(segCountLabel(0)).toBeNull()
    expect(segCountLabel(-2)).toBeNull()
    expect(segCountLabel(undefined)).toBeNull()
    expect(segCountLabel(NaN)).toBeNull()
  })

  it('caps at 99+ like every badge in the app', () => {
    expect(segCountLabel(3)).toBe('3')
    expect(segCountLabel(99)).toBe('99')
    expect(segCountLabel(100)).toBe('99+')
  })
})

describe('conversationToInboxRow.archived (the swipe verb reads it, so the row must carry it)', () => {
  it('is true for the server flag and for a stampless closed row, false for live rows (stampless solved is live — MAIL-ARCH.4)', () => {
    expect(conversationToInboxRow({ id: 't', archived: true, status: 'open' }).archived).toBe(true)
    expect(conversationToInboxRow({ id: 't', status: 'closed' }).archived).toBe(true)
    expect(conversationToInboxRow({ id: 't', status: 'solved' }).archived).toBe(false)
    expect(conversationToInboxRow({ id: 't', status: 'solved', archived: true }).archived).toBe(true)
    expect(conversationToInboxRow({ id: 't', status: 'open' }).archived).toBe(false)
    expect(conversationToInboxRow({ id: 't', status: 'pending' }).archived).toBe(false)
  })
})

describe('redesign constants', () => {
  it('gives undo the approved five seconds', () => {
    expect(ARCHIVE_UNDO_MS).toBe(5000)
  })

  it('says a failure is a failure, in the approved words', () => {
    expect(MAIL_ERROR_STATE.title).toBe("Couldn't load your mail")
    expect(MAIL_ERROR_STATE.body).toMatch(/connection problem, not an empty inbox/)
  })

  it('explains the archived list refills itself', () => {
    expect(ARCHIVED_FOOTNOTE).toMatch(/reply brings a conversation back/)
  })
})

import { insertRowAt } from './mail-conversations'

describe('insertRowAt (undo puts the row back where it was)', () => {
  const r = (id) => ({ id })

  it('re-inserts at the remembered index', () => {
    expect(insertRowAt([r('a'), r('c')], r('b'), 1).map(x => x.id)).toEqual(['a', 'b', 'c'])
    expect(insertRowAt([r('b'), r('c')], r('a'), 0).map(x => x.id)).toEqual(['a', 'b', 'c'])
  })

  it('clamps an index the shrunken list no longer has, and treats -1 as "append"', () => {
    expect(insertRowAt([r('a')], r('z'), 9).map(x => x.id)).toEqual(['a', 'z'])
    expect(insertRowAt([r('a')], r('z'), -1).map(x => x.id)).toEqual(['a', 'z'])
  })

  it('does not duplicate a row the list already has (a focus refresh raced the undo)', () => {
    expect(insertRowAt([r('a'), r('b')], r('b'), 0).map(x => x.id)).toEqual(['a', 'b'])
  })

  it('does not mutate the input', () => {
    const rows = [r('a')]
    insertRowAt(rows, r('b'), 0)
    expect(rows.map(x => x.id)).toEqual(['a'])
  })
})

// ═══ MAIL-REFINE.1 — the redesigned row + the flat thread ═══════════════

describe('mailRowDisplay', () => {
  it('needs reply = the amber rail ONLY — the chip is gone from live rows', () => {
    const d = mailRowDisplay({ archived: false, needs_reply: true, unread: false })
    expect(d.rail).toBe(true)
    expect(d.chip).toBeNull()
  })

  it('an answered live row shows neither rail nor chip', () => {
    const d = mailRowDisplay({ archived: false, needs_reply: false })
    expect(d.rail).toBe(false)
    expect(d.chip).toBeNull()
  })

  it('archived keeps its chip and never a rail, whatever needs_reply says', () => {
    const d = mailRowDisplay({ archived: true, needs_reply: true })
    expect(d.rail).toBe(false)
    expect(d.chip).toEqual({ label: 'Archived', cls: 'bg-tone-neutral', text: 'text-un1t-subtle' })
  })

  it('the server stamp outranks status re-derivation — a solved row stamped live IS live', () => {
    // The inbox-vs-ticketing lesson: legacy `solved` rows are live on the
    // wire; the route stamps archived:false and re-derivation must not
    // override it.
    const d = mailRowDisplay({ archived: false, status: 'solved', needs_reply: true })
    expect(d.rail).toBe(true)
    expect(d.chip).toBeNull()
  })

  it('falls back to status/direction for conversation-shaped callers with no stamps', () => {
    expect(mailRowDisplay({ status: 'open', last_message_direction: 'inbound' }).rail).toBe(true)
    expect(mailRowDisplay({ status: 'open', last_message_direction: 'outbound' }).rail).toBe(false)
    expect(mailRowDisplay({ status: 'closed' }).chip?.label).toBe('Archived')
  })

  it('unread demands === true — a truthy accident is not a blue dot', () => {
    expect(mailRowDisplay({ unread: true }).unread).toBe(true)
    expect(mailRowDisplay({ unread: 1 }).unread).toBe(false)
    expect(mailRowDisplay({}).unread).toBe(false)
  })

  it('the account tag is the row mailbox_label (null when only one mailbox is visible)', () => {
    expect(mailRowDisplay({ mailbox_label: 'accounts@' }).accountTag).toBe('accounts@')
    expect(mailRowDisplay({ mailbox_label: null }).accountTag).toBeNull()
  })
})

describe('flatThreadPlan', () => {
  const msgs = [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }]

  it('expands ONLY the newest by default — a long thread stops being a wall', () => {
    expect(flatThreadPlan(msgs).map(p => p.collapsed)).toEqual([true, true, false])
  })

  it('a single-message thread renders expanded', () => {
    expect(flatThreadPlan([{ id: 'only' }])[0].collapsed).toBe(false)
  })

  it('a tap-open override expands an older message; tapping again collapses it', () => {
    const open = new Map([['m1', true]])
    expect(flatThreadPlan(msgs, open).map(p => p.collapsed)).toEqual([false, true, false])
    const closed = new Map([['m1', false]])
    expect(flatThreadPlan(msgs, closed).map(p => p.collapsed)).toEqual([true, true, false])
  })

  it('the newest can be collapsed by its own override', () => {
    const o = new Map([['m3', false]])
    expect(flatThreadPlan(msgs, o).map(p => p.collapsed)).toEqual([true, true, true])
  })

  it('tolerates garbage', () => {
    expect(flatThreadPlan(null)).toEqual([])
    expect(flatThreadPlan(undefined, null)).toEqual([])
  })
})

describe('flatMessageMeta', () => {
  const now = new Date('2026-08-31T12:00:00Z')

  it('a note is a note FIRST, even though it is stored outbound — the one mistake', () => {
    const m = flatMessageMeta(
      { direction: 'outbound', is_internal_note: true, author_name: 'Alex', text_body: 'call them' },
      { now },
    )
    expect(m.tone).toBe('note')
    expect(m.who).toBe('Alex')
  })

  it('outbound gets the dark "me" avatar and never right-alignment cues', () => {
    const m = flatMessageMeta(
      { direction: 'outbound', author_name: 'Richard Ivers', from_email: 'accounts@x.ie', text_body: 'Hi' },
      { now },
    )
    expect(m.tone).toBe('out')
    expect(m.dark).toBe(true)
    expect(m.initials).toBe('RI')
    expect(m.who).toBe('Richard Ivers')
  })

  it('an outbound row with no author still says You (mail-client reads have no author)', () => {
    const m = flatMessageMeta({ direction: 'outbound', text_body: 'x' }, { now })
    expect(m.who).toBe('You')
  })

  it('inbound leads with the requester name, address alongside, light avatar', () => {
    const m = flatMessageMeta(
      { direction: 'inbound', from_email: 'jordan.sample@example.test', text_body: 'Hi there' },
      { fallbackName: 'Jordan Sample', now },
    )
    expect(m.tone).toBe('in')
    expect(m.dark).toBe(false)
    expect(m.initials).toBe('JS')
    expect(m.who).toBe('Jordan Sample')
    expect(m.address).toBe('jordan.sample@example.test')
  })

  it('with no name at all the address carries the row, first letter as the avatar', () => {
    const m = flatMessageMeta(
      { direction: 'inbound', from_email: 'eleanor@dublincity.ie', text_body: 'x' },
      { now },
    )
    expect(m.who).toBe('eleanor@dublincity.ie')
    expect(m.initials).toBe('E')
  })

  it('the snippet is the body with whitespace collapsed — one line, no newlines', () => {
    const m = flatMessageMeta(
      { direction: 'inbound', text_body: '  Hi,\n\n  our records   show…  ' },
      { now },
    )
    expect(m.snippet).toBe('Hi, our records show…')
  })

  it('garbage never renders "Invalid Date" or undefined', () => {
    const m = flatMessageMeta({ direction: 'inbound' }, { now })
    expect(m.when).toBe('')
    expect(m.snippet).toBe('')
    expect(m.initials).toBe('?')
  })
})

// ── MAIL-REFINE.2 — merged-in provenance dividers ───────────────────────
import { mergedInDividers } from './mail-conversations'

describe('mergedInDividers', () => {
  const msgs = [
    { id: 'm1', created_at: '1' },
    { id: 'a1', merged_from_ticket_id: 'T-src', created_at: '2' },
    { id: 'a2', merged_from_ticket_id: 'T-src', created_at: '3' },
    { id: 'b1', merged_from_ticket_id: 'T-other', created_at: '4' },
  ]

  it('marks the FIRST message of each absorbed group with subject + count', () => {
    const map = mergedInDividers(msgs, [{ id: 'T-src', subject: 'RE: Meter reading' }])
    expect(map.get('a1')).toEqual({ subject: 'RE: Meter reading', count: 2 })
    expect(map.get('a2')).toBeUndefined()
    expect(map.get('b1')).toEqual({ subject: null, count: 1 })
    expect(map.get('m1')).toBeUndefined()
  })

  it('answers an empty map for an unmerged thread and survives garbage', () => {
    expect(mergedInDividers([{ id: 'x' }], []).size).toBe(0)
    expect(mergedInDividers(null, null).size).toBe(0)
  })
})

// ── MAIL-REPLY-QUOTE.1 — snippet excludes quoted text ────────────────────
import { flatMessageMeta as flatMessageMetaForQuote } from './mail-conversations'

describe('flatMessageMeta — snippet excludes quoted text (MAIL-REPLY-QUOTE.1)', () => {
  it('previews only the words above the quote', () => {
    const meta = flatMessageMetaForQuote({ direction: 'outbound', text_body: 'Yes.\n\nOn Mon 7 Sep 2026 at 13:34, A <a@b.c> wrote:\n> old', created_at: '2026-09-07T12:40:00Z' })
    expect(meta.snippet).toBe('Yes.')
  })
})

// ── MAIL-READER.M1 — the compact reader's screen decisions ───────────────
describe('TICKET_VIEW_TABS — the Spam view', () => {
  it('carries all five views in the shared order', () => {
    expect(TICKET_VIEW_TABS.map(v => v.id))
      .toEqual(['inbox', 'needs_reply', 'sent', 'archived', 'spam'])
  })

  it('sends spam as its own ?view= value', () => {
    expect(ticketViewWire('spam')).toBe('spam')
  })

  it('gives the spam view its own empty copy', () => {
    const spam = ticketViewTab('spam')
    expect(spam.emptyTitle).toBe('No spam')
    expect(spam.emptyBody).toMatch(/30 days/)
  })
})

describe('spamActionLabel', () => {
  it('offers to quarantine a live conversation', () => {
    expect(spamActionLabel({ is_spam: false })).toEqual({
      label: 'Mark as spam', next: true, icon: 'alert-circle-outline',
      failure: 'Couldn’t mark it as spam',
    })
  })

  it('offers to release a quarantined one', () => {
    expect(spamActionLabel({ is_spam: true })).toEqual({
      label: 'Not spam', next: false, icon: 'shield-checkmark-outline',
      failure: 'Couldn’t release it',
    })
  })

  it('treats a missing flag as live, like every other reader of it', () => {
    expect(spamActionLabel({}).next).toBe(true)
    expect(spamActionLabel(null).next).toBe(true)
  })

  // shared/mail-vocabulary's isSpam is deliberately STRICT (`=== true`), and
  // its own tests pin that against isUnread's deliberate tolerance. A
  // hand-rolled `!!conversation?.is_spam` reads a string 'true' or a bare 1 as
  // spam — this is the drift MAIL-ARCH.2 already fixed once for isArchived,
  // via archiveToggleMeta's OR-ing bug, and the same seam exists here to keep
  // it from happening a second time on a second flag.
  it('reads is_spam through the strict shared predicate, not a hand-rolled truthy check', () => {
    expect(spamActionLabel({ is_spam: 'true' }).next).toBe(true)
    expect(spamActionLabel({ is_spam: 1 }).next).toBe(true)
    expect(spamActionLabel({ is_spam: true }).next).toBe(false)
  })

  // The release direction of `Couldn't ${label.toLowerCase()}` composes to
  // "Couldn't not spam" — a double negative an operator would actually read.
  // toggleArchive (mobile/app/(staff)/email/[conversationId].jsx) already
  // solves this by branching on direction; spamActionLabel must own the same
  // finished sentence rather than leave the screen to derive one.
  it('returns a direction-aware failure phrase, so the screen never derives "Couldn\'t not spam"', () => {
    expect(spamActionLabel({ is_spam: false }).failure).toBe('Couldn’t mark it as spam')
    expect(spamActionLabel({ is_spam: true }).failure).toBe('Couldn’t release it')
  })
})

describe('shortMailboxLabel', () => {
  it('takes the leading segment of the full label', () => {
    // 🔴 `label`, not `name` — MAILBOX_COLUMNS
    // (src/app/api/email/mail/_conversation.js) is 'id, location_id, address,
    // label, is_default, active, egress'; email_mailboxes has no `name`
    // column, and mailboxLabel() (this file, below) already reads `.label`.
    expect(shortMailboxLabel({ label: 'Accounts - Hatch Street' })).toBe('Accounts')
  })

  it('leaves a label with no separator alone', () => {
    expect(shortMailboxLabel({ label: 'Accounts' })).toBe('Accounts')
  })

  it('is null when there is no mailbox, so the caller says it in words', () => {
    // 🔴 mailbox_id is ON DELETE SET NULL: a deleted address ORPHANS its
    // correspondence rather than hiding it, and "No mailbox on this
    // conversation" is the sentence that keeps that visible. Never a chip
    // shortened to nothing.
    expect(shortMailboxLabel(null)).toBe(null)
    expect(shortMailboxLabel({})).toBe(null)
  })
})

describe('accountChipLabel', () => {
  it('prefixes the short label with "@ "', () => {
    expect(accountChipLabel({ label: 'Accounts - Hatch Street' })).toBe('@ Accounts')
  })

  it('falls back to the no-mailbox SENTENCE, never a chip shortened to nothing', () => {
    // 🔴 mailbox_id is ON DELETE SET NULL: a deleted address orphans its
    // correspondence rather than hiding it. The no-mailbox case must stay a
    // sentence in words, the same NO_MAILBOX_LINE Details already shows.
    expect(accountChipLabel(null)).toBe(NO_MAILBOX_LINE)
    expect(accountChipLabel({})).toBe(NO_MAILBOX_LINE)
  })
})

describe('headerDetailLines', () => {
  it('names the mailbox in full, the live audience and the opener', () => {
    const lines = headerDetailLines(
      { mailbox: { label: 'Accounts - Hatch Street', address: 'accounts@hatchstreetfitness.com' } },
      { primary: 'On this thread: Jordan Sample <dse@docusign.net>', opener: 'Opened by Jordan Sample' },
    )
    expect(lines).toEqual([
      { key: 'mailbox', label: 'Account', value: 'Accounts - Hatch Street' },
      { key: 'thread', label: null, value: 'On this thread: Jordan Sample <dse@docusign.net>' },
      { key: 'opener', label: null, value: 'Opened by Jordan Sample' },
    ])
  })

  it('omits the opener when the server did not diverge them', () => {
    const lines = headerDetailLines({ mailbox: { label: 'A' } }, { primary: 'On this thread: x' })
    expect(lines.map(l => l.key)).toEqual(['mailbox', 'thread'])
  })

  it('says the no-mailbox case in words', () => {
    const lines = headerDetailLines({}, { primary: 'On this thread: x' })
    expect(lines[0]).toEqual({
      key: 'mailbox', label: 'Account', value: 'No mailbox on this conversation',
    })
  })
})

describe('audienceSummary', () => {
  const mailbox = { address: 'accounts@hatchstreetfitness.com' }

  it('is short on the face and full behind the info tap', () => {
    const summary = audienceSummary(
      { requester_email: 'dse@docusign.net', mailbox },
      { to: ['dse@docusign.net', 'sean@x.test'] },
    )
    expect(summary.short).toBe('To dse@docusign.net & 1 other')
    expect(summary.full).toBe(
      'Sends an email to dse@docusign.net and 1 other · replies come back to accounts@hatchstreetfitness.com',
    )
    expect(summary.disabled).toBe(false)
  })

  it('names one recipient without a count', () => {
    const summary = audienceSummary({ requester_email: 'a@x.test', mailbox }, { to: ['a@x.test'] })
    expect(summary.short).toBe('To a@x.test')
  })

  it('pluralises past two', () => {
    const summary = audienceSummary(
      { requester_email: 'a@x.test', mailbox },
      { to: ['a@x.test', 'b@x.test', 'c@x.test'] },
    )
    expect(summary.short).toBe('To a@x.test & 2 others')
  })

  it('short and full come from ONE derivation, so they cannot disagree', () => {
    // The bug this shape exists to prevent (EMAIL-PARTICIPANTS.12): the
    // placeholder naming one person and the footer naming another, on the
    // screen where a wrong name is most expensive. Both read
    // conversationReplyAudience.
    const conversation = { requester_email: 'requester@x.test', mailbox }
    const summary = audienceSummary(conversation, { to: ['live@x.test'] })
    expect(summary.short).toContain('live@x.test')
    expect(summary.full).toContain('live@x.test')
    expect(summary.short).not.toContain('requester@x.test')
  })

  it('a disabled audience shows the reason on the face, never a summary', () => {
    // There is no ⓘ to hide a refusal behind: the operator needs the sentence.
    const summary = audienceSummary({ requester_email: 'a@x.test', mailbox }, { empty: true })
    expect(summary.disabled).toBe(true)
    expect(summary.short).toBe(summary.full)
    expect(summary.full).toMatch(/nobody to reply to/)
  })

  // Three gaps no test previously went through THIS wrapper for — covered
  // for conversationReplyAudienceMeta directly, but a regression in
  // audienceSummary's own delegation (checking over_cap directly instead of
  // meta.disabled, say) would not have been caught by those.
  it('over_cap disables the summary and shows the cap sentence, not a compacted count', () => {
    const wide = Array.from({ length: 30 }, (_, i) => `p${i}@x.com`)
    const summary = audienceSummary(
      { requester_email: 'a@x.test', mailbox },
      { to: wide, mode: 'reply_all', over_cap: true, empty: false },
    )
    expect(summary.disabled).toBe(true)
    expect(summary.short).toBe(summary.full)
    expect(summary.full).toBe(
      'This thread has 30 recipients — too many for one reply. Remove some on the web before replying.',
    )
  })

  it('falls back to the requester address when replyRecipients is null — not an invented refusal', () => {
    const summary = audienceSummary({ requester_email: 'a@x.test', mailbox }, null)
    expect(summary.disabled).toBe(false)
    expect(summary.short).toBe('To a@x.test')
    expect(summary.full).toBe(
      'Sends an email to a@x.test · replies come back to accounts@hatchstreetfitness.com',
    )
  })

  it('a conversation with no requester is disabled, whatever replyRecipients says', () => {
    const summary = audienceSummary({ requester_email: null, mailbox }, { to: ['a@x.test'] })
    expect(summary.disabled).toBe(true)
    expect(summary.short).toBe(summary.full)
    expect(summary.full).toBe(
      'This conversation has no requester address, so it cannot be replied to. You can still add an internal note.',
    )
  })
})

describe('composerCap', () => {
  it('is 40% of the space above the keyboard, for an ordinary phone', () => {
    expect(composerCap(800)).toBe(320)
  })

  it('never goes below a usable floor when the fraction alone would still fit', () => {
    // A short landscape window or a big keyboard must not shrink the composer
    // to a slot nothing fits in — as long as the floor itself still fits in
    // the space actually measured (see the landscape case below for when it
    // does not).
    expect(composerCap(300)).toBe(168)
    expect(composerCap(0)).toBe(168)
  })

  it('answers the floor for a height it cannot read', () => {
    for (const input of [null, undefined, NaN, -10, 'tall']) {
      expect(composerCap(input)).toBe(168)
    }
  })

  // Small phone, landscape, keyboard up: availableHeight can fall well under
  // the 168 floor (roughly 80-100pt here). The floor exists to keep the
  // composer USABLE, not to promise a height the screen does not have — a
  // maxHeight bigger than what onLayout actually measured is never sane, so
  // availableHeight itself must win the clamp, even over the floor.
  it('never returns more than availableHeight itself, even when that is under the floor', () => {
    expect(composerCap(90)).toBe(90)
    expect(composerCap(100)).toBe(100)
    expect(composerCap(150)).toBe(150)
  })

  // iPad (mobile/app.config.js: supportsTablet: true). The hydrated-draft
  // flow expands the composer WITHOUT taking focus, so no keyboard is raised
  // and availableHeight is roughly the whole screen — 40% of THAT is
  // uncapped unless a ceiling exists. Desktop's identical 40% never needed
  // one because it resolves against a card already bounded at 78vh, a bound
  // that does not carry over to a raw screen height.
  it('never grows past a named ceiling on a tall, keyboard-less screen', () => {
    const capped = composerCap(1200)
    expect(capped).toBeLessThan(1200 * 0.4)
    expect(capped).toBe(composerCap(2000)) // same ceiling regardless of how tall the screen gets
  })

  it('the ceiling never binds on an ordinary phone, where 40% already sits well under it', () => {
    expect(composerCap(800)).toBe(320)
  })
})
