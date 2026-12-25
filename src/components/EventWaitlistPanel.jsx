'use client'

// EventWaitlistPanel — EVENT-WAITLIST.1. The waitlist of one event, for staff
// (the teams page, light theme, with Remove) and hosts (their event page, dark
// host-portal theme, read-only). Both can "Offer now (everyone)": run the
// offer round for this event at once, forced past the 24 h rule, instead of
// waiting for the 10-minute cron.
//
// Staff and host data: the count and the list are never shown to the public.
// Staff see WaitlistRows; hosts see the table drawn here.
//
// Props:
//   listUrl       GET → { rows, waiting }
//   offerUrl      POST → the round's counts; POST { row_id } → offer one
//                 person (WAITLISTONE.1, the "Offer space" button on each
//                 row still on the list)
//   removeUrlFor  (rowId) => DELETE url, or null for read-only (hosts)
//   dark          host-portal styling

import { useEffect, useState } from 'react'
import { HOST_SECTION } from '@/components/host/host-ui'
import { useAsk } from './use-ask'
import WaitlistRows from './race-teams/WaitlistRows'

const STATUS_LABEL = { waiting: 'Waiting', offered: 'Offered', claimed: 'Booked', expired: 'Expired', removed: 'Removed' }

function fmtWhen(iso) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  } catch {
    return iso
  }
}

/** One sentence for staff about what an offer round did. Exported for the tests. */
export function offerResultMessage(counts) {
  if (!counts) return ''
  if (counts.no_room > 0) return 'Every time is still full, so nobody was offered.'
  const n = Number(counts.offered) || 0
  const base = n === 0 ? 'Nobody was offered.' : `Offered to ${n} ${n === 1 ? 'person' : 'people'}.`
  const skipped = Number(counts.skipped) || 0
  const failed = Number(counts.failed) || 0
  const extra = []
  if (skipped > 0) extra.push(`${skipped} skipped (offered in the last 24 hours, or opted out)`)
  if (failed > 0) extra.push(`${failed} could not be sent (logged; tried again in 24 hours)`)
  return extra.length ? `${base} ${extra.join('; ')}.` : base
}

/** OPENSOON.1 — who is waiting to hear that booking has opened. Exported for the tests. */
export function openNoticesLine(n) {
  return `${n} ${n === 1 ? 'person has' : 'people have'} asked to be emailed when booking opens. They are told once, automatically.`
}

/** One sentence about what a single offer did. Exported for the tests. */
export function offerOneMessage(name, data) {
  if (data?.result === 'offered') return `Space offered to ${name}.`
  if (data?.result === 'failed') return `The offer to ${name} could not be sent (logged).`
  return `Nothing was sent to ${name}: they have opted out of these messages.`
}

export default function EventWaitlistPanel({ listUrl, offerUrl, removeUrlFor = null, dark = false }) {
  const [rows, setRows] = useState(null)
  const [waiting, setWaiting] = useState(0)
  // OPENSOON.1 — people who asked for one email when booking opens (null = not known).
  const [openNotices, setOpenNotices] = useState(null)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(null) // 'offer' | rowId
  const [ask, askDialog] = useAsk()
  // The host pages keep the browser's own question, as they had it.
  const agree = (q) => (dark ? confirm(q.body ? `${q.title} ${q.body}` : q.title) : ask(q))

  async function load() {
    try {
      const r = await fetch(listUrl, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.message || j.error || `Could not load the waitlist (${r.status})`)
        return
      }
      setRows(j.data?.rows || [])
      setWaiting(Number(j.data?.waiting) || 0)
      setOpenNotices(Number.isInteger(j.data?.open_notices) ? j.data.open_notices : null)
      setError(null)
    } catch (e) {
      setError(e.message || 'Network error')
    }
  }

  useEffect(() => { load() }, [listUrl]) // eslint-disable-line react-hooks/exhaustive-deps

  async function offerNow() {
    if (!(await agree({
      title: 'Offer the spot to everyone on the waitlist now?',
      body: 'This emails everyone on the list again, even people offered in the last 24 hours. The first to book gets it.',
      confirmLabel: 'Offer to everyone',
    }))) return
    setBusy('offer')
    setNotice(null)
    try {
      const r = await fetch(offerUrl, { method: 'POST' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.message || j.error || `Offer failed (${r.status})`)
      } else {
        setNotice(offerResultMessage(j.data))
        await load()
      }
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setBusy(null)
    }
  }

  async function offerOne(row) {
    if (!(await agree({
      title: `Offer a space to ${row.name}?`,
      body: 'Only they are emailed (and WhatsApped if they gave a number). Nothing holds the place, so it still goes to whoever books first.',
      confirmLabel: 'Offer the space',
    }))) return
    setBusy(row.id)
    setNotice(null)
    setError(null)
    try {
      const r = await fetch(offerUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ row_id: row.id }) })
      const j = await r.json()
      if (!r.ok || j.success === false) setError(j.message || j.error || `Offer failed (${r.status})`)
      else {
        setNotice(offerOneMessage(row.name, j.data))
        await load()
      }
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setBusy(null)
    }
  }

  async function remove(row) {
    if (!removeUrlFor) return
    if (!(await agree({ title: `Take ${row.name} off the waitlist?`, confirmLabel: 'Take them off', cancelLabel: 'Keep them', danger: true }))) return
    setBusy(row.id)
    try {
      const r = await fetch(removeUrlFor(row.id), { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok || j.success === false) setError(j.message || j.error || `Remove failed (${r.status})`)
      else await load()
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setBusy(null)
    }
  }

  const statusText = (row) => `${STATUS_LABEL[row.status] || row.status}${row.status === 'removed' && row.removed_by_name ? ` by ${row.removed_by_name}` : ''}`

  if (!dark) {
    return (
      <>
        <WaitlistRows
          rows={rows}
          waiting={waiting}
          openNoticesText={openNotices > 0 ? openNoticesLine(openNotices) : null}
          error={error}
          notice={notice}
          busy={busy}
          statusText={statusText}
          fmtWhen={fmtWhen}
          onOfferAll={offerNow}
          onOffer={offerOne}
          onRemove={removeUrlFor ? remove : null}
        />
        {askDialog}
      </>
    )
  }

  const c = {
    section: 'mt-8',
    heading: HOST_SECTION,
    sub: 'text-host-hint text-sm',
    table: 'overflow-x-auto rounded-xl border border-host-border bg-host-panel',
    thead: 'text-left text-[12.5px] text-host-hint bg-host-well border-b border-host-border',
    row: 'border-b border-host-border last:border-0',
    cell: 'px-3 py-2 text-host-label',
    strong: 'text-host-text',
    button: 'rounded-md border border-host-edge bg-host-panel text-host-text text-xs px-2.5 py-1 hover:bg-host-hover disabled:opacity-50',
    error: 'text-sm text-host-bad',
    notice: 'text-sm text-host-label',
  }

  const list = Array.isArray(rows) ? rows : []

  return (
    <section className={c.section} aria-label="Waitlist">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <h2 className={c.heading}>Waitlist{rows ? ` (${waiting} waiting)` : ''}</h2>
        {waiting > 0 && (
          <button type="button" onClick={offerNow} disabled={busy === 'offer'} className={c.button}>
            {busy === 'offer' ? 'Offering…' : 'Offer now (everyone)'}
          </button>
        )}
      </div>
      {openNotices > 0 && (
        <p className={`${c.sub} mb-2`}>{openNoticesLine(openNotices)}</p>
      )}
      {error && <p role="alert" className={`${c.error} mb-2`}>{error}</p>}
      {notice && <p role="status" className={`${c.notice} mb-2`}>{notice}</p>}
      {rows === null && !error && <p className={c.sub}>Loading the waitlist…</p>}
      {rows !== null && list.length === 0 && <p className={c.sub}>Nobody is waiting. When the event sells out, people can join from its page.</p>}
      {list.length > 0 && (
        <div className={c.table}>
          <table className="w-full text-sm whitespace-nowrap">
            <thead>
              <tr className={c.thead}>
                <th className="px-3 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Email</th>
                <th className="px-3 py-2 font-medium">Phone</th>
                <th className="px-3 py-2 font-medium">Size</th>
                <th className="px-3 py-2 font-medium">Joined</th>
                <th className="px-3 py-2 font-medium">Last offered</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {list.map((row) => {
                const onList = row.status === 'waiting' || row.status === 'offered'
                return (
                  <tr key={row.id} className={c.row}>
                    <td className={c.cell}><span className={c.strong}>{row.name}</span></td>
                    <td className={c.cell}>{row.email}</td>
                    <td className={c.cell}>{row.phone || ''}</td>
                    <td className={c.cell}>{row.headcount || 1}</td>
                    <td className={c.cell}>{fmtWhen(row.created_at)}</td>
                    <td className={c.cell}>{row.last_offered_at ? `${fmtWhen(row.last_offered_at)}${row.offer_count > 1 ? ` (${row.offer_count}x)` : ''}` : ''}</td>
                    <td className={c.cell}>
                      {statusText(row)}
                    </td>
                    <td className={`${c.cell} text-right`}>
                      {onList && (
                        <span className="inline-flex gap-2">
                          <button type="button" onClick={() => offerOne(row)} disabled={busy === row.id} className={c.button}>
                            Offer space
                          </button>
                          {removeUrlFor && (
                            <button type="button" onClick={() => remove(row)} disabled={busy === row.id} className={c.button}>
                              Remove
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
