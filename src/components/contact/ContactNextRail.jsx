// CC.2 — the "what happens next" rail of the command-centre contact
// page: needs-attention, open tasks, active sequences, upcoming event
// registrations, deals, races, HR devices, and the admin actions
// cluster at the bottom. Server component — cards moved verbatim from
// the old Overview / Activity / Admin tabs.

import { ChevronRight } from 'lucide-react'
import { Card, Tag } from '@/components/ui'
import ContactRaceHistory from '@/components/ContactRaceHistory'
import ContactEditDeleteActions from '@/components/ContactEditDeleteActions'
import InviteToAppButton from '@/components/InviteToAppButton'
import ContactAppAccountCard from '@/components/ContactAppAccountCard'
import MemberPasswordOverrideButton from '@/components/MemberPasswordOverrideButton'
import ContactDevicesCard from '@/components/ContactDevicesCard'
import { UpcomingEventsCard } from './EventRegistrationsCards'
import StudioTag from './StudioTag'
import { relativeTime, formatTime } from './format'
import { ROW, SUBHEAD } from './profile-ui'

const ATTENTION_DOT = { danger: 'bg-tone-rose-ink', warn: 'bg-tone-apricot-ink' }

export default function ContactNextRail({
  contact,
  attention = [],
  openTasks = [],
  sequences = [],
  upcomingBookings = [],
  deals = [],
  admin, // contactActionGates(user, contact).admin (src/lib/contact-page-gates.js): { canPasswordOverride, canEdit, canDelete, canInvite, hasUserAccount, canEditDevices, canLinkAccount }
  studioNames = null, // CARDLENS.2 — studioNameMap(); empty for a single-studio person
  canReadStudioCards = false, // contactWorkGates(user, contact).canReadStudioCards: Events + HR devices read at the contact's studio
}) {
  const showMore = canReadStudioCards
    || Boolean(admin?.canLinkAccount || admin?.canEdit || admin?.canDelete || admin?.canInvite || admin?.canPasswordOverride)
  return (
    <>
      {/* Needs attention — derived, forward-looking (contact-view lib). */}
      {attention.length > 0 && (
        <Card title="Needs attention">
          {attention.map((a) => (
            <div key={a.key} className={`flex items-start gap-2.5 ${ROW}`}>
              <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${ATTENTION_DOT[a.tone] || ATTENTION_DOT.warn}`} />
              <div className="min-w-0">
                <p className="text-sm font-medium text-un1t-text">{a.label}</p>
                {a.detail && <p className="text-sm text-un1t-subtle">{a.detail}</p>}
              </div>
            </div>
          ))}
        </Card>
      )}

      {/* Open tasks — manual to-dos only (mig 073). */}
      <Card title="Open tasks">
        {openTasks.length === 0 && (
          <p className="text-sm text-un1t-subtle">No open tasks</p>
        )}
        {openTasks.map(a => (
          <div key={a.id} className={ROW}>
            <p className="break-words text-sm font-medium text-un1t-text">{a.subject}</p>
            {a.due_date && (
              <p className="mt-0.5 text-sm text-un1t-subtle">{a.due_date} {a.due_time ? formatTime(a.due_time) : ''}</p>
            )}
          </div>
        ))}
      </Card>

      {/* CHURN-CONTACT.1 — Active sequences: what's queued to happen
          next, so you can see (and not double-enrol) an automation
          already running for this contact. */}
      {sequences.length > 0 && (
        <Card title="Active sequences">
          {sequences.map((s) => (
            <div key={s.id} className={`flex items-center justify-between gap-3 ${ROW}`}>
              <span className="min-w-0 break-words text-sm font-medium text-un1t-text">{s.email_sequences?.name || 'Sequence'}</span>
              <span className="whitespace-nowrap text-sm text-un1t-subtle">
                {s.next_step_at ? `next ${relativeTime(s.next_step_at)}` : 'queued'}
              </span>
            </div>
          ))}
        </Card>
      )}

      <UpcomingEventsCard bookings={upcomingBookings} studioNames={studioNames} />

      {/* Deals */}
      <Card title="Deals">
        {deals.length === 0 && <p className="text-sm text-un1t-subtle">No deals</p>}
        {deals.map(deal => (
          <div key={deal.id} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 ${ROW}`}>
            <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm font-medium text-un1t-text">{deal.title} <StudioTag locationId={deal.location_id} names={studioNames} /></span>
            {/* The dot is the studio's own colour for the stage. */}
            {deal.pipeline_stages?.name && (
              <Tag>
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: deal.pipeline_stages.color || undefined }} />
                {deal.pipeline_stages.name}
              </Tag>
            )}
          </div>
        ))}
      </Card>

      {/* CARDLENS.3 — the cards staff rarely need (events, HR straps, app
          account, admin) fold under one closed "More" section. Each keeps its
          own gate; the section is left out when the viewer could use none. */}
      {showMore && (
        <details className="group rounded-xl border border-un1t-border bg-un1t-bg">
          <summary className="flex min-h-[44px] cursor-pointer select-none list-none items-center justify-between rounded-xl px-4 py-3 text-sm font-semibold text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent green:text-lg green:font-bold [&::-webkit-details-marker]:hidden">
            More
            <ChevronRight size={16} aria-hidden="true" className="text-un1t-subtle transition-transform group-open:rotate-90" />
          </summary>
          <div className="space-y-5 px-4 pb-4 pt-1">
            {/* Race-event history (mig 086; HOST-MASTER.6b — host + internal
                events, hence "Events"). Rendered for members of the contact's
                studio (the route 404s anyone else, e.g. a crossover viewer); the
                component shows a "no races yet" message when empty. */}
            {canReadStudioCards && (
              <div>
                <h3 className={`${SUBHEAD} mb-3`}>Events</h3>
                <ContactRaceHistory contactId={contact.id} />
              </div>
            )}

            {/* HR devices: chest strap MAC registry (the route 403s a non-member
                of the contact's studio). */}
            {canReadStudioCards && (
              <ContactDevicesCard contactId={contact.id} canEdit={admin.canEditDevices} />
            )}

            {/* REPSET-P5 — App account link state + admin link/unlink tool.
                Master/owner only (staff never self-link their member contact —
                the Repset app hard-disables self-linking for anyone with
                has_ever_been_staff; an admin links from here instead). */}
            {admin.canLinkAccount && (
              <ContactAppAccountCard contactId={contact.id} contactName={contact.name} />
            )}

            {/* Admin actions — edit / delete, app invite, password override.
                Each keeps its existing permission gate. */}
            <div>
              <h3 className={`${SUBHEAD} mb-3`}>Admin</h3>
              <div className="flex flex-wrap items-center gap-3">
                {/* AUTH.1 — admin password override for members with a linked
                    CRM auth account. Master/owner only; contacts without a
                    user_id link have no CRM login to reset. */}
                {admin.canPasswordOverride && (
                  <MemberPasswordOverrideButton
                    contactId={contact.id}
                    contactLabel={contact.name || contact.email || 'this contact'}
                  />
                )}
                <ContactEditDeleteActions
                  contact={contact}
                  canEdit={admin.canEdit}
                  canDelete={admin.canDelete}
                />
                {admin.canInvite && (
                  <InviteToAppButton
                    contactId={contact.id}
                    hasUserAccount={admin.hasUserAccount}
                  />
                )}
                {/* NB: "Create in Glofox" (CreateInGlofoxButton) is NOT duplicated
                    here — it lives inside GlofoxProfileCard for unlinked contacts.
                    One place per component, as before. */}
              </div>
            </div>
          </div>
        </details>
      )}
    </>
  )
}
