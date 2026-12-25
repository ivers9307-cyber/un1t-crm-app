'use client'

// MIAGAPS.1 — two things the fixed handoff categories make possible:
//   - "Handoffs by kind": how many of each of the nine kinds, in the window;
//   - "What Mia could not answer": the last seven days of handoffs where a
//     fact was missing from her knowledge, each with "Write a note".
// "Write a note" makes a Knowledge entry that is switched OFF, with the line
// as its title and no answer, and opens it. Mia never reads an entry that is
// off or empty, so nothing reaches a customer until a manager has written the
// answer and switched it on.

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import NoteStrip from '@/components/NoteStrip'
import { Button, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { HEADING, ROWS, SMALL } from '@/components/admin/parts'

const TITLE_MAX = 200

/** The Knowledge entry "Write a note" creates: off, unanswered, titled with the question. */
export function noteDraftFor(reason) {
  return {
    category: 'faq',
    title: String(reason || '').trim().slice(0, TITLE_MAX) || 'New entry',
    content: '',
    enabled: false,
  }
}

const threadHref = (item) => (item.channel === 'instagram'
  ? `/communications/inbox?c=${item.conversation_id}&ch=ig`
  : `/communications/inbox?c=${item.conversation_id}`)

export default function CouldNotAnswer({ list, categories }) {
  const router = useRouter()
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  const kinds = (categories || []).filter((c) => c.count > 0)
  if (!list && kinds.length === 0) return null

  async function writeNote(item, index) {
    setBusy(index); setError(null)
    try {
      const res = await fetch('/api/agent/knowledge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(noteDraftFor(item.reason)),
      })
      const j = await res.json()
      if (!j?.success || !j.entry?.id) { setError(j?.error || 'Could not start the note.'); return }
      router.push(`/settings/customer-agent?section=knowledge&note=${encodeURIComponent(j.entry.id)}`)
    } catch {
      setError('Could not start the note.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {kinds.length > 0 && (
        <section>
          <h2 className={`mb-3 ${HEADING}`}>Handoffs by kind</h2>
          <ul className="flex flex-wrap gap-2">
            {kinds.map((k) => (
              <li key={k.category}><Tag>{k.label} <span className="font-semibold">{k.count}</span></Tag></li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-un1t-subtle">Counted from the day this was switched on; earlier handoffs have no kind.</p>
        </section>
      )}

      {list && (
        <section>
          <h2 className={`mb-3 ${HEADING}`}>
            What Mia could not answer{' '}
            <span className="block text-sm font-normal text-un1t-subtle">
              last {list.days} days, {list.count} {list.count === 1 ? 'question' : 'questions'}
            </span>
          </h2>
          {error && <NoteStrip className="mb-3">{error}</NoteStrip>}
          {list.items.length === 0 ? (
            <p className="text-sm text-un1t-subtle">
              Nothing in the last {list.days} days. A question Mia hands to the team because the answer is not in her Knowledge is listed here.
            </p>
          ) : (
            <>
              <ul className={ROWS}>
                {list.items.map((item, i) => (
                  <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                    <span className="min-w-0 flex-[1_1_260px] break-words text-un1t-text">{item.reason}</span>
                    <span className="flex items-center gap-4">
                      <Link href={threadHref(item)} className={`inline-flex min-h-[44px] items-center md:min-h-0 ${TEXT_LINK}`}>
                        Open, {new Date(item.created_at).toLocaleDateString('en-IE', { month: 'short', day: 'numeric' })}
                      </Link>
                      <Button type="button" variant="secondary" size="sm" className={SMALL} onClick={() => writeNote(item, i)} disabled={busy != null}>
                        {busy === i ? 'Opening…' : 'Write a note'}
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
              {list.count > list.items.length && (
                <p className="mt-2 text-sm text-un1t-subtle">Showing the newest {list.items.length} of {list.count}.</p>
              )}
              <p className="mt-2 max-w-prose text-sm text-un1t-subtle">
                Write a note makes a Knowledge entry that is switched off, with the line as its title. Write the answer, check the title names nobody, then switch it on.
              </p>
            </>
          )}
        </section>
      )}
    </>
  )
}
