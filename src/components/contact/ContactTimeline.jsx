'use client'

// DRAWER.3 — the contact timeline, extracted verbatim from
// /contacts/[id]/page.js so the pipeline contact drawer can render the
// same history. Two variants, same as the page had:
//   - grouped person (person.accounts.length > 1): the cross-account
//     aggregate timeline, tagged by source account
//   - single contact: the notes+activities merge (mergeTimeline output)
// Filter pills (All / Classes / Messages / Notes / System) are opt-in
// via showFilters and only apply to the single-contact variant — the
// grouped aggregate has a different item shape.

import { useState } from 'react'
import {
  Mail, Calendar, MessageSquare, CheckSquare, Clock, BookOpen, ArrowRight, MessageCircle, UserCheck,
} from 'lucide-react'
import { Tag } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import { timelineFilterGroup } from '@/lib/contact-view'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import LeftByStaff, { PERSON_NOTE, leftByPerson } from './LeftByStaff'
import StudioTag from './StudioTag'

const activityIcons = {
  note: { bg: 'bg-tone-neutral', color: 'text-tone-neutral-ink', label: 'Note' },
  call: { bg: 'bg-tone-neutral', color: 'text-tone-neutral-ink', label: 'Call' },
  email: { bg: 'bg-tone-neutral', color: 'text-tone-neutral-ink', label: 'Email' },
  meeting: { bg: 'bg-tone-plum', color: 'text-tone-plum-ink', label: 'Meeting' },
  task: { bg: 'bg-tone-apricot', color: 'text-tone-apricot-ink', label: 'Task' },
  booking: { bg: 'bg-tone-plum', color: 'text-tone-plum-ink', label: 'Booking' },
  pipeline: { bg: 'bg-tone-mint', color: 'text-tone-mint-ink', label: 'Pipeline' },
  whatsapp_sent: { bg: 'bg-tone-neutral', color: 'text-tone-neutral-ink', label: 'WhatsApp sent' },
  whatsapp_received: { bg: 'bg-tone-neutral', color: 'text-tone-neutral-ink', label: 'WhatsApp received' },
  sms_sent: { bg: 'bg-tone-neutral', color: 'text-tone-neutral-ink', label: 'SMS sent' },
  // CONTACTLOG.1 — a call, WhatsApp or email staff logged by hand.
  contact_log: { bg: 'bg-tone-neutral', color: 'text-tone-neutral-ink', label: 'Contact logged' },
}

// NOTEAUTHOR.1 — a note a person left stands out in orange (the look, and why
// it is built the way it is, live in ./LeftByStaff). A row is told by
// `leftByPerson`, which mergeTimeline and aggregatePerson stamp from the one
// rule (src/lib/note-author.js): nothing in this file decides who wrote a
// note, and no other row carries the orange. The body takes
// the main text colour and the date steps up one shade, so both stay easy to
// read on the tint; `last:rounded-b-xl` keeps the tint and the edge inside the
// card's rounded corners when the highlighted row is the last one.
const PERSON_ROW = `p-4 flex gap-3 ${PERSON_NOTE.surface} last:rounded-b-xl`

// TIMELINEZONE.1 — a row's time is written on the clock of the studio the row
// was filed at, the same by the server and by the browser (formatRecordTime,
// the TZ.16 rule: the zone's abbreviation follows only for a viewer in another
// zone, and only after the browser has taken the page over). These two lines
// used to be `toLocaleString` with no zone, so the server wrote UTC and the
// browser the viewer's own time: an hour apart for a summer date, which React
// reported as a hydration error (418) before drawing the page again.
const ROW_TIME = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'classes', label: 'Classes' },
  { id: 'messages', label: 'Messages' },
  { id: 'notes', label: 'Notes' },
  { id: 'system', label: 'System' },
]

export function TimelineFilterPills({ filter, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          onClick={() => onChange(f.id)}
          aria-pressed={filter === f.id}
          className={chipClasses(filter === f.id)}
        >
          {f.label}
        </button>
      ))}
    </div>
  )
}

export default function ContactTimeline({
  timeline = [],
  person = null,
  showFilters = false,
  emptyText = 'No activity yet',
  // CARDLENS.2 — studioNameMap() output; omitted (the drawer), no tags.
  studioNames = null,
  // TIMELINEZONE.1 — `zones` is location id → zone for the studios the rows
  // were filed at; `timezone` is the contact's home studio zone, the clock of
  // a row with no studio. Both come from the server (the page's props, the
  // drawer's bundle). With neither it is the platform's zone, never the machine's.
  timezone = null,
  zones = null,
}) {
  const [filter, setFilter] = useState('all')
  const viewerZone = useViewerZone()
  const rowTime = (instant, locationId) =>
    formatRecordTime(instant, (locationId && zones?.[locationId]) || timezone, ROW_TIME, 'en-IE', viewerZone)
  const grouped = Boolean(person && person.accounts.length > 1)

  if (grouped) {
    return (
      <div className="divide-y divide-un1t-border">
        {person.timeline.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-un1t-subtle">{emptyText}</p>
        )}
        {person.timeline.map((item, i) => {
          const acct = person.accounts.find((a) => a.contactId === item.sourceContactId)
          const byPerson = leftByPerson(item)
          return (
            <div key={`${item.sourceContactId}-${i}`} className={byPerson ? PERSON_ROW : 'p-4 flex gap-3'}>
              <div className={`mt-1 shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${byPerson ? PERSON_NOTE.bubble : 'bg-tone-neutral'}`}>
                <Clock size={14} className={byPerson ? PERSON_NOTE.icon : 'text-tone-neutral-ink'} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={`shrink-0 first-letter:uppercase text-sm font-semibold ${byPerson ? PERSON_NOTE.label : 'text-un1t-subtle'}`}>
                      {item.type || 'Event'}
                      {byPerson && <LeftByStaff />}
                    </span>
                    {/* GLOFOX-NOTES — provenance chip on the grouped
                        timeline too (matches the single-account view). */}
                    {item.source === 'glofox' && (
                      <Tag>Glofox</Tag>
                    )}
                    {/* Tag the source account when the group has more
                        than one, so a merged timeline stays legible. */}
                    {acct?.name && (
                      <Tag className="max-w-full"><span className="truncate">{acct.name}</span></Tag>
                    )}
                  </div>
                  <span className={`text-xs shrink-0 ${byPerson ? PERSON_NOTE.date : 'text-un1t-subtle'} whitespace-nowrap`}>
                    {item.createdAt ? rowTime(item.createdAt, item.locationId) : ''}
                  </span>
                </div>
                {(item.body || item.title) && (
                  <p className={`text-sm mt-1 whitespace-pre-wrap break-words ${byPerson ? PERSON_NOTE.body : 'text-un1t-subtle'}`}>{item.body || item.title}</p>
                )}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  const items = filter === 'all'
    ? timeline
    : timeline.filter((i) => timelineFilterGroup(i) === filter)

  return (
    <div>
      {showFilters && (
        <div className="px-4 pb-3 pt-3">
          <TimelineFilterPills filter={filter} onChange={setFilter} />
        </div>
      )}
      <div className="divide-y divide-un1t-border">
        {items.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-un1t-subtle">{emptyText}</p>
        )}
        {items.map((item, i) => {
          const iconConfig = activityIcons[item.activityType] || activityIcons.task
          const IconComponent = item.activityType === 'note' ? MessageSquare
            : item.activityType === 'booking' ? BookOpen
            : item.activityType === 'pipeline' ? ArrowRight
            : item.activityType === 'email' ? Mail
            : item.activityType === 'meeting' ? Calendar
            : item.activityType === 'whatsapp_sent' || item.activityType === 'whatsapp_received' ? MessageCircle
            : item.activityType === 'contact_log' ? UserCheck
            : CheckSquare
          const byPerson = leftByPerson(item)

          return (
            <div key={item.id || i} className={byPerson ? PERSON_ROW : 'p-4 flex gap-3'}>
              <div className={`mt-1 shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${byPerson ? PERSON_NOTE.bubble : iconConfig.bg}`}>
                <IconComponent size={14} className={byPerson ? PERSON_NOTE.icon : iconConfig.color} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={`shrink-0 first-letter:uppercase text-sm font-semibold ${byPerson ? PERSON_NOTE.label : 'text-un1t-subtle'}`}>
                      {iconConfig.label}
                      {byPerson && <LeftByStaff />}
                    </span>
                    {item.type === 'activity' && item.activityType !== 'note' && (
                      <span className="min-w-0 break-words text-sm font-medium text-un1t-text">{item.subject}</span>
                    )}
                    {/* GLOFOX-NOTES.7 — provenance chip. Glofox-synced
                        activities already appear in this unified timeline;
                        this just makes the source obvious so staff don't
                        mistake a front-desk Glofox note for a CRM one. */}
                    {item.type === 'activity' && item.source === 'glofox' && (
                      <Tag>Glofox</Tag>
                    )}
                    <StudioTag locationId={item.location_id} names={studioNames} />
                  </div>
                  <span className={`text-xs shrink-0 ${byPerson ? PERSON_NOTE.date : 'text-un1t-subtle'}`}>
                    {rowTime(item.date, item.location_id)}
                  </span>
                </div>
                <p className={`text-sm mt-1 whitespace-pre-wrap break-words ${byPerson ? PERSON_NOTE.body : 'text-un1t-subtle'}`}>
                  {item.content || item.note || item.description || ''}
                </p>
                {item.type === 'activity' && item.done && item.activityType !== 'pipeline' && item.activityType !== 'booking' && (
                  <Tag tone="mint" className="mt-1.5">Completed</Tag>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
