'use client'

// UIX-P2 — the unified inbox's contact command centre (right pane).
// Manage the person behind the thread without leaving the page:
//   Profile  — stage, tags, Glofox status, marketing consent toggles
//              (the existing ContactMarketingPreferencesCard — same
//              consent_log semantics as the STOP/START keywords),
//              quick actions (enrol in sequence, open full record).
//   Activity — compact timeline: activities + consent audit lines.
//   Book     — placeholder until UIX-P3 (Glofox probe results pending).

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { ListTodo, ExternalLink, Send, ShieldCheck, RefreshCw } from 'lucide-react'
import { Button, EmptyState, Loading, Tag, buttonClasses, tabClasses } from '@/components/ui'
import { ICON_BUTTON } from '@/components/inbox/styles'
import ContactMarketingPreferencesCard from '@/components/ContactMarketingPreferencesCard'
import SequencePicker from '@/components/SequencePicker'
import BookPanel from '@/components/BookPanel'
import LeftByStaff, { PERSON_NOTE, leftByPerson } from '@/components/contact/LeftByStaff'
import { arrearsTile } from '@/components/command-centre-arrears'

function prettyStage(slug) {
  if (!slug) return null
  return slug.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase())
}

function timeAgo(dateStr) {
  if (!dateStr) return ''
  const mins = Math.floor((Date.now() - new Date(dateStr)) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d ago`
  return new Date(dateStr).toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })
}

const TABS = [
  ['profile', 'Profile'],
  ['activity', 'Activity'],
  ['book', 'Book'],
]

// `channel` + `conversationId` identify the thread this pane sits
// beside, so a booking confirmation can be dropped straight into the
// conversation (best-effort — a closed WA window just skips it).
export default function CommandCentre({ contactId, locationId, canEditConsent, channel, conversationId, tab: tabProp, onTabChange }) {
  // Optionally controlled: UnifiedInbox drives the tab so inline
  // approval next-steps can open Book. Uncontrolled elsewhere.
  const [tabState, setTabState] = useState('profile')
  const tab = tabProp ?? tabState
  const setTab = onTabChange ?? setTabState
  const [contact, setContact] = useState(null)
  const [activities, setActivities] = useState([])
  const [consentLog, setConsentLog] = useState([])
  const [eventTypes, setEventTypes] = useState([])
  const [signals, setSignals] = useState(null)
  const [un1tBilling, setUn1tBilling] = useState(null)
  const [latestNote, setLatestNote] = useState(null)
  const [loading, setLoading] = useState(true)
  const [logFailed, setLogFailed] = useState(false)
  const [showSequencePicker, setShowSequencePicker] = useState(false)

  const load = useCallback(async () => {
    if (!contactId) return
    setLoading(true)
    const [bundle, log] = await Promise.all([
      fetch(`/api/contacts/${contactId}/command-centre`).then(r => r.json()).then(d => d, () => null),
      fetch(`/api/contacts/${contactId}/consent-log`).then(r => r.json()).then(d => d, () => null),
    ])
    if (bundle?.success) {
      setContact(bundle.contact)
      setActivities(bundle.activities || [])
      setEventTypes(bundle.event_types || [])
      setSignals(bundle.signals || null)
      setUn1tBilling(bundle.un1t_billing || null)
      setLatestNote(bundle.latestNote || null)
    }
    if (log?.success) setConsentLog(log.rows || [])
    setLogFailed(!log?.success)
    setLoading(false)
  }, [contactId])

  useEffect(() => {
    setContact(null)
    setActivities([])
    setConsentLog([])
    setEventTypes([])
    setSignals(null)
    setUn1tBilling(null)
    setLatestNote(null)
    setShowSequencePicker(false)
    load()
  }, [load])

  if (!contactId) return null

  const stage = prettyStage(contact?.pipeline_stage_slug)
  const tags = Array.isArray(contact?.tags) ? contact.tags : []
  const optedOut = contact?.wa_status === 'opted_out'
  const noteByPerson = leftByPerson(latestNote)
  const arrears = arrearsTile(signals, un1tBilling)
  // 'overdue' churnClass and tier 'high' are the sharpest signal (rose);
  // 'medium' is apricot; anything else (low tier, or a healthy/active
  // contact with a null churnLabel) reads as low risk, uncoloured.
  const churnColor = signals?.churnTier === 'high' || signals?.churnClass === 'overdue'
    ? 'text-un1t-danger'
    : signals?.churnTier === 'medium'
      ? 'text-tone-apricot-ink'
      : 'text-un1t-text'

  // Activity tab: merge the activities timeline with consent audit
  // lines into one stream, newest first.
  const timeline = [
    ...activities.map(a => ({
      key: `a-${a.id}`,
      at: a.created_at,
      icon: <ListTodo size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />,
      label: a.title || a.subject || a.description || a.type || 'Activity',
      meta: a.kind || a.type || null,
    })),
    ...consentLog.map(c => ({
      key: `c-${c.id}`,
      at: c.created_at,
      icon: <ShieldCheck size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />,
      label: `${c.channel || 'consent'} ${c.action || ''}`.trim(),
      meta: c.source || null,
    })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 30)

  const fact = (label, value, tone = 'text-un1t-text') => (
    <div className="flex items-baseline justify-between gap-3 py-2 text-sm">
      <dt className="shrink-0 text-un1t-subtle">{label}</dt>
      <dd className={`min-w-0 text-right font-semibold ${tone}`}>{value}</dd>
    </div>
  )
  const loadFailed = (
    <EmptyState
      title="These details could not be loaded."
      description="Check your connection, then try again."
      action={<Button type="button" size="sm" variant="secondary" onClick={load}>Try again</Button>}
    />
  )

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 px-4 pt-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 break-words pt-1 text-lg font-bold leading-tight">
            {contact?.name || contact?.first_name || 'Contact'}
          </h3>
          <Button type="button" variant="ghost" size="icon" icon={RefreshCw} aria-label="Refresh contact" title="Refresh contact" onClick={load} className={ICON_BUTTON} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
          {stage && <Tag tone="plum">{stage}</Tag>}
          {contact?.glofox_membership_status && <Tag>Glofox: {contact.glofox_membership_status}</Tag>}
          {optedOut && <Tag tone="rose">WhatsApp marketing off</Tag>}
          {tags.slice(0, 4).map(t => <Tag key={t}>{t}</Tag>)}
        </div>

        {/* INBOX-REDESIGN.4.2 — churn, arrears and visits at a glance.
            Guarded for a bundle that predates them (undefined signals). */}
        {signals && (
          <dl className="mt-3 divide-y divide-un1t-border border-t border-un1t-border">
            {fact('Churn risk', signals.churnLabel || 'Low', churnColor)}
            {fact('Arrears', arrears.text, arrears.flagged ? 'text-tone-apricot-ink' : undefined)}
            {fact('Visits, last 30 days', signals.visits30 ?? 0)}
            {signals.lastAttendedAt && fact('Last seen', timeAgo(signals.lastAttendedAt))}
          </dl>
        )}
      </div>

      <div role="group" aria-label="Details" className="flex shrink-0 gap-1 border-b border-un1t-border px-3 py-2">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={`${tabClasses({ active: tab === key })} max-xl:min-h-[44px]`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {loading && !contact && tab !== 'book' && <Loading />}
        {!loading && !contact && tab === 'profile' && loadFailed}

        {tab === 'profile' && contact && (
          <>
            <div className="relative space-y-2">
              <Link href={`/contacts/${contactId}`} className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'w-full max-xl:min-h-[44px]' })}>
                <ExternalLink size={16} aria-hidden="true" />
                Open full record
              </Link>
              <Button type="button" variant="secondary" size="sm" icon={Send} aria-expanded={showSequencePicker} onClick={() => setShowSequencePicker(v => !v)} className="w-full max-xl:min-h-[44px]">
                Enrol in sequence
              </Button>
              {showSequencePicker && (
                <div className="absolute left-0 right-0 top-full z-10 mt-1">
                  <SequencePicker
                    contactIds={[contactId]}
                    locationId={locationId}
                    variant="popover"
                    onClose={() => setShowSequencePicker(false)}
                    onSuccess={() => { setShowSequencePicker(false); load() }}
                  />
                </div>
              )}
            </div>

            {/* Marketing consent — the existing card, same consent_log
                semantics as the STOP/START keyword system. */}
            <ContactMarketingPreferencesCard
              contactId={contactId}
              canEdit={canEditConsent}
              glofoxMembershipStatus={contact?.glofox_membership_status}
            />

            {/* Latest note (INBOX-REDESIGN.4.2). NOTEAUTHOR.1 — when a person
                left it, the block takes the Timeline's orange highlight: the
                bundle says so (latestNote.leftByPerson, stamped by the route
                from the one rule); any other note stays plain. */}
            {latestNote && (
              <div className={`rounded-xl p-3 ${noteByPerson ? PERSON_NOTE.surface : 'bg-un1t-surface'}`}>
                <p className={`mb-1 text-sm font-bold ${noteByPerson ? PERSON_NOTE.label : 'text-un1t-text'}`}>
                  Notes
                  {noteByPerson && <LeftByStaff />}
                </p>
                <p className="line-clamp-3 text-sm text-un1t-text">{latestNote.content}</p>
                <p className={`mt-1 text-xs ${noteByPerson ? PERSON_NOTE.date : 'text-un1t-subtle'}`}>{timeAgo(latestNote.created_at)}</p>
              </div>
            )}
          </>
        )}

        {tab === 'activity' && !(loading && !contact) && (
          !contact && timeline.length === 0 ? loadFailed : (
            <>
              {logFailed && <p className="text-sm text-un1t-subtle">Consent changes could not be loaded. Refresh to try again.</p>}
              {timeline.length === 0 && !logFailed && (
                <EmptyState title="No activity yet." description="Notes, calls and consent changes show here." />
              )}
              {timeline.length > 0 && (
                <ul className="divide-y divide-un1t-border">
                  {timeline.map(item => (
                    <li key={item.key} className="flex items-start gap-2.5 py-2.5 first:pt-0">
                      <span className="mt-0.5">{item.icon}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-un1t-text">{item.label}</p>
                        <p className="text-xs text-un1t-subtle">
                          {timeAgo(item.at)}{item.meta ? `, ${item.meta}` : ''}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )
        )}

        {tab === 'book' && (
          <BookPanel
            contactId={contactId}
            locationId={locationId}
            glofoxMemberId={contact?.glofox_member_id || null}
            eventTypes={eventTypes}
            channel={channel}
            conversationId={conversationId}
            onBooked={load}
          />
        )}
      </div>
    </div>
  )
}
