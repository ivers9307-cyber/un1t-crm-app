'use client'
// EVENTSLIST.1 — one event in the staff events list: its day, what it is, how
// full it is and where it stands. Two buttons for what staff open most; the
// rest is behind "More". Rows arrive shaped by src/lib/event-list-facts.js.
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CalendarDays, MoreHorizontal } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { formatRecordDay } from '@/lib/record-time'
import { eventKindLabel, isRaceKind } from '@shared/events'
import { eventDayParts, eventFillPercent, eventPeopleText, eventPlacesText, eventRoomText, nextEventLabel } from '@shared/event-list'
import DuplicateEventButton from './DuplicateEventButton'

const BTN = 'max-md:min-h-[44px]'
const ITEM = 'flex min-h-[44px] w-full items-center whitespace-nowrap px-3 text-left text-sm text-un1t-text hover:bg-un1t-control-hover md:min-h-[36px]'
// The grey of a quiet button disappears on the next event's pale green.
const ON_GREEN = '!bg-un1t-bg hover:!bg-un1t-control-hover'
const NAME = 'break-words font-semibold text-un1t-text hover:underline'

// race_date is a calendar day: no zone moves it.
const day = (e, options) => formatRecordDay(e.race_date, null, options)
const time = (e) => (e.start_time ? e.start_time.slice(0, 5) : '')
const peopleWord = (e) => (isRaceKind(e.kind) ? 'Teams' : 'Attendees')

function EventLine({ event: e, when }) {
  return [when, eventKindLabel(e.kind), e.hosted_by && `run by ${e.hosted_by}`, e.shared && 'shared with every studio']
    .filter(Boolean).join(', ')
}

function FillBar({ event: e, className = 'bg-un1t-border' }) {
  const pct = eventFillPercent(e)
  if (pct === null) return null
  return (
    <span aria-hidden="true" className={`block h-1.5 w-full overflow-hidden rounded-full ${className}`}>
      <span className="block h-full rounded-full bg-un1t-accent" style={{ width: `${pct}%` }} />
    </span>
  )
}

function MoreMenu({ event: e, isPast = false, isNext = false, onCopy }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const button = useRef(null)
  const isRace = isRaceKind(e.kind)

  useEffect(() => {
    if (!open) return undefined
    const onDown = (ev) => { if (!box.current?.contains(ev.target)) setOpen(false) }
    const onKey = (ev) => {
      if (ev.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const close = () => setOpen(false)
  return (
    <div ref={box} className="relative">
      <Button ref={button} type="button" variant="secondary" size="icon" className={`max-md:min-h-[44px] max-md:min-w-[44px] ${isNext ? ON_GREEN : ''}`} aria-label={`More for ${e.name}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <MoreHorizontal size={18} aria-hidden="true" />
      </Button>
      {open && (
        <div className="absolute right-0 top-full z-20 mt-1 min-w-[200px] rounded-xl border border-un1t-border bg-un1t-bg py-1 shadow-lg">
          {isPast && <Link href={`/events/${e.id}/edit`} className={ITEM} onClick={close}>Edit</Link>}
          {isRace && !isNext && <Link href={`/events/${e.id}/control`} className={ITEM} onClick={close}>Race day</Link>}
          {(isRace || !isNext) && <Link href={`/events/${e.id}/checkin`} className={ITEM} onClick={close}>Check in at the door</Link>}
          {e.show_donations && <Link href={`/events/${e.id}/donations`} className={ITEM} onClick={close}>Donations</Link>}
          {e.show_raffle && <Link href={`/events/${e.id}/raffle`} className={ITEM} onClick={close}>Raffle</Link>}
          <a href={e.preview_url} target="_blank" rel="noreferrer" className={ITEM} onClick={close}>Open public page</a>
          <a href={`/api/events/${e.id}/qr-code`} download className={ITEM} onClick={close}>Download QR code</a>
          <Button variant="ghost" size="sm" className="w-full !justify-start whitespace-nowrap !rounded-none !px-3 !font-normal !text-un1t-text max-md:min-h-[44px]" onClick={() => { close(); onCopy() }}>Copy to a new date</Button>
        </div>
      )}
    </div>
  )
}

// HOSTSERIES.1 — copy to a new date as a draft; the form opens under the event.
function CopyForm({ event: e, onClose }) {
  return (
    <div className="mt-3">
      <DuplicateEventButton eventId={e.id} raceDate={e.race_date} apiUrl={`/api/events/${e.id}/duplicate`} editHref="/events/{id}/edit" startOpen onClose={onClose} />
    </div>
  )
}

/** The soonest event, larger and with the door one press away. */
export function NextEventCard({ event: e }) {
  const [copying, setCopying] = useState(false)
  const isRace = isRaceKind(e.kind)
  const when = [eventDayParts(e.race_date)?.long, time(e) && `at ${time(e)}`].filter(Boolean).join(' ')
  return (
    <section aria-label="Next event" className="mb-8 rounded-2xl bg-un1t-selected p-5 md:px-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-7">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-un1t-accent">{nextEventLabel(e.days_away)}</p>
          <h2 className="mt-0.5 text-2xl font-bold leading-tight text-un1t-text">
            <Link href={`/events/${e.id}/teams`} className="break-words hover:underline">{e.name}</Link>
          </h2>
          <p className="mt-1 text-un1t-subtle"><EventLine event={e} when={when} /></p>
        </div>
        <div className="space-y-1.5 lg:w-44">
          <p className="font-semibold text-un1t-text">{eventPlacesText(e)}</p>
          <FillBar event={e} className="bg-un1t-bg" />
          <p className="text-sm text-un1t-subtle">{[eventRoomText(e), eventPeopleText(e)].filter(Boolean).join(', ')}</p>
          {e.sale && e.sale.label !== 'On sale' && <Tag tone={e.sale.tone}>{e.sale.label}</Tag>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button as={Link} className={BTN} size="sm" href={`/events/${e.id}/${isRace ? 'control' : 'checkin'}`}>{isRace ? 'Race day' : 'Check in'}</Button>
          <Button as={Link} variant="secondary" size="sm" className={`${BTN} ${ON_GREEN}`} href={`/events/${e.id}/teams`}>{peopleWord(e)}</Button>
          <Button as={Link} variant="secondary" size="sm" className={`${BTN} ${ON_GREEN}`} href={`/events/${e.id}/edit`}>Edit</Button>
          <MoreMenu event={e} isNext onCopy={() => setCopying(true)} />
        </div>
      </div>
      {copying && <CopyForm event={e} onClose={() => setCopying(false)} />}
    </section>
  )
}

/** An upcoming event, or a page with no date. */
export default function EventListRow({ event: e }) {
  const [copying, setCopying] = useState(false)
  const small = [eventPeopleText(e), e.waiting > 0 && eventRoomText(e)].filter(Boolean).join(', ')
  return (
    <li className="py-3.5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-5">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <div className="w-14 shrink-0 rounded-xl bg-un1t-surface py-1.5 text-center" aria-hidden="true">
            {e.race_date ? (
              <>
                <p className="text-sm leading-tight text-un1t-subtle">{day(e, { month: 'short' })}</p>
                <p className="text-xl font-bold leading-tight text-un1t-text">{day(e, { day: 'numeric' })}</p>
              </>
            ) : <CalendarDays size={22} className="mx-auto my-2 text-un1t-subtle" />}
          </div>
          <div className="min-w-0">
            <Link href={`/events/${e.id}/teams`} className={NAME}>{e.name}</Link>
            <p className="text-sm text-un1t-subtle">
              <EventLine event={e} when={[day(e, { weekday: 'short' }), time(e)].filter(Boolean).join(' ')} />
              {e.race_date && <span className="sr-only">, {day(e)}</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 max-lg:pl-[72px]">
          <div className="w-36 space-y-1.5">
            <p className="text-sm font-medium text-un1t-text">{eventPlacesText(e)}</p>
            <FillBar event={e} />
          </div>
          <div className="min-w-[120px]">
            {e.sale && <Tag tone={e.sale.tone}>{e.sale.label}</Tag>}
            {small && <p className="mt-0.5 text-[13px] text-un1t-subtle">{small}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2 max-lg:pl-[72px]">
          <Button as={Link} variant="secondary" size="sm" className={`${BTN} lg:w-[104px]`} href={`/events/${e.id}/teams`}>{peopleWord(e)}</Button>
          <Button as={Link} variant="secondary" size="sm" className={BTN} href={`/events/${e.id}/edit`}>Edit</Button>
          <MoreMenu event={e} onCopy={() => setCopying(true)} />
        </div>
      </div>
      {copying && <CopyForm event={e} onClose={() => setCopying(false)} />}
    </li>
  )
}

/** An event that ran: one quiet line. */
export function PastEventRow({ event: e }) {
  const [copying, setCopying] = useState(false)
  return (
    <li className="py-1.5">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 gap-x-4 text-sm text-un1t-subtle md:grid md:grid-cols-[92px_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)] md:items-center">
          <p>{day(e, { weekday: 'short', day: 'numeric', month: 'short' })}</p>
          <p className="text-base max-md:order-first">
            <Link href={`/events/${e.id}/teams`} className={NAME}>{e.name}</Link>
            {e.sale && <Tag tone={e.sale.tone} className="ml-2">{e.sale.label}</Tag>}
          </p>
          <p>{eventKindLabel(e.kind)}</p>
          <p className="break-words">{e.hosted_by || 'Studio'}</p>
          <p className="text-un1t-text">{eventPlacesText(e)}{eventPeopleText(e) && <span className="block text-[13px] text-un1t-subtle">{eventPeopleText(e)}</span>}</p>
        </div>
        <Button as={Link} variant="ghost" size="sm" className={BTN} href={`/events/${e.id}/teams`} aria-label={`Open ${e.name}`}>Open</Button>
        <MoreMenu event={e} isPast onCopy={() => setCopying(true)} />
      </div>
      {copying && <CopyForm event={e} onClose={() => setCopying(false)} />}
    </li>
  )
}
