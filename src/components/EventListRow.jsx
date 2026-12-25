// One event in the staff events list: its day, what it is and how full it is,
// with what staff open most as buttons and the rest as quiet links. The same
// row on every width; the buttons sit under the words on a phone.
import Link from 'next/link'
import { ExternalLink } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { formatRecordDay } from '@/lib/record-time'
import { formatSignupSummary, sumWaveCapacity } from '@/lib/event-signups'
import { eventKindLabel, isRaceKind } from '@shared/events'
import { previewEventUrl } from '@/lib/event-attribution'
import DuplicateEventButton from './DuplicateEventButton'

const BTN = 'max-md:min-h-[44px]'
const LINK = 'inline-flex min-h-[44px] items-center gap-1 text-sm text-un1t-subtle underline decoration-un1t-muted/60 underline-offset-4 hover:text-un1t-text md:min-h-[34px]'

export default function EventListRow({ event: r, publicUrl, isPast = false, showDonations = false }) {
  const isRace = isRaceKind(r.kind)
  const signups = formatSignupSummary(r.registrations, { isRace, capacity: sumWaveCapacity(r.waves) ?? r.capacity, mode: r.capacity_mode })
  const sizes = (r.allowed_team_sizes || []).join(', ')
  // race_date is a calendar day: no zone moves it.
  const part = (options) => formatRecordDay(r.race_date, null, options)
  return (
    <li className="flex gap-3.5 py-4">
      <div className={`w-11 shrink-0 text-center ${isPast ? 'text-un1t-subtle' : 'text-un1t-text'}`} aria-hidden="true">
        {r.race_date && (
          <>
            <p className="text-sm text-un1t-subtle">{part({ month: 'short' })}</p>
            <p className="text-xl font-bold leading-tight">{part({ day: 'numeric' })}</p>
          </>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="break-words font-semibold text-un1t-text">{r.name}</span>
              <Tag tone={r.active ? 'mint' : 'neutral'}>{r.active ? 'Active' : 'Inactive'}</Tag>
              <Tag tone="plum">{eventKindLabel(r.kind || 'race')}</Tag>
              {r.shared && <Tag>Shared</Tag>}
              {r.host?.name && <Tag>Hosted · {r.host.name}</Tag>}
            </p>
            <p className="mt-0.5 text-sm text-un1t-subtle">
              {[
                part({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) || 'No date',
                r.start_time && r.start_time.slice(0, 5),
                signups,
                sizes && `Sizes ${sizes}`,
              ].filter(Boolean).join(' · ')}
            </p>
            <p className="break-all font-mono text-xs text-un1t-subtle">/{r.slug}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {/* Race-day control panel is race-only: there is no equivalent for
                a workshop or seminar (no live timing). */}
            {isRace && <Button as={Link} variant="secondary" size="sm" className={BTN} href={`/events/${r.id}/control`}>Race day</Button>}
            <Button as={Link} variant="secondary" size="sm" className={BTN} href={`/events/${r.id}/teams`} title={isRace ? 'View + manage registered teams' : 'View + manage registered attendees'}>
              {isRace ? 'Teams' : 'Attendees'}
            </Button>
            <Button as={Link} variant="secondary" size="sm" className={BTN} href={`/events/${r.id}/checkin`} title="Check in attendees at the door">Check in</Button>
            <Button as={Link} variant="secondary" size="sm" className={BTN} href={`/events/${r.id}/edit`}>Edit</Button>
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 md:mt-1.5">
          {showDonations && <Link href={`/events/${r.id}/donations`} className={LINK} title="Card donations raised on the event page">Donations</Link>}
          {r.charity_enabled && <Link href={`/events/${r.id}/raffle`} className={LINK} title="Sell raffle tickets and run the draw">Raffle</Link>}
          <a href={previewEventUrl(publicUrl)} target="_blank" rel="noreferrer" className={LINK}>
            Public page <ExternalLink size={14} aria-hidden="true" />
          </a>
          <a href={`/api/events/${r.id}/qr-code`} download className={LINK} title="Download a printable QR code that links to the public signup page">QR code</a>
          {/* HOSTSERIES.1 — copy to a new date as a draft. */}
          <DuplicateEventButton eventId={r.id} raceDate={r.race_date} apiUrl={`/api/events/${r.id}/duplicate`} editHref="/events/{id}/edit" />
        </div>
      </div>
    </li>
  )
}
