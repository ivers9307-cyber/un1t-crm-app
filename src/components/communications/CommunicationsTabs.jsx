'use client'

// Sub-tab navigation for /communications — the Messages landing's own
// strip. Pure UI — the parent layout already redirected away if neither
// underlying permission is held, and computes the two props below.
//
// DEEP.4 Task 2 (4B) — slimmed from six tabs to two. Send / Sent /
// Templates / Segments moved to communications/(marketing-era) (their
// own route group + their own HubTabs-based strip — see that layout's
// header comment), because they're campaign-lifecycle content with zero
// inbox coupling. What's left here is genuinely Messages territory: the
// unified WhatsApp/Instagram inbox and the email support-ticket queue.
//
// INBOX-SURFACE.C adds a THIRD tab, conditionally: Mail, the other half of the
// ticketing A/B. `canMail` is DATA-gated, not permission-gated — the layout
// resolves it by asking whether this studio has an active account on that
// surface — because a tab that opens onto a surface with nothing routed to it
// reads as broken mail, not as a feature that is off.
//
// The strip is Tabs in components/ui: someone with only one of the two sees no
// strip, because one tab is no choice.

import { usePathname } from 'next/navigation'
import { Tabs } from '@/components/ui'
import { usePolledCount } from '../use-polled-count'

export default function CommunicationsTabs({ canWhatsapp, canMail = false }) {
  const pathname = usePathname()

  // Conversations needing action (awaiting a reply or handed off) at the
  // active location — same endpoint + poller as the sidebar Communications
  // badge, so the two counts can never disagree.
  const inboxActionCount = usePolledCount({
    enabled: !!canWhatsapp,
    url: '/api/whatsapp/unread-count',
  })

  // INBOX-SURFACE.E — the Mail tab's needs-reply count (the only email badge
  // since RETIRE-TICKETS.1 deleted the ticket queue and its tab).
  // `enabled: !!canMail` matters: a studio with no mailboxes has nothing to
  // poll for, and polling anyway would be a request with no possible answer.
  const mailNeedsReplyCount = usePolledCount({
    enabled: !!canMail,
    // MAIL-BADGE.1 — the ESTATE count, matching the sidebar badge and the
    // All-locations tile: the tab opens a multi-location surface, so a
    // Hatch needs-reply must show here while the session sits on Stillorgan.
    url: '/api/email/mail/count?scope=all',
  })

  const tabs = [
    // UIX-P1b: one unified WhatsApp + Instagram queue — the separate
    // Instagram tab retired (/communications/instagram redirects here).
    canWhatsapp && { id: 'inbox',      label: 'WhatsApp & Instagram inbox', href: '/communications/inbox', badge: inboxActionCount },
    // RETIRE-TICKETS.1 — the "Email inbox" ticket-queue tab that sat here is
    // gone; Mail is the email surface. Labelled "Mail", NOT "Inbox": the
    // first tab is already an inbox, and two tabs called Inbox is an operator
    // guessing which queue they are opening. The route is /communications/mail
    // for the same reason — /communications/inbox has been the unified
    // WhatsApp + Instagram queue since UIX-P1b. "Ticket" stays the name of
    // the DATA MODEL only — the API and the `email_tickets` table are
    // deliberately unchanged.
    canMail && { id: 'mail', label: 'Mail', href: '/communications/mail', badge: mailNeedsReplyCount },
  ].filter(Boolean)

  return <Tabs tabs={tabs} pathname={pathname} label="Messages pages" className="max-w-3xl green:max-w-none" />
}
