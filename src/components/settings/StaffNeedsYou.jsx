'use client'
// ONBOARD.2 — "Needs you", above the team list: doors that can go on, and
// people leaving. A row goes when it is done; until then it stays.
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button, Tag } from '@/components/ui'
import { formatRecordDay } from '@/lib/record-time'
import { TEXT_LINK } from '../field-classes'
import NoteStrip from '../NoteStrip'
import ArchiveStaffDialog from './ArchiveStaffDialog'

const DAY = { weekday: 'short', day: 'numeric', month: 'short' }
const TALL = 'max-md:min-h-[44px]'

export default function StaffNeedsYou({ rows }) {
  const router = useRouter()
  const [busy, setBusy] = useState(null)
  const [note, setNote] = useState(null) // { tone, text }
  const [finishing, setFinishing] = useState(null)
  if (rows.length === 0 && !note) return null

  async function turnOn(r) {
    if (busy) return
    setBusy(keyOf(r))
    let next = { tone: 'rose', text: 'No answer came back. Check your connection and try again.' }
    try {
      const res = await fetch(`/api/staff/${r.profile_id}/studios/${r.location_id}/doors`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      next = res.ok && data.success
        ? { tone: 'apricot', text: `${r.full_name}'s doors at ${r.location_name} are on.` }
        : { tone: 'rose', text: data.error || 'That did not work. Try again.' }
    } catch { /* the message above */ }
    setBusy(null)
    setNote(next)
    router.refresh()
  }

  return (
    <section aria-labelledby="staff-needs-you" className="mb-6 space-y-3">
      <h2 id="staff-needs-you" className="text-base font-semibold text-un1t-text">Needs you</h2>
      {note && <NoteStrip tone={note.tone} onDismiss={() => setNote(null)}>{note.text}</NoteStrip>}
      {rows.length > 0 && (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {rows.map((r) => (
            <li key={keyOf(r)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
              <div className="min-w-0 flex-[1_1_260px]">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-un1t-text">
                  {r.full_name}
                  {r.kind === 'doors' && <Tag tone="mint">Ready for doors</Tag>}
                  {r.kind === 'leaving' && (r.over && r.doors_on
                    ? <Tag tone="rose">Doors may still be on</Tag>
                    : <Tag tone="apricot">{r.over ? 'Has left' : 'Leaving'}</Tag>)}
                </p>
                <p className="mt-0.5 text-sm text-un1t-subtle">{r.location_name}. {wordsFor(r)}</p>
              </div>
              {r.kind === 'doors' ? (
                <Button size="sm" className={TALL} disabled={!!busy} loading={busy === keyOf(r)} aria-label={`Turn on doors for ${r.full_name} at ${r.location_name}`} onClick={() => turnOn(r)}>
                  Turn on doors
                </Button>
              ) : (
                <div className="flex items-center gap-4">
                  <Link href={`/settings/staff/${r.profile_id}#staff-job`} aria-label={`Change last day for ${r.full_name}`} className={`inline-flex min-h-[44px] items-center text-sm md:min-h-[32px] ${TEXT_LINK}`}>Change last day</Link>
                  <Button size="sm" variant={r.over ? 'primary' : 'secondary'} className={TALL} aria-label={`Finish leaving for ${r.full_name} at ${r.location_name}`} onClick={() => setFinishing(r)}>
                    Finish leaving
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {finishing && (
        <ArchiveStaffDialog
          leaving
          person={{ id: finishing.profile_id, full_name: finishing.full_name }}
          studios={[{ id: finishing.location_id, name: finishing.location_name }]}
          onClose={() => setFinishing(null)}
          onDone={(text) => { setFinishing(null); setNote({ tone: 'apricot', text }); router.refresh() }}
        />
      )}
    </section>
  )
}

const keyOf = (r) => `${r.kind}:${r.profile_id}:${r.location_id}`

function wordsFor(r) {
  const day = (iso) => formatRecordDay(iso, null, DAY)
  if (r.kind === 'doors') return `${r.signed ? 'Contract signed' : 'No contract needed'}${r.start ? `, started ${day(r.start)}` : ''}.`
  if (!r.over) return `Last day ${day(r.last_day)}.${r.doors_on ? ' Doors turn off by themselves at midnight that day.' : ''}`
  if (r.doors_on) return `Last day was ${day(r.last_day)}. The doors have not turned off yet. We try again every hour.`
  return `Last day was ${day(r.last_day)}. They can still sign in until you finish.`
}
