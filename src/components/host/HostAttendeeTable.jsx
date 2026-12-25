'use client'
// HostAttendeeTable — EVENT-MOVE.2. The host event page's roster, one row per
// ENTRY (a team or a single person), with a Move action for paid entries.
// Styled from the host theme kit like HostPromoCodes; the move dialog itself
// keeps its light panel (the shared Modal primitive), in a nested light scope. An entry awaiting payment
// shows "Pay first": a host cannot collect or waive money, and the host route
// refuses it anyway.
//
// `entries` and `movedOut` are built server-side by the page (it holds the
// tenancy gate) as JSON-safe plain objects; this component only renders and
// opens the dialog. After a move the roster refreshes with router.refresh(),
// NOT window.location.reload(): the dialog raises its "could not be emailed"
// notice just before onMoved, a full reload would wipe it, and the moved entry
// leaves this event's rows so no chip would carry it either. refresh()
// re-renders the server page (table + moves-out footer) and keeps this
// component's state, so the notice stays up. No money is shown here: the price-gap chip is not on the
// host table in PR 2 (the dialog already showed the gap before the move).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import MoveEntryDialog, { NOT_EMAILED_MESSAGE } from '@/components/MoveEntryDialog'
import HostRefundDialog from '@/components/host/HostRefundDialog'
import HostAddAttendeeDialog from '@/components/host/HostAddAttendeeDialog'
import AnswerList from '@/components/AnswerList'
import { matchesAttendeeQuery, hostEntryFields } from '@/lib/attendee-search'
import { HOST_BTN_PRIMARY, HOST_HINT, HOST_INPUT, HOST_NOTICE, HOST_NOTICE_TONE, HOST_TD, HOST_TH, HOST_TR } from '@/components/host/host-ui'

const STATUS_LABEL = { confirmed: 'Confirmed', pending_payment: 'Awaiting payment', cancelled: 'Cancelled', no_show: 'No-show' }
const th = HOST_TH
const td = HOST_TD

// Date-only and pinned to noon, so the server render and the browser agree
// whatever their time zones (no hydration mismatch).
function fmtDate(d) {
  if (!d) return ''
  try { return new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-IE', { day: 'numeric', month: 'short' }) } catch { return d }
}

// HOSTTOOLS.1 — `addAttendee` ({ eventId, waves, sizes }) switches on the "Add
// attendee" button; the page leaves it out under admin view-as (the route
// refuses it). The search box filters the rows this component already holds
// (the page reads the whole event), by name, email or team name.
export default function HostAttendeeTable({ entries, movedOut, addAttendee = null }) {
  const [moving, setMoving] = useState(null) // the entry being moved
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState(null)
  // REFUNDCANCEL.2 — the entry being refunded. An entry carries `refundables`
  // (its payments with something left to refund) only when it has any.
  const [refunding, setRefunding] = useState(null)
  const router = useRouter()
  const all = Array.isArray(entries) ? entries : []
  const rows = all.filter((e) => matchesAttendeeQuery(hostEntryFields(e), query))
  const out = Array.isArray(movedOut) ? movedOut : []
  const searching = query.trim() !== ''

  return (
    <section className="mt-8">
      {notice && (
        <div role="status" className={`mb-3 ${HOST_NOTICE} ${HOST_NOTICE_TONE.warn} flex items-start gap-2`}>
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-host-warn hover:opacity-80" aria-label="Dismiss notice">×</button>
        </div>
      )}
      {(all.length > 0 || addAttendee) && (
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          {all.length > 0 && (
            <div className="min-w-0 flex-1">
              <label htmlFor="host-attendee-search" className="sr-only">Find an attendee</label>
              <input
                id="host-attendee-search"
                type="search"
                inputMode="search"
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find by name, email or team"
                className={HOST_INPUT}
              />
            </div>
          )}
          {addAttendee && (
            <button type="button" onClick={() => { setNotice(null); setAdding(true) }} className={`${HOST_BTN_PRIMARY} shrink-0`}>Add attendee</button>
          )}
        </div>
      )}
      {searching && (
        <p role="status" className={`mb-2 ${HOST_HINT}`}>
          {rows.length === 0 ? 'Nobody on this event matches.' : `${rows.length} of ${all.length} ${all.length === 1 ? 'entry' : 'entries'}`}
        </p>
      )}
      {all.length === 0 ? (
        <p className={HOST_HINT}>No attendees yet.</p>
      ) : rows.length === 0 ? null : (
        <div className="overflow-x-auto rounded-xl border border-host-border bg-host-panel">
          <table className="w-full text-sm whitespace-nowrap">
            <thead>
              <tr>
                <th className={th}>Entry</th>
                <th className={th}>People</th>
                <th className={th}>Time</th>
                <th className={th}>Status</th>
                <th className={th}>Phone</th>
                <th className={th}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className={HOST_TR}>
                  <td className={td}>
                    <span className="text-host-text">{e.label}</span>
                    {e.last_move && e.last_move.time_change && (
                      <span className="ml-2 text-[11px] text-host-info" title={`Time changed on ${fmtDate(e.last_move.created_at)} by ${e.last_move.actor_name || 'staff'}${e.last_move.forced ? ' (time was full)' : ''}`}>
                        time changed {fmtDate(e.last_move.created_at)}
                      </span>
                    )}
                    {/* QUESTIONS.1 — the entry's answers. */}
                    <AnswerList answers={e.answers} className="text-host-label mt-0.5" />
                    {e.last_move && !e.last_move.time_change && (
                      <span className="ml-2 text-[11px] text-host-info" title={`Moved in from ${e.last_move.from_event?.name || 'another event'} on ${fmtDate(e.last_move.created_at)} by ${e.last_move.actor_name || 'staff'}${e.last_move.forced ? ' (time was full)' : ''}`}>
                        moved in from {e.last_move.from_event?.name || 'another event'} {fmtDate(e.last_move.created_at)}
                      </span>
                    )}
                    {e.last_move && e.last_move.notified_at === null && (
                      <span className="ml-2 text-[11px] text-host-warn" title="The customer was not emailed about this move. Tell them yourself.">Not emailed</span>
                    )}
                  </td>
                  <td className={`${td} text-host-label whitespace-normal`}>
                    {(e.people || []).filter((p) => p.name || p.email).length === 0 ? '—' : (e.people || []).filter((p) => p.name || p.email).map((p, i) => (
                      <div key={i}>
                        {p.name || '—'}
                        {p.email && <span className="text-host-hint text-xs"> · {p.email}</span>}
                        <AnswerList answers={p.answers} className="text-host-label" />
                      </div>
                    ))}
                  </td>
                  <td className={`${td} text-host-label`}>{e.wave || '—'}</td>
                  <td className={`${td} text-host-label`}>{STATUS_LABEL[e.status] || e.status}</td>
                  <td className={`${td} text-host-hint`}>{e.phone || ''}</td>
                  <td className={`${td} text-right`}>
                    {e.status === 'confirmed' && (
                      <button type="button" onClick={() => { setNotice(null); setMoving(e) }} className="rounded-md border border-host-edge bg-host-panel text-host-text text-xs px-2.5 py-1 hover:bg-host-hover">Move</button>
                    )}
                    {e.status === 'pending_payment' && <span className="text-xs text-host-hint">Pay first</span>}
                    {Array.isArray(e.refundables) && e.refundables.length > 0 && (
                      <button type="button" onClick={() => { setNotice(null); setRefunding(e) }} className="ml-2 rounded-md border border-host-edge bg-host-panel text-host-text text-xs px-2.5 py-1 hover:bg-host-hover">Refund</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {out.length > 0 && (
        <details className="mt-3 text-sm text-host-hint">
          <summary className="cursor-pointer select-none">{out.length} {out.length === 1 ? 'move' : 'moves'} to other events</summary>
          <ul className="mt-2 space-y-1 pl-4">
            {out.map((m) => (
              <li key={m.id}>{m.label} → {m.to_event?.name || 'another event'}{m.to_event?.race_date ? ` (${fmtDate(m.to_event.race_date)})` : ''} · {fmtDate(m.created_at)} · {m.actor_name || 'staff'}</li>
            ))}
          </ul>
        </details>
      )}

      {moving && (
        // `moving` is captured by these closures, so the notice can name the
        // entry even though onMoved clears it right after: the moved row
        // leaves this event's list on refresh.
        // The dialog is the CRM's own light component: a nested light scope
        // gives it the light focus ring, native controls and scrollbar inside
        // a dark portal. It is fixed-position, so the wrapper adds no layout.
        <div data-host-theme="light">
          <MoveEntryDialog
            open
            registration={moving.registration}
            targetsUrl={`/api/host/registrations/${moving.id}/move-targets`}
            moveUrl={`/api/host/registrations/${moving.id}/move`}
            onClose={() => setMoving(null)}
            onNotice={(msg) => setNotice(`${moving.label}: ${msg || NOT_EMAILED_MESSAGE}`)}
            onMoved={() => { setMoving(null); router.refresh() }}
          />
        </div>
      )}
      {adding && addAttendee && (
        <HostAddAttendeeDialog
          eventId={addAttendee.eventId}
          waves={addAttendee.waves}
          sizes={addAttendee.sizes}
          onClose={() => setAdding(false)}
          onAdded={() => { setAdding(false); setQuery(''); router.refresh() }}
        />
      )}
      {refunding && (
        <HostRefundDialog
          entry={refunding}
          refundables={refunding.refundables}
          onClose={() => setRefunding(null)}
          onRefunded={() => { setRefunding(null); router.refresh() }}
        />
      )}
    </section>
  )
}
