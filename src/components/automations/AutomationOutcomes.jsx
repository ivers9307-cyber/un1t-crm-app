'use client'

// SEQOUTCOME.1 — "What happened next" for an automation: in the 7 days after
// someone clicked one of its emails, how many booked a class, registered for
// an event or bought something, beside the people sent its emails who never
// opened or clicked one. Reads /api/sequences/[id]/outcomes; renders nothing
// until there is an answer, nothing on a refusal, and says so when it failed.

import { useEffect, useState } from 'react'
import NoteStrip from '@/components/NoteStrip'

const pct = (n, d) => (d > 0 ? ` (${((n / d) * 100).toFixed(1)}%)` : '')
const euro = (c) => `€${(Number(c || 0) / 100).toLocaleString('en-IE', { maximumFractionDigits: 0 })}`

export default function AutomationOutcomes({ sequenceId }) {
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    fetch(`/api/sequences/${sequenceId}/outcomes`)
      .then(async (r) => {
        const d = await r.json()
        if (!alive) return
        if (d?.success) setData(d.data)
        else if (r.status !== 401 && r.status !== 403) setFailed(true)
      })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [sequenceId])

  if (failed) return <NoteStrip tone="apricot">Couldn&apos;t load what happened next. Reload to try again.</NoteStrip>
  if (!data || (data.clicked.contacts === 0 && data.not_opened.contacts === 0)) return null
  const rows = [
    ['Booked a class', 'class_attendances'],
    ['Registered for an event', 'event_registrations'],
    ['Bought something', 'purchases'],
  ]
  return (
    <section>
      <h3 className="text-base font-semibold text-un1t-text">What happened next</h3>
      <p className="mb-2 max-w-prose text-sm text-un1t-subtle">
        Within {data.window_days} days of clicking one of this automation&apos;s emails, beside people it emailed who never
        opened or clicked. Memberships paid by direct debit are not counted.
      </p>
      <table className="w-full border-y border-un1t-border text-sm">
        <thead className="text-un1t-subtle">
          <tr className="border-b border-un1t-border align-bottom">
            <th className="py-2 pr-3 text-left font-medium"><span className="sr-only">Result</span></th>
            <th className="py-2 pr-3 text-right font-medium">Clicked ({data.clicked.contacts.toLocaleString()})</th>
            <th className="py-2 text-right font-medium">Never opened ({data.not_opened.contacts.toLocaleString()})</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-un1t-border">
          {rows.map(([label, key]) => (
            <tr key={key}>
              <td className="py-2.5 pr-3 text-un1t-text">{label}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums text-un1t-text">{data.clicked[key].toLocaleString()}<span className="text-un1t-subtle">{pct(data.clicked[key], data.clicked.contacts)}</span></td>
              <td className="py-2.5 text-right tabular-nums text-un1t-text">{data.not_opened[key].toLocaleString()}<span className="text-un1t-subtle">{pct(data.not_opened[key], data.not_opened.contacts)}</span></td>
            </tr>
          ))}
          <tr>
            <td className="py-2.5 pr-3 text-un1t-text">Spent</td>
            <td className="py-2.5 pr-3 text-right tabular-nums text-un1t-text">{euro(data.clicked.purchase_cents)}</td>
            <td className="py-2.5 text-right tabular-nums text-un1t-text">{euro(data.not_opened.purchase_cents)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  )
}
