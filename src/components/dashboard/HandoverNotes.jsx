'use client'
// HANDOVER.1 — "Handover" at the top of /dashboard/today: what the last people
// on at this studio left, until somebody marks it sorted. The short version:
// the newest few, with the rest on /handover. Draws nothing when there is none;
// a failed read says so.
import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui'
import { ActionRow, Notice, Rows, Section } from '@/components/dashboard/Report'
import ConfirmNote from '@/components/handover/ConfirmNote'
import { useHandovers } from '@/components/handover/use-handovers'
import { handoverWhen } from '@shared/shift-handover'

const SHOWN = 3
const LINK = 'inline-flex min-h-[44px] items-center text-sm font-semibold text-un1t-accent hover:underline md:min-h-0'

export default function HandoverNotes({ locationId, initial = null, className }) {
  const { data, failed, load } = useHandovers(locationId, initial)
  const [asking, setAsking] = useState(null)

  const notes = data?.notes || []
  if (!notes.length && !failed) return null
  return (
    <Section className={className} title="Handover" count={notes.length || null} action={<Link href="/handover" className={LINK}>View all</Link>}>
      {failed && <Notice role="alert" tone="rose" className="mt-3">Could not load the handover notes. Refresh the page to try again.</Notice>}
      {notes.length > 0 && (
        <Rows>
          {notes.slice(0, SHOWN).map((n) => (
            <ActionRow
              key={n.id}
              title={<span className="line-clamp-2 whitespace-pre-line">{n.body}</span>}
              subtitle={`${n.mine ? 'You' : n.author}, ${handoverWhen(n.created_at, data.timezone)}${n.edited ? ', edited' : ''}`}
              actions={data.can_sort ? (
                <Button type="button" variant="secondary" aria-label={`Mark as sorted: ${n.body}`} onClick={() => setAsking({ kind: 'sort', note: n })}>Sorted</Button>
              ) : null}
            />
          ))}
        </Rows>
      )}
      <ConfirmNote asking={asking} onClose={() => setAsking(null)} onDone={load} />
    </Section>
  )
}
