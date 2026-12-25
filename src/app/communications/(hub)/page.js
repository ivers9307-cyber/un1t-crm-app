// /communications — landing/hub.
//
// Combined snapshot of email and WhatsApp activity for the
// current location (SMS was retired with Twilio, TWILIO-RETIRE.1).
// Stats only show for channels the user has permission for.
//
// DEEP.4 Task 2 (4B) — this stays the Messages landing (inbox/tickets are
// genuinely this hub's content), but 4 of its original 6 action cards
// (Send, Sent, Templates, List health) are now cross-links into
// communications/(marketing-era) — same URLs, different chrome on
// arrival (that group's own HubTabs strip, not this page). Their
// descriptions say so. WhatsApp inbox stays outright (Messages
// territory); Sequences stays outright too (an /automations cross-link
// that predates this PR and isn't part of the campaign-lifecycle move).
// The Mail card (né "Email inbox", RETIRE-TICKETS.1) deep-links the email
// surface.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { canUseCommunicationsHere } from '@/lib/communications-access'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { tierLabel } from '@/lib/whatsapp-number-health'
import { loadWhatsAppHubHealth } from './wa-hub-health.js'
import { ChevronRight, Mail, MessageCircle } from 'lucide-react'
import { Stat, buttonClasses } from '@/components/ui'

export const dynamic = 'force-dynamic'

// The rating's colour said this before; now it is words.
const QUALITY_HINT = { YELLOW: 'Needs a look', RED: 'A problem' }

function InboxLink({ href, icon: Icon, title, desc }) {
  return (
    <li>
      <Link href={href} className="flex min-h-[64px] items-center gap-3.5 rounded-xl px-3 py-3 hover:bg-un1t-surface focus-visible:-outline-offset-2">
        <Icon size={20} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-un1t-text">{title}</span>
          <span className="block text-sm text-un1t-subtle">{desc}</span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
      </Link>
    </li>
  )
}

export default async function CommunicationsHub() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // GATES-2 — the hub is about the ACTIVE studio; the layout is only the
  // coarse gate now, so this keeps the layout's old rule here.
  if (!canUseCommunicationsHere(user)) redirect('/')
  const canEmail = hasPermission(user, 'email')
  const canWhatsapp = hasPermission(user, 'whatsapp')
  // EMAIL-TICKET.4 key — the studio email surface, not the marketing `email`
  // one. Powers the Mail card below.
  const canEmailInbox = hasPermission(user, 'email_inbox')

  const db = createServerClient()
  const locationId = user.activeLocation?.id

  // SPLITNAV.1 — Messages is for conversations; campaign stats live under
  // Marketing (Sent, List health), so they are not loaded here any more.

  // WhatsApp stats
  // null: the count could not be read, which is never shown as 0.
  let unreadConvos = null, waHealth = null
  if (canWhatsapp && locationId) {
    // Number health (Meta quality rating + messaging tier) — stored by the
    // refresh-whatsapp-health cron (mig 329). The studio's default switched-on
    // number (WAORGNUMBER.1; wa-hub-health.js).
    waHealth = await loadWhatsAppHubHealth(locationId)

    // Unread = conversations with unread inbound messages.
    const { count: unread, error: unreadError } = await db
      .from('whatsapp_conversations')
      .select('id', { count: 'exact', head: true })
      .eq('location_id', locationId)
      .gt('unread_count', 0)
    unreadConvos = unreadError ? null : unread || 0
  }

  return (
    <div>
      {canWhatsapp && (
        <div className="mb-7 flex flex-wrap gap-x-12 gap-y-5">
          <Stat label="Unread WhatsApp" value={unreadConvos} hint={unreadConvos === null ? 'Could not be loaded. Refresh to try again.' : undefined} />
          {waHealth && (
            <>
              <Stat
                label="WhatsApp quality"
                value={waHealth.quality_rating
                  ? waHealth.quality_rating.charAt(0) + waHealth.quality_rating.slice(1).toLowerCase()
                  : (waHealth.quality_checked_at ? 'Unavailable' : 'Checking…')}
                hint={QUALITY_HINT[waHealth.quality_rating]}
              />
              <Stat label="Daily conversation limit" value={tierLabel(waHealth.messaging_limit_tier)} />
            </>
          )}
        </div>
      )}

      {(canWhatsapp || canEmailInbox) && (
        <>
          <h2 className="mb-1 text-lg font-bold">Your inboxes</h2>
          <ul className="-mx-3 max-w-2xl divide-y divide-un1t-border">
            {canWhatsapp && (
              <InboxLink
                href="/communications/inbox"
                icon={MessageCircle}
                title="WhatsApp inbox"
                desc={unreadConvos > 0 ? `${unreadConvos} unread conversation${unreadConvos === 1 ? '' : 's'}` : 'View and reply to conversations'}
              />
            )}
            {canEmailInbox && (
              <InboxLink href="/communications/mail" icon={Mail} title="Mail" desc="Read and answer studio email (accounts@, sales@…)" />
            )}
          </ul>
        </>
      )}

      {/* SPLITNAV.1 — one way into the marketing side from here, not five
          duplicate cards: Messages is conversations, Marketing is sends. */}
      {(canEmail || canWhatsapp) && (
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <p className="text-sm text-un1t-subtle">Campaigns, automations, templates and list health are under Marketing.</p>
          <Link href="/communications/send" className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'max-md:min-h-[44px]' })}>Open Marketing</Link>
        </div>
      )}
    </div>
  )
}
