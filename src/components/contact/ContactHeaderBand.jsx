// CC.2 — command-centre header band for /contacts/[id].
//
// Everything the operator should see without scrolling, whatever else
// they're doing on the page: member photo + PersonHeader (name, stage,
// linked accounts, the churn-radar risk), Message + PersonActionBar in the
// actions slot, how to reach them, alert tags (needs-attention + credits +
// next class), and the key figures (membership / LTV / arrears / attended /
// deals / first-90 / last attended). Server component — all data via props.

import { Mail, MessageSquare, Phone } from 'lucide-react'
import { Card, Tag, buttonClasses } from '@/components/ui'
import PersonHeader from '@/components/PersonHeader'
import PersonActionBar from '@/components/PersonActionBar'
// HOST-MASTER.6 — "No auto-enrol" chip + Manager+ toggle (client component).
import AutomationsExemptToggle from '@/components/AutomationsExemptToggle'
// MIAHATCH.6 — "Payment link sent" chip (client component, one small fetch).
import MiaPaymentLinkChip from './MiaPaymentLinkChip'
import { formatLastSeen } from '@/lib/person-view'
import { formatMoney, formatDate, nextClassLabel } from './format'
import { formatRecordDay, zoneForStudio } from '@/lib/record-time'
import { arrearsTile } from '@/components/command-centre-arrears'

// PULSE-90.4 — first-90-days journey status tags.
const PULSE_STATUS_TONE = {
  on_track:  'mint',
  completed: 'mint',
  behind:    'apricot',
  at_risk:   'rose',
  expired:   'neutral',
}
const PULSE_STATUS_LABEL = {
  on_track:  'On track',
  completed: 'Completed',
  behind:    'Behind',
  at_risk:   'At risk',
  expired:   'Window over',
}

// CANCEL-FORM.4 — the cancellation-form link chip. Hidden once the link is
// revoked or expired; rose once submitted (a request is waiting in Approvals).
// CONTACTDATES.1 — each date is the day on the clock of the studio the link
// was issued at (`zone`), in the short form it always had ("14/7/2026").
const CHIP_DAY = { day: 'numeric', month: 'numeric', year: 'numeric' }
export function cancellationLinkChip(link, zone = null) {
  if (!link || link.revoked_at) return null
  const via = link.channel === 'whatsapp' ? 'WhatsApp' : 'email'
  const day = (iso) => formatRecordDay(iso, zone, CHIP_DAY) ?? 'Invalid Date'
  if (link.used_at) {
    return { label: 'Cancel form submitted', tone: 'rose', title: `Submitted ${day(link.used_at)} — see Approvals` }
  }
  if (Date.parse(link.expires_at || '') < Date.now()) return null
  if (link.opened_at) {
    return { label: 'Cancel form opened', tone: 'apricot', title: `Opened ${day(link.opened_at)}, not submitted yet` }
  }
  return { label: `Cancel form sent`, tone: 'neutral', title: `Sent by ${via} ${day(link.issued_at)}, not opened yet` }
}

const ATTENTION_TONES = { danger: 'rose', warn: 'apricot' }

// A risk made on the page carries a tone; one from src/lib/contact-lens.js still
// carries colour classes, red for a debt or a high risk.
const riskTone = (risk) => risk.tone || (/red/.test(risk.cls || '') ? 'rose' : 'apricot')

// Funnel stages show the trial-credit + next-class chips (mirrors the
// DealCard BADGE_SLUGS set).
const BADGE_SLUGS = new Set(['new_lead', 'rebook', 'first_class', 'second_class', 'trial_done'])

// WAITLIST.6 — Cold is a DERIVED-board affordance. It stamps
// contacts.pipeline_dismissed_at and nothing but the classifier reads that
// stamp; mig 594's `pipelines.mode` keeps the classifier off a manual board, so
// on a Hatch Street waitlist contact the item looked like a decision and
// produced nothing. The board's own "Not interested" column is the decision.
//
// `manual` is resolved server-side by the page (the contact's location's
// primary pipeline), so this component adds NO fetch of its own.
const HEADER_ACTIONS = {
  derived: ['message', 'log_contact', 'task', 'sequence', 'cancel_form', 'cold'],
  manual: ['message', 'log_contact', 'task', 'sequence', 'cancel_form'],
}

// ROLEUI.2 — which flag (contactWorkGates in src/lib/contact-page-gates.js,
// judged at the contact's location) lets each kebab item through. Message
// has none: it deep-links to the composer, which gates its own channels.
// Missing flags hide the item: the menu fails closed.
// CONTACTLOG.1 — Log a contact writes `activities` under the Task rule.
const ACTION_GATE = { task: 'canTask', log_contact: 'canTask', sequence: 'canSequence', cancel_form: 'canCancelForm', cold: 'canCold' }

export function headerActions(manual, actionGates) {
  return HEADER_ACTIONS[manual ? 'manual' : 'derived']
    .filter((a) => !ACTION_GATE[a] || Boolean(actionGates?.[ACTION_GATE[a]]))
}

function StatTile({ label, value, tone = 'default' }) {
  const valueCls = tone === 'danger' ? 'text-un1t-danger' : 'text-un1t-text'
  return (
    <div className="min-w-0">
      <p className="text-sm text-un1t-subtle">{label}</p>
      <p className={`mt-0.5 break-words text-lg font-bold leading-tight tabular-nums ${valueCls}`}>
        {value}{value === '—' && <span className="sr-only"> Not known</span>}
      </p>
    </div>
  )
}

// `manual` defaults FALSE — Cold shown — so a caller that cannot resolve the
// contact's board keeps exactly today's behaviour. A failed lookup must never
// remove an operator action; an inert button beats a missing one.
// TZ.16 (D3 = A) — `timezone` is the contact's studio zone and `viewerZone` the
// viewer's active studio (a server render cannot see the browser): the
// next-class chip names the zone only when the two differ.
// CONTACTDATES.1 — every day the band writes is on a studio's clock, never the
// server's: "added" and the Glofox pause on the home studio's (`timezone`), the
// cancellation chip on its link's studio (`zones`, location id → zone), and
// "Last attended" on the studio the page's lens reads it for (`lastAttendedZone`,
// else the home studio's). A day names no zone.
// `membershipPlan` is the acting studio's plan name, as the membership card has it.
export default function ContactHeaderBand({ contact, person, risk, journey, metrics, attention = [], nextClassAt = null, timezone = null, viewerZone = null, zones = null, lastAttendedZone = null, canToggleExempt = false, cancellationLink = null, manual = false, actionGates = null, actingLocationId = null, membershipPlan = null }) {
  // CANCEL-FORM.4 — latest issued form link → one chip (sent / opened / submitted).
  const cancelChip = cancellationLinkChip(cancellationLink, zoneForStudio(zones, cancellationLink?.location_id, timezone))
  const funnel = BADGE_SLUGS.has(contact.pipeline_stage_slug)
  // CARDLENS.9 — the page's lens decides when it says (null = that studio knows no class).
  const lastAttended = metrics && 'lastAttendedAt' in metrics
    ? metrics.lastAttendedAt
    : (person?.lastAttendedAt || contact.last_attended_at)
  // HATCHINV.1 — `metrics.arrearsCents` is already Glofox + un1t.online EUR. When
  // un1t.online has the member overdue the tile follows the command centre's one
  // rule (never "€0" for an overdue with no amount); otherwise it is the old tile.
  const un1t = metrics.un1t?.overdue ? metrics.un1t : null
  const arrearsStat = un1t ? (
    <StatTile
      label="Arrears"
      value={arrearsTile(
        { arrearsCents: metrics.arrearsCents },
        { overdue: true, arrears_cents: 0, amount_unreported: un1t.amountUnreported, amount_not_eur: un1t.amountNotEur },
      ).text}
      tone="danger"
    />
  ) : (
    <StatTile
      label="Arrears"
      value={metrics.arrearsCents != null ? (formatMoney(metrics.arrearsCents, metrics.currency) || '—') : '—'}
      tone={metrics.arrearsCents > 0 ? 'danger' : 'default'}
    />
  )
  // GLOFOX-REACTIVE (mig 428) — membership pause, surfaced prominently
  // beside the name but framed NEUTRAL (amber, not the red "needs
  // attention" band): a paused member is on a planned freeze, not a
  // chase. resume_date comes from the Glofox service webhook; a past
  // date means the pause has lapsed, so we drop the "resumes …" suffix.
  const membershipPaused = contact.glofox_membership_state === 'paused'
  const pauseResumeFuture = membershipPaused && contact.glofox_membership_resume_at
    ? new Date(contact.glofox_membership_resume_at).getTime() > Date.now()
    : false
  const pauseResumeLabel = pauseResumeFuture ? formatDate(contact.glofox_membership_resume_at, timezone) : null

  return (
    <Card padding="none" className="mb-5">
      <div className="p-4 sm:p-6">
        <PersonHeader
          large
          name={contact.name}
          stageSlug={contact.pipeline_stage_slug}
          linkedCount={person ? person.accounts.length : 1}
          // GLOFOX-PROFILE — member photo (mig 196 glofox_image_url).
          // Plain <img>: Glofox CDN URLs aren't whitelisted for
          // next/image and adding a remote pattern per third-party
          // host isn't worth it for one avatar.
          avatar={contact.glofox_image_url ? (
            <img
              src={contact.glofox_image_url}
              alt={contact.name || 'Member'}
              className="h-14 w-14 shrink-0 rounded-full border border-un1t-border object-cover sm:h-16 sm:w-16"
            />
          ) : null}
          tags={(
            <>
              {/* CHURN-CONTACT.1 — the radar's at-risk signal, on the person. */}
              {risk && <Tag tone={riskTone(risk)} title={risk.title} className="max-md:whitespace-normal">{risk.label}</Tag>}
              {/* GLOFOX-REACTIVE — membership pause: prominent but neutral. */}
              {membershipPaused && (
                <Tag
                  tone="apricot"
                  title={pauseResumeLabel ? `Membership paused — resumes ${pauseResumeLabel}` : 'Membership paused'}
                >
                  Paused{pauseResumeLabel ? ` · resumes ${pauseResumeLabel}` : ''}
                </Tag>
              )}
            </>
          )}
        >
          {/* The composer on this page: the same place the menu's Message goes. */}
          <a href="#message" className={buttonClasses({ className: 'max-md:min-h-[44px]' })}>
            <MessageSquare size={16} aria-hidden="true" /> Message
          </a>
          {/* FUNNEL.4 — Message / Task / Sequence + the Cold toggle
              (WAITLIST.6: Cold only on a derived board). */}
          <PersonActionBar
            contactId={contact.id}
            // CARDLENS.6 — the kebab's Task, Log a contact and Sequence act at
            // the page's acting studio (the items that read locationId).
            locationId={actingLocationId || contact.location_id}
            actions={headerActions(manual, actionGates)}
            isCold={contact.pipeline_stage_slug === 'cold_lead'}
            large
          />
        </PersonHeader>

        {/* How to reach them: phone + email, clickable, with source +
            created for quick context. */}
        <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 break-words text-sm text-un1t-subtle">
          {contact.phone && (
            <a href={`tel:${contact.phone}`} className="inline-flex items-center gap-2 font-medium text-un1t-text hover:underline max-md:min-h-[44px]">
              <Phone size={16} aria-hidden="true" className="shrink-0 text-un1t-subtle" />{contact.phone}
            </a>
          )}
          {contact.email && (
            <a href={`mailto:${contact.email}`} className="inline-flex min-w-0 items-center gap-2 font-medium text-un1t-text hover:underline max-md:min-h-[44px]">
              <Mail size={16} aria-hidden="true" className="shrink-0 text-un1t-subtle" /><span className="min-w-0 break-all">{contact.email}</span>
            </a>
          )}
          <span>
            {(contact.lead_source || contact.source) && (
              <span>{contact.lead_source || contact.source}</span>
            )}
            {contact.created_at && (
              <span>{(contact.lead_source || contact.source) ? ' · ' : ''}added {formatRecordDay(contact.created_at, timezone) ?? 'Invalid Date'}</span>
            )}
          </span>
        </p>

        {/* Alert tags — needs-attention + funnel context. */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 empty:hidden">
          {attention.map((a) => (
            <Tag key={a.key} tone={ATTENTION_TONES[a.tone] || 'apricot'} title={a.detail}>{a.label}</Tag>
          ))}
          {funnel && nextClassAt && (
            <Tag tone="mint">Next: {nextClassLabel(nextClassAt, timezone, viewerZone)}</Tag>
          )}
          {funnel && contact.trial_credits_remaining != null && (
            <Tag>{contact.trial_credits_remaining} trial credit{contact.trial_credits_remaining === 1 ? '' : 's'}</Tag>
          )}
          {journey?.inWindow && (
            <Tag tone={PULSE_STATUS_TONE[journey.status] || 'neutral'}>
              First 90: {PULSE_STATUS_LABEL[journey.status] || journey.status}
            </Tag>
          )}
          {cancelChip && <Tag tone={cancelChip.tone} title={cancelChip.title}>{cancelChip.label}</Tag>}
          {/* MIAHATCH.6 — Mia's open payment link; fetches after render, hides on failure. */}
          <MiaPaymentLinkChip contactId={contact.id} />
          {/* HOST-MASTER.6 — mig 464 flag on host-sourced contacts. Chip
              for everyone while the flag is on; toggle for Manager+. Not
              rendered at all when the flag is off (non-managers never see
              it; the toggle only appears alongside an active chip). */}
          {contact.automations_exempt && (
            <AutomationsExemptToggle
              contactId={contact.id}
              initial={contact.automations_exempt}
              canToggle={canToggleExempt}
            />
          )}
        </div>
      </div>

      {/* Key figures. Uses the person aggregate when grouped,
          single-contact figures otherwise (same sources as the old
          Overview metric grid). */}
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-un1t-border p-4 sm:flex sm:flex-wrap sm:gap-x-10 sm:px-6">
        {membershipPlan && <StatTile label="Membership" value={membershipPlan} />}
        <StatTile label="Lifetime value" value={formatMoney(metrics.ltvCents, metrics.currency) || '—'} />
        {arrearsStat}
        <StatTile label="Attended (30d)" value={metrics.attended ?? '—'} />
        <StatTile label="Deals" value={metrics.deals} />
        {journey?.inWindow && (
          <StatTile label="First 90 days" value={`Day ${journey.dayIndex}/${journey.windowDays} · ${journey.attended}/${journey.target}`} />
        )}
        {lastAttended && (
          <StatTile label="Last attended" value={formatLastSeen(lastAttended, lastAttendedZone || timezone)} />
        )}
      </div>
    </Card>
  )
}
