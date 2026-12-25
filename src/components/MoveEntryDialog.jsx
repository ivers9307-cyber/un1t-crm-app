'use client'
// MoveEntryDialog — EVENT-MOVE.1. Move one entry (team or single) to another
// event. Shared by the staff teams page now and the host portal next (PR 2);
// only the two endpoints differ, so they are props with staff defaults.
//
// Never moves money: a price gap is shown, the move records it, staff collect
// or waive it afterwards. A full wave is a warning with two choices; any other
// refusal (a `conflict` 409 included), an answer that is not JSON and a request
// that never answered all stay IN the dialog, as the form's error: the page's
// banner is for the page. A move that lands but could not be emailed is
// reported through onNotice (a warning, not a failure) before onMoved, so
// staff tell the customer.
//
// Spots left per time are shown: this is a staff surface (and the host's own
// portal in PR 2), never a customer one.

import { useEffect, useMemo, useState } from 'react'
import { Loader2, AlertTriangle, Coins, MapPin } from 'lucide-react'
import { Modal, Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { entryLabel } from '@/lib/registration-entry' // browser-safe half; never '@/lib/registration-move' in a client component

export const NOT_EMAILED_MESSAGE = 'Moved. The customer could not be emailed; tell them yourself.'

function money(cents, currency = 'EUR') {
  const major = (Math.abs(cents) / 100).toFixed(2)
  return currency === 'EUR' ? `€${major}` : currency === 'GBP' ? `£${major}` : `${major} ${currency}`
}
function fmtDate(d) {
  if (!d) return ''
  try { return new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' }) } catch { return d }
}
function waveLabel(w) {
  return `${w.label ? `${w.label} · ` : ''}${(w.start_time || '').slice(0, 5)}`
}
// SAMETIME.1 — the entry's own event reads as a change of time.
function targetLabel(t) {
  return `${fmtDate(t.race_date)} · ${t.name}${t.same_event ? ' · this event (change time)' : ''}`
}

// The host portal draws this dialog too and keeps the look it has. The staff
// Teams page passes `staff` for the CRM's own.
const HOST_LOOK = {
  field: 'w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text',
  hint: 'text-[11px] text-un1t-muted',
  full: 'text-sm text-amber-700 inline-flex items-center gap-2',
  problem: 'text-sm text-red-700',
  place: 'text-sm text-un1t-text bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 inline-flex items-start gap-2',
  gap: 'text-sm text-amber-700 bg-amber-500/10 border border-amber-500/30 rounded-md px-3 py-2 flex items-start gap-2',
  tick: 'flex items-center gap-2 text-sm text-un1t-text',
}
const STAFF_LOOK = {
  field: `${INPUT} w-full`,
  hint: 'text-sm text-un1t-subtle',
  full: 'flex items-center gap-2 rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink',
  problem: 'rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink',
  place: 'flex items-start gap-2 rounded-lg bg-tone-neutral px-3 py-2 text-sm text-tone-neutral-ink',
  gap: 'flex items-start gap-2 rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink',
  tick: 'flex min-h-[44px] items-center gap-2 text-sm text-un1t-text md:min-h-0',
}

export default function MoveEntryDialog({
  open, registration, onClose, onMoved, onNotice, staff = false,
  targetsUrl = `/api/event-registrations/${registration?.id}/move-targets`,
  moveUrl = `/api/event-registrations/${registration?.id}/move`,
}) {
  const look = staff ? STAFF_LOOK : HOST_LOOK
  const [data, setData] = useState(null)        // { entry, source, targets }
  const [loadError, setLoadError] = useState(null)
  const [targetEventId, setTargetEventId] = useState('')
  const [targetWaveId, setTargetWaveId] = useState('')
  const [notify, setNotify] = useState(true)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [fullWarning, setFullWarning] = useState(null) // { spots_left, message }
  const [formError, setFormError] = useState(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setData(null); setLoadError(null); setTargetEventId(''); setTargetWaveId(''); setFullWarning(null); setFormError(null)
    ;(async () => {
      try {
        const r = await fetch(targetsUrl, { cache: 'no-store' })
        const j = await r.json().catch(() => null)
        if (cancelled) return
        if (!r.ok || !j || j.success === false || !j.data) { setLoadError(j?.message || j?.error || `Could not load events (${r.status}).`); return }
        setData(j.data)
      } catch (e) {
        if (!cancelled) setLoadError(e.message || 'Network error')
      }
    })()
    return () => { cancelled = true }
  }, [open, targetsUrl])

  const label = data?.entry?.label || entryLabel(registration || {})
  // The server names whoever the email goes to (entryLeadEmail's order).
  const leadFirstName = data?.entry?.lead_first_name || 'the customer'
  const target = useMemo(() => (data?.targets || []).find((t) => t.id === targetEventId) || null, [data, targetEventId])
  const studios = useMemo(() => Array.from(new Set((data?.targets || []).map((t) => t.location_name))), [data])
  const gap = target?.price_gap_cents || 0
  const headcount = data?.entry?.headcount || 1
  // Name the team only when the entry is one (its label is the team's name).
  const teamName = registration?.teams?.name && label === registration.teams.name && headcount > 1 ? registration.teams.name : null
  const perPerson = headcount > 0 ? Math.round(gap / headcount) : gap

  async function submit(force) {
    if (busy) return
    if (!targetEventId) { setFormError('Pick a target event.'); return }
    if (target && target.waves.length > 0 && !targetWaveId) { setFormError('Pick a time on the target event.'); return }
    setBusy(true); setFormError(null)
    try {
      const r = await fetch(moveUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_event_id: targetEventId, target_wave_id: targetWaveId || null, notify, note: note.trim() || null, force }),
      })
      const j = await r.json().catch(() => null)
      if (!j) {
        // An HTML error page or a cut-off body: the move may or may not have landed.
        setFullWarning(null)
        setFormError(`The server did not answer clearly (status ${r.status}). Reload the page to check whether the entry moved before trying again.`)
        return
      }
      if (r.status === 409 && j.error === 'wave_full') { setFullWarning({ spots_left: j.spots_left, message: j.message }); return }
      if (!r.ok || j.success === false) { setFullWarning(null); setFormError(j.message || j.error || 'The move could not be completed.'); return }
      // The move stands either way; say so when the email the operator asked for did not go.
      if (notify && j.data?.notified === false) onNotice?.(NOT_EMAILED_MESSAGE)
      onMoved?.(j.data)
    } catch (e) {
      setFullWarning(null)
      setFormError(`The move could not be confirmed (${e?.message || 'network error'}). Reload the page to check whether the entry moved before trying again.`)
    } finally {
      setBusy(false)
    }
  }

  const waveField = target && target.waves.length > 0

  const footer = fullWarning ? (
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <div role="alert" className={look.full}>
        <AlertTriangle size={14} /> This time is full{Number.isFinite(fullWarning.spots_left) ? ` (${fullWarning.spots_left} left)` : ''}. Move anyway?
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={() => setFullWarning(null)} disabled={busy}>Don&apos;t move</Button>
        <Button type="button" variant="primary" onClick={() => submit(true)} loading={busy}>
          Move anyway
        </Button>
      </div>
    </div>
  ) : (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button type="button" variant="primary" onClick={() => submit(false)} loading={busy} disabled={!data || (data.targets || []).length === 0}>
        Move entry
      </Button>
    </div>
  )

  return (
    <Modal open={open} onClose={onClose} dismissable={!busy} title={`Move ${label} to another event or time`} footer={footer} size="md">
      <p className="text-sm text-un1t-subtle mb-4">
        The entry, its people and its payment travel together. Nothing is charged or refunded by this move.
      </p>
      {loadError && <div role="alert" className={`${look.problem} mb-3`}>{loadError}</div>}
      {!data && !loadError && (
        <div className="text-sm text-un1t-subtle inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading events…</div>
      )}
      {data && data.targets.length === 0 && (
        <div className="text-sm text-un1t-subtle">No other upcoming events are paid to the same host.</div>
      )}
      {data && data.targets.length > 0 && (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(false) }}>
          <div>
            <label htmlFor="move-target-event" className="block text-sm text-un1t-subtle mb-1">Target event</label>
            <select
              id="move-target-event"
              value={targetEventId}
              onChange={(e) => { setTargetEventId(e.target.value); setTargetWaveId(''); setFullWarning(null) }}
              className={look.field}
            >
              <option value="">Choose an event…</option>
              {studios.length > 1
                ? studios.map((s) => (
                  <optgroup key={s} label={s}>
                    {data.targets.filter((t) => t.location_name === s).map((t) => (
                      <option key={t.id} value={t.id}>{targetLabel(t)}</option>
                    ))}
                  </optgroup>
                ))
                : data.targets.map((t) => (<option key={t.id} value={t.id}>{targetLabel(t)}</option>))}
            </select>
            <p className={`${look.hint} mt-1`}>
              {data.targets.some((t) => t.same_event)
                ? "This event's other times, and upcoming events paid to the same host."
                : 'Only upcoming events paid to the same host are listed.'}
            </p>
          </div>

          {waveField && (
            <div>
              <label htmlFor="move-target-wave" className="block text-sm text-un1t-subtle mb-1">Time</label>
              <select
                id="move-target-wave"
                value={targetWaveId}
                onChange={(e) => { setTargetWaveId(e.target.value); setFullWarning(null) }}
                className={look.field}
              >
                <option value="">Choose a time…</option>
                {target.waves.map((w) => (
                  // SAMETIME.1 — the entry's own time is shown, not offered.
                  <option key={w.id} value={w.id} disabled={!!w.current}>
                    {waveLabel(w)}{w.current ? ' · current' : w.spots_left === null ? '' : w.spots_left === 0 ? ' · full' : ` · ${w.spots_left} left`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {target?.crosses_studio && (
            <div className={look.place}>
              <MapPin size={14} className="mt-0.5 shrink-0" />
              <span>This moves the entry to {target.location_name}.{teamName ? ` ${teamName} is copied there.` : ''}</span>
            </div>
          )}

          {target && (target.has_tiers || data?.source?.has_tiers) && (
            <p className={look.hint}>Tier pricing is not reflected in this difference: it compares the events&apos; standard prices.</p>
          )}
          {target && gap !== 0 && (
            <div className={look.gap}>
              <Coins size={14} className="mt-0.5 shrink-0" />
              <span>
                Target price is {money(perPerson, target.currency)} {gap > 0 ? 'more' : 'less'} per person ({money(gap, target.currency)} for this entry).
                {gap > 0 ? ' Collect it with a payment link afterwards, or leave it.' : ' Nothing is refunded by this move.'}
              </span>
            </div>
          )}

          <label className={look.tick}>
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Email {leadFirstName} the new tickets and QR codes
          </label>

          <div>
            <label htmlFor="move-note" className="block text-sm text-un1t-subtle mb-1">Note (internal, optional)</label>
            <input
              id="move-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              placeholder="Customer asked to switch dates"
              className={look.field}
            />
          </div>

          {formError && <div role="alert" className={look.problem}>{formError}</div>}
        </form>
      )}
    </Modal>
  )
}
