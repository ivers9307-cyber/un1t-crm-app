'use client'
// EVENTSLIST.1 — the staff events list: the next event on top, the rest by
// month, with a search and filters. The page (server) loads and shapes the
// events (src/lib/event-list-facts.js); how they are grouped and filtered is
// shared/event-list.js, which the phone uses too.
import { useState } from 'react'
import Link from 'next/link'
import { Flag, Plus, Search } from 'lucide-react'
import { ALL, OWN, filterEvents, groupEventsByMonth, splitNextEvent } from '@shared/event-list'
import { Button, EmptyState, Tabs } from '@/components/ui'
import { INPUT } from './field-classes'
import EventListRow, { NextEventCard, PastEventRow } from './EventListRow'

export default function EventsBrowser({ events, tab, tabs, kinds, hosts, loadFailed = false }) {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState(ALL)
  const [host, setHost] = useState(ALL)

  const isPast = tab === 'past'
  const filtering = query.trim() !== '' || kind !== ALL || host !== ALL
  const found = filterEvents(events, { query, kind, host })
  // While someone is looking for an event, the answer is one plain list.
  const { next, rest } = isPast || filtering ? { next: null, rest: found } : splitNextEvent(found)
  const groups = groupEventsByMonth(rest)

  function clear() {
    setQuery('')
    setKind(ALL)
    setHost(ALL)
  }

  return (
    <>
      <div className="mb-6 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        <Tabs tabs={tabs} activeId={tab} label="Which events to show" />
        <div className="relative min-w-0 md:min-w-[200px] md:flex-1">
          <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-un1t-subtle" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search events"
            placeholder="Search events"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={`${INPUT} w-full !pl-10`}
          />
        </div>
        {(kinds.length > 1 || hosts.length > 0) && (
          <div className="flex flex-wrap gap-3">
            {kinds.length > 1 && (
              <label className="flex flex-1 items-center gap-2 text-sm text-un1t-subtle">
                Type
                <select value={kind} onChange={(e) => setKind(e.target.value)} className={`${INPUT} flex-1`}>
                  <option value={ALL}>All</option>
                  {kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                </select>
              </label>
            )}
            {hosts.length > 0 && (
              <label className="flex flex-1 items-center gap-2 whitespace-nowrap text-sm text-un1t-subtle">
                Run by
                <select value={host} onChange={(e) => setHost(e.target.value)} className={`${INPUT} flex-1 md:max-w-[200px]`}>
                  <option value={ALL}>Everyone</option>
                  <option value={OWN}>Studio</option>
                  {hosts.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            )}
          </div>
        )}
      </div>

      {found.length === 0 && filtering && events.length > 0 && (
        <EmptyState
          icon={<Search size={28} aria-hidden="true" />}
          title="No events match"
          description="Try a different search, type or host."
          action={<Button type="button" variant="secondary" onClick={clear}>Clear filters</Button>}
        />
      )}
      {events.length === 0 && !loadFailed && (
        <EmptyState
          icon={<Flag size={28} aria-hidden="true" />}
          title={isPast ? 'No past events yet' : 'No upcoming events'}
          description={isPast ? 'An event moves here the day after it runs.' : 'Create one to get started.'}
          action={isPast ? undefined : <Button as={Link} variant="secondary" icon={Plus} href="/events/new">Create an event</Button>}
        />
      )}

      {next && <NextEventCard event={next} />}
      <div className="space-y-8">
        {groups.map((g) => (
          <section key={g.key} aria-labelledby={`events-${g.key}`}>
            <h2 id={`events-${g.key}`} className="mb-2 text-lg font-bold text-un1t-text">{g.label}</h2>
            <ul className="divide-y divide-un1t-border border-t border-un1t-border">
              {g.events.map((e) => (isPast ? <PastEventRow key={e.id} event={e} /> : <EventListRow key={e.id} event={e} />))}
            </ul>
          </section>
        ))}
      </div>
    </>
  )
}
