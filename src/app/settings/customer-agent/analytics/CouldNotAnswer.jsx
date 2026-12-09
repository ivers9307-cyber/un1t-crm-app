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
        <section className="mb-8">
          <h3 className="text-sm font-semibold text-un1t-text mb-2">Handoffs by kind</h3>
          <ul className="flex flex-wrap gap-2">
            {kinds.map((k) => (
              <li key={k.category} className="text-xs rounded-full px-2.5 py-1 bg-slate-500/10 text-slate-700">
                {k.label} <span className="font-semibold">{k.count}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-un1t-subtle mt-2">Counted from the day this was switched on; earlier handoffs have no kind.</p>
        </section>
      )}

      {list && (
        <section className="mb-8">
          <h3 className="text-sm font-semibold text-un1t-text mb-2">
            What Mia could not answer{' '}
            <span className="text-un1t-muted font-normal">
              last {list.days} days, {list.count} {list.count === 1 ? 'question' : 'questions'}
            </span>
          </h3>
          {error && <p className="text-sm text-red-600 mb-2" role="alert">{error}</p>}
          {list.items.length === 0 ? (
            <p className="text-sm text-un1t-muted">
              Nothing in the last {list.days} days. A question Mia hands to the team because the answer is not in her Knowledge is listed here.
            </p>
          ) : (
            <>
              <ul className="space-y-1.5">
                {list.items.map((item, i) => (
                  <li key={i} className="text-sm text-un1t-text flex items-start gap-2">
                    <span className="flex-1">
                      {item.reason}
                      <Link href={threadHref(item)} className="text-xs text-un1t-subtle ml-2 hover:text-un1t-text">
                        {new Date(item.created_at).toLocaleDateString('en-IE', { month: 'short', day: 'numeric' })} ↗
                      </Link>
                    </span>
                    <button type="button" onClick={() => writeNote(item, i)} disabled={busy != null}
                      className="shrink-0 text-xs border border-un1t-border rounded-md px-2 py-1 text-un1t-text hover:bg-un1t-bg disabled:opacity-50">
                      {busy === i ? 'Opening…' : 'Write a note'}
                    </button>
                  </li>
                ))}
              </ul>
              {list.count > list.items.length && (
                <p className="text-xs text-un1t-subtle mt-2">Showing the newest {list.items.length} of {list.count}.</p>
              )}
              <p className="text-xs text-un1t-subtle mt-2">
                Write a note makes a Knowledge entry that is switched off, with the line as its title. Write the answer, check the title names nobody, then switch it on.
              </p>
            </>
          )}
        </section>
      )}
    </>
  )
}
