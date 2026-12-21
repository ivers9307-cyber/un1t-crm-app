'use client'
// HOSTTOOLS.1 — the host's "Add attendee" dialog, opened from the attendee
// list: a comp ticket, someone who paid cash, a sponsor's guest. No payment is
// taken. The server decides everything (POST /api/host/events/[id]/attendees →
// src/lib/host-manual-entry.js); this form only words it.
//
// A full event is never passed silently: the server refuses, the form says the
// event will be over its limit, and only the host's own "Add anyway" sends the
// request again with confirm_over_capacity.
// Host portal tokens only, so it follows the host's light or dark theme.
import { useId, useState } from 'react'
import { HOST_BTN, HOST_BTN_PRIMARY, HOST_HINT, HOST_INPUT, HOST_LABEL, HOST_NOTICE, HOST_NOTICE_TONE } from '@/components/host/host-ui'

const REASONS = ['Comp', 'Paid cash', 'Sponsor']
const NO_ANSWER = 'No answer came back, so they may or may not have been added. Press Add attendee again: the same person is never added twice in a row.'

/**
 * @param {{ eventId: string,
 *   waves: Array<{ id: string, label: string }>,   the event's times (none, one or several)
 *   sizes: number[],                                the party sizes the event allows
 *   onClose: () => void, onAdded: () => void }} props
 *   onAdded is called when the host closes the dialog AFTER someone was added.
 */
export default function HostAddAttendeeDialog({ eventId, waves, sizes, onClose, onAdded }) {
  const uid = useId()
  const times = Array.isArray(waves) ? waves : []
  const partySizes = Array.isArray(sizes) && sizes.length > 0 ? sizes : [1]
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [size, setSize] = useState(partySizes[0])
  const [guests, setGuests] = useState([])
  const [waveId, setWaveId] = useState(times.length === 1 ? times[0].id : '')
  const [reason, setReason] = useState(REASONS[0])
  const [sendEmail, setSendEmail] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [overLimit, setOverLimit] = useState(null) // the server's "full" message, awaiting the host's yes
  const [done, setDone] = useState(null) // { text, warn }

  const edited = () => { setError(null); setOverLimit(null) }

  async function submit(confirmOverCapacity = false) {
    if (busy) return
    if (!name.trim()) return setError('Give their name.')
    if (!email.trim()) return setError('Give their email address.')
    if (times.length > 1 && !waveId) return setError('Choose a time.')
    if (!reason.trim()) return setError('Say why they are being added, for your own records.')
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/host/events/${eventId}/attendees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
          party_size: size,
          ...(size > 1 ? { guests: Array.from({ length: size - 1 }, (_, i) => ({ name: (guests[i] || '').trim() })) } : {}),
          ...(waveId ? { wave_id: waveId } : {}),
          reason: reason.trim(),
          send_email: sendEmail,
          ...(confirmOverCapacity ? { confirm_over_capacity: true } : {}),
        }),
      })
      // An answer that cannot be read is NOT a refusal: they may have been added.
      const j = await res.json().catch(() => null)
      if (!j) return setError(NO_ANSWER)
      if (!res.ok || j.success === false) {
        if (j.code === 'over_capacity') return setOverLimit(j.error || 'This event is full.')
        setOverLimit(null)
        setError(j.issues?.[0]?.message || j.error || 'They could not be added. Try again.')
        return
      }
      const d = j.data || {}
      const who = d.name || name.trim()
      if (d.duplicate) return setDone({ text: `${who} was already added a moment ago. Nobody was added twice.`, warn: false })
      const over = d.over_capacity ? ' The event is now over its limit.' : ''
      if (!sendEmail) return setDone({ text: `${who} was added. No ticket email was sent.${over}`, warn: false })
      if (d.emailed) return setDone({ text: `${who} was added and their ticket was emailed to ${d.email || email.trim()}.${over}`, warn: false })
      setDone({ text: `${who} was added, but their ticket email could not be sent. Tell them yourself.${over}`, warn: true })
    } catch {
      setError(NO_ANSWER)
    } finally {
      setBusy(false)
    }
  }

  const title = 'Add attendee'
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-xl border border-host-border bg-host-panel p-5 text-left whitespace-normal sm:rounded-xl">
        <h2 className="text-[17px] font-semibold text-host-text">{title}</h2>

        {done ? (
          <>
            <p role="status" className={`mt-4 ${HOST_NOTICE} ${done.warn ? HOST_NOTICE_TONE.warn : HOST_NOTICE_TONE.ok}`}>{done.text}</p>
            <div className="mt-5 flex justify-end">
              <button type="button" onClick={onAdded} className={HOST_BTN_PRIMARY}>Done</button>
            </div>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); submit(false) }} noValidate>
            <p className={`mt-1 ${HOST_HINT}`}>Adds them to the list without taking a payment.</p>

            <div className="mt-4">
              <label htmlFor={`${uid}-name`} className={HOST_LABEL}>Name</label>
              <input id={`${uid}-name`} type="text" autoComplete="off" maxLength={200} value={name} onChange={(e) => { setName(e.target.value); edited() }} className={`mt-1 ${HOST_INPUT}`} />
            </div>
            <div className="mt-4">
              <label htmlFor={`${uid}-email`} className={HOST_LABEL}>Email</label>
              <input id={`${uid}-email`} type="email" inputMode="email" autoComplete="off" maxLength={320} value={email} onChange={(e) => { setEmail(e.target.value); edited() }} className={`mt-1 ${HOST_INPUT}`} />
            </div>
            <div className="mt-4">
              <label htmlFor={`${uid}-phone`} className={HOST_LABEL}>Phone (optional)</label>
              <input id={`${uid}-phone`} type="tel" inputMode="tel" autoComplete="off" maxLength={40} value={phone} onChange={(e) => { setPhone(e.target.value); edited() }} className={`mt-1 ${HOST_INPUT}`} />
            </div>

            {partySizes.length > 1 && (
              <div className="mt-4">
                <label htmlFor={`${uid}-size`} className={HOST_LABEL}>How many people</label>
                <select id={`${uid}-size`} value={size} onChange={(e) => { setSize(Number(e.target.value)); edited() }} className={`mt-1 ${HOST_INPUT}`}>
                  {partySizes.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
            )}
            {Array.from({ length: Math.max(0, size - 1) }, (_, i) => (
              <div className="mt-4" key={i}>
                <label htmlFor={`${uid}-guest-${i}`} className={HOST_LABEL}>Person {i + 2} name (optional)</label>
                <input id={`${uid}-guest-${i}`} type="text" autoComplete="off" maxLength={200} value={guests[i] || ''}
                  onChange={(e) => { const next = [...guests]; next[i] = e.target.value; setGuests(next); edited() }} className={`mt-1 ${HOST_INPUT}`} />
              </div>
            ))}

            {times.length > 1 && (
              <div className="mt-4">
                <label htmlFor={`${uid}-time`} className={HOST_LABEL}>Time</label>
                <select id={`${uid}-time`} value={waveId} onChange={(e) => { setWaveId(e.target.value); edited() }} className={`mt-1 ${HOST_INPUT}`}>
                  <option value="">Choose a time</option>
                  {times.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
                </select>
              </div>
            )}

            <div className="mt-4">
              <label htmlFor={`${uid}-reason`} className={HOST_LABEL}>Reason</label>
              <input id={`${uid}-reason`} type="text" list={`${uid}-reasons`} maxLength={120} value={reason} onChange={(e) => { setReason(e.target.value); edited() }} className={`mt-1 ${HOST_INPUT}`} />
              <datalist id={`${uid}-reasons`}>{REASONS.map((r) => <option key={r} value={r} />)}</datalist>
              <p className={`mt-1 ${HOST_HINT}`}>For your own records. They do not see it.</p>
            </div>

            <label className="mt-4 flex items-center gap-2 text-sm text-host-text">
              <input type="checkbox" checked={sendEmail} onChange={(e) => { setSendEmail(e.target.checked); edited() }} />
              Email them their ticket
            </label>

            {error && <p role="alert" className={`mt-4 ${HOST_NOTICE} ${HOST_NOTICE_TONE.bad}`}>{error}</p>}
            {overLimit && (
              <div role="alert" className={`mt-4 ${HOST_NOTICE} ${HOST_NOTICE_TONE.warn}`}>
                <p>{overLimit}</p>
                <p className="mt-1">If you add them anyway, the event will be over its limit.</p>
              </div>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={onClose} disabled={busy} className={HOST_BTN}>Cancel</button>
              {overLimit
                ? <button type="button" onClick={() => submit(true)} disabled={busy} className={HOST_BTN_PRIMARY}>{busy ? 'Adding…' : 'Add anyway'}</button>
                : <button type="submit" disabled={busy} className={HOST_BTN_PRIMARY}>{busy ? 'Adding…' : 'Add attendee'}</button>}
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
