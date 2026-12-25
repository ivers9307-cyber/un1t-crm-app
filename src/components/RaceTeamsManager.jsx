'use client'

// RaceTeamsManager — operator team-management UI for a race.
//
// Polls /api/events/[id]/teams once on load, then refreshes after
// every successful mutation. Each team card has inline edit
// affordances rather than a per-team modal — operators can scan +
// adjust without context-switching.

import { useEffect, useState } from 'react'
import { Plus, Download, Users } from 'lucide-react'
import { Button, EmptyState, Loading, buttonClasses } from '@/components/ui'
import NoteStrip from './NoteStrip'
import { INPUT } from './field-classes'
import EventWaitlistPanel from './EventWaitlistPanel'
import { matchesAttendeeQuery, staffRegistrationFields } from '@/lib/attendee-search'
import AddTeamForm from './race-teams/AddTeamForm'
import LookingForTeamGroup from './race-teams/LookingForTeam'
import TeamCard from './race-teams/TeamCard'
import { actorOf, shortRaceDate } from './race-teams/entry-format'

// GATES-2 — `canCancelEntries` (the page's MANAGER_ROLES-at-the-event's-studio
// decision, the cancel route's rule) gates Cancel entry. Defaults closed.
// EVENT-MOVE.1 — `canMoveEntries` gates Move to event the same way (the move
// route's rule: races + MANAGER_ROLES at the studio). Defaults closed.
// `currency` is the event's payment_currency, for the outstanding-gap chip.
// EVENT-WAITLIST.1 — `canManageWaitlist` (races + MANAGER_ROLES at the event's
// studio, the waitlist routes' rule) shows the waitlist section. Defaults closed.
// FINDTEAM.6 — `canPlaceSolos` (MANAGER_ROLES at the event's studio, the rule of
// POST /api/registrations/[id]/place and POST /api/events/[id]/pair-solos) gates
// the Place in team / Pair up controls. The "Looking for a team" list itself shows
// to anyone who can open the page. Defaults closed.
// `canAddEntries` (races + MANAGER_ROLES at the event's studio, the rule of
// POST /api/events/[id]/teams) gates Add team; without it a plain line says
// who can. Defaults closed.
// W1.L3b — `customerOrigin` is the event's tenant-host origin (the page resolves
// it with resolveCustomerBaseUrl); the copied payment link is minted on it.
export default function RaceTeamsManager({ race, canCancelEntries = false, canMoveEntries = false, canManageWaitlist = false, canPlaceSolos = false, canAddEntries = false, currency = 'EUR', customerOrigin = '' }) {
  const [registrations, setRegistrations] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [showAddForm, setShowAddForm] = useState(false)
  const [actionError, setActionError] = useState(null)
  // EVENT-MOVE.1 — a warning that is not a failure (a move that landed but
  // could not be emailed). Amber, dismissable, separate from actionError.
  const [actionNotice, setActionNotice] = useState(null)
  const [movedOut, setMovedOut] = useState([])
  // HOSTTOOLS.1 — find an entry by name, email or team name. The list below is
  // the whole event (the route reads every entry), so this only filters it.
  const [query, setQuery] = useState('')

  const waves = (race?.waves || []).slice().sort((a, b) =>
    (a.display_order ?? 0) - (b.display_order ?? 0) || (a.start_time || '').localeCompare(b.start_time || '')
  )

  async function load() {
    try {
      const r = await fetch(`/api/events/${race.id}/teams`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setLoadError(j.error || `Fetch failed (${r.status})`)
        return
      }
      setRegistrations(j.data || [])
      setMovedOut(Array.isArray(j.moved_out) ? j.moved_out : [])
      setLoadError(null)
    } catch (e) {
      setLoadError(e.message || 'Network error')
    }
  }

  useEffect(() => { load() }, [race.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (loadError && !registrations) {
    return (
      <NoteStrip>
        <p className="font-semibold">Could not load the teams</p>
        <p>{loadError}</p>
        <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={load}>Try again</Button>
      </NoteStrip>
    )
  }
  if (!registrations) {
    return (
      <Loading label="Loading teams…" />
    )
  }

  const shown = registrations.filter((r) => matchesAttendeeQuery(staffRegistrationFields(r), query))

  return (
    <div className="space-y-4">
      {actionError && (
        <NoteStrip onDismiss={() => setActionError(null)} dismissLabel="Dismiss error">{actionError}</NoteStrip>
      )}
      {actionNotice && (
        <NoteStrip tone="apricot" onDismiss={() => setActionNotice(null)} dismissLabel="Dismiss notice">{actionNotice}</NoteStrip>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="text-sm text-un1t-subtle">
          {registrations.length} team{registrations.length === 1 ? '' : 's'} registered
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {registrations.length > 0 && (
            <a
              href={`/api/events/${race.id}/teams/export`}
              download
              className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'max-md:h-11' })}
              title="Export every attendee (name, email, role, booking phone) as CSV"
            >
              <Download size={16} aria-hidden="true" /> Export CSV
            </a>
          )}
          {canAddEntries && !showAddForm && (
            <Button size="sm" icon={Plus} className="max-md:h-11" onClick={() => setShowAddForm(true)}>Add team</Button>
          )}
          {!canAddEntries && (
            <span className="text-sm text-un1t-subtle">Only a manager can add a team.</span>
          )}
        </div>
      </div>

      {canAddEntries && showAddForm && (
        <AddTeamForm
          race={race}
          waves={waves}
          onCancel={() => setShowAddForm(false)}
          onAdded={() => { setShowAddForm(false); load() }}
          onError={setActionError}
        />
      )}

      {registrations.length === 0 && !showAddForm && (
        <EmptyState
          icon={<Users size={28} aria-hidden="true" />}
          title="No teams yet"
          description="Teams show here as soon as they book."
        />
      )}

      {/* FINDTEAM.6 — solo entrants waiting for staff to place them. */}
      <LookingForTeamGroup
        raceId={race.id}
        registrations={registrations}
        waves={waves}
        canPlace={canPlaceSolos}
        onChanged={load}
        onError={setActionError}
      />

      {registrations.length > 0 && (
        <div>
          <label htmlFor="team-search" className="sr-only">Find an entry</label>
          <input
            id="team-search"
            type="search"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find by name, email or team"
            className={`${INPUT} w-full sm:max-w-sm`}
          />
          {query.trim() !== '' && (
            <p role="status" className="mt-1.5 text-sm text-un1t-subtle">
              {shown.length === 0 ? 'No entry on this event matches.' : `${shown.length} of ${registrations.length} ${registrations.length === 1 ? 'entry' : 'entries'}`}
            </p>
          )}
        </div>
      )}

      <div className={shown.length > 0 ? 'divide-y divide-un1t-border border-y border-un1t-border' : ''}>
        {shown.map((reg) => (
          <TeamCard
            key={reg.id}
            registration={reg}
            placedIntoName={reg.placed_into_registration_id
              ? (registrations.find((r) => r.id === reg.placed_into_registration_id)?.teams?.name || null)
              : null}
            waves={waves}
            onChanged={load}
            onError={setActionError}
            onNotice={setActionNotice}
            canCancel={canCancelEntries}
            canMove={canMoveEntries}
            currency={currency}
            customerOrigin={customerOrigin}
          />
        ))}
      </div>

      {movedOut.length > 0 && (
        <details className="text-sm text-un1t-subtle">
          <summary className="cursor-pointer select-none py-3 md:py-1">
            {/* Counts moves, not entries: an entry moved out, back and out again is two. */}
            {movedOut.length} {movedOut.length === 1 ? 'move' : 'moves'} to other events
          </summary>
          <ul className="mt-2 space-y-1 break-words">
            {movedOut.map((m) => (
              <li key={m.id}>
                {m.label} → {m.to_event?.name || 'another event'}{m.to_event?.race_date ? ` (${shortRaceDate(m.to_event.race_date)})` : ''} · {new Date(m.created_at).toLocaleDateString('en-IE')} · {actorOf(m)}
              </li>
            ))}
          </ul>
        </details>
      )}

      {canManageWaitlist && (
        <EventWaitlistPanel
          listUrl={`/api/events/${race.id}/waitlist`}
          offerUrl={`/api/events/${race.id}/waitlist/offer`}
          removeUrlFor={(rowId) => `/api/events/${race.id}/waitlist/${rowId}`}
        />
      )}
    </div>
  )
}
