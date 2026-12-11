// ORGCONTACTS.2 — the studios this person has a relationship with
// (contact_studios, mig 764; spec 2026-10-20 §2.1): the primary studio
// first, each with its kind (member > client > lead), status, source and
// first / last seen, and (ORGCONTACTS.7, mig 770) the un1t.online membership
// facts the row carries: plan, member since, membership ended. Rendered next
// to the Glofox card so an operator sees why a Stillorgan contact appears on
// Hatch's list.

import { RELATIONSHIP_SOURCE_LABELS } from '@/lib/contact-studios-display'
import { formatDate } from './format'
import { zoneForStudio } from '@/lib/record-time'
import ChangePrimaryStudio from './ChangePrimaryStudio'

const KIND_LABEL = { member: 'Member', client: 'Client', lead: 'Lead' }

// ORGCONTACTS.8 — " · <label> <date>", or nothing when the date is missing or
// unreadable (formatDate answers null), so a stamp that failed to record never
// renders as "member since null" or a dangling "since".
// CONTACTDATES.1 — the day on the row's own studio clock (`zone`).
function datePhrase(label, iso, zone) {
  const d = formatDate(iso, zone)
  return d ? ` · ${label} ${d}` : ''
}

// canRehome (ORGCONTACTS.4, decision 4): the page's gate for "Change primary
// studio" (the primary studio's admins, an organisation admin, a master);
// the control also needs another studio to move to.
// CONTACTDATES.1 — `zones` is location id → zone, `timezone` the contact's home
// studio zone for a studio whose zone was not handed over.
export default function ContactStudiosCard({ studios, primaryLocationId, canRehome = false, contactId = null, zones = null, timezone = null }) {
  if (!Array.isArray(studios) || studios.length === 0) return null
  const ordered = [...studios].sort((a, b) => Number(b.location_id === primaryLocationId) - Number(a.location_id === primaryLocationId))
  return (
    <div className="bg-un1t-surface border border-un1t-border rounded-lg p-4 space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle mb-1">Studios</h3>
      <ul className="space-y-2">
        {ordered.map((s) => {
          const active = s.status === 'active'
          const primary = s.location_id === primaryLocationId
          const zone = zoneForStudio(zones, s.location_id, timezone)
          return (
            <li key={s.location_id} className="text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-un1t-text">
                  {s.location?.name || 'Studio'}
                  {primary ? <span className="ml-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-blue-500/10 text-blue-700">Primary</span> : null}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-slate-500/10 text-slate-700">{KIND_LABEL[s.kind] || s.kind}</span>
                  <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${active ? 'bg-emerald-500/10 text-emerald-700' : 'bg-gray-500/10 text-gray-700'}`}>
                    {active ? 'Active' : 'Ended'}
                  </span>
                </span>
              </div>
              <div className="text-[11px] text-un1t-subtle">
                {RELATIONSHIP_SOURCE_LABELS[s.source] || s.source}
                {datePhrase('since', s.first_seen_at, zone)}
                {datePhrase('last seen', s.last_seen_at, zone)}
              </div>
              {s.membership_status
                ? <div className="text-[11px] text-un1t-subtle">
                    {s.membership_plan || 'Membership'}
                    {s.membership_status === 'active'
                      ? (datePhrase('member since', s.membership_since, zone) || ' · active')
                      : (datePhrase('membership ended', s.membership_ended_at, zone) || ' · ended')}
                  </div>
                : null}
            </li>
          )
        })}
      </ul>
      {canRehome && contactId && studios.length > 1
        ? <ChangePrimaryStudio contactId={contactId} currentLocationId={primaryLocationId} studios={studios} />
        : null}
    </div>
  )
}
