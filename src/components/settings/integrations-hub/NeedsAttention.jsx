'use client'
import Link from 'next/link'
import { Tag } from '@/components/ui'
import { RetryButton, linkBtn } from './parts'

// How much it matters, in a word.
const SEVERITY = {
  error: { tone: 'rose', word: 'Problem' },
  warning: { tone: 'apricot', word: 'Needs a look' },
  info: { tone: 'plum', word: 'To know' },
}

export default function NeedsAttention({ attention, scope }) {
  return (
    <>
      {/* ── Needs attention ── */}
      <section className="mb-6">
        <h2 className="mb-2 text-lg font-bold text-un1t-text green:text-xl">
          Needs attention · {attention.length}
        </h2>
        <div className="divide-y divide-un1t-border border-y border-un1t-border text-sm">
          {attention.length === 0 ? (
            <p className="py-3 text-un1t-subtle">All connections healthy — nothing needs you right now.</p>
          ) : attention.map((a, i) => {
            const s = SEVERITY[a.severity] || SEVERITY.info
            return (
              <div key={`${a.cardKey}-${a.locationId}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                <Tag tone={s.tone}>{s.word}</Tag>
                <span className="min-w-[200px] flex-1 break-words text-un1t-text">
                  <span className="font-semibold">{a.label}</span>
                  {scope === 'all' && a.locationName ? <span className="text-un1t-subtle"> · {a.locationName}</span> : null}
                  <span className="text-un1t-subtle">: {a.message}</span>
                </span>
                {a.unreadable
                  ? <RetryButton id={`attention-${a.cardKey}`} />
                  : <Link href={a.href} className={linkBtn()}>Open</Link>}
              </div>
            )
          })}
        </div>
      </section>
    </>
  )
}
