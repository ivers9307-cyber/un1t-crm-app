'use client'

// The dates down the left of /briefs and /briefs/[id]: one link per stored
// brief, newest first, exactly the briefs listBriefs answered for this person.
import { useEffect, useRef } from 'react'
import Link from 'next/link'
import clsx from 'clsx'
import { EmptyState } from '@/components/ui'
import { formatBriefDate } from '@shared/brief-view'

function briefNote(brief) {
  if (brief.empty) return 'Nobody to flag'
  const count = `${brief.item_count} ${brief.item_count === 1 ? 'item' : 'items'}`
  return brief.plain ? `${count}, plain list` : count
}

/**
 * @param {object} props
 * @param {Array<object>|null} props.briefs  null when they could not be read
 * @param {string} [props.currentId]  the brief that is open
 */
export default function BriefDates({ briefs, currentId }) {
  const currentRef = useRef(null)
  useEffect(() => { currentRef.current?.scrollIntoView?.({ block: 'nearest' }) }, [currentId])

  if (briefs == null) {
    return <p className="px-3 text-sm text-un1t-subtle">The other dates could not be loaded. Refresh to try again.</p>
  }
  if (briefs.length === 0) {
    return <EmptyState title="No briefs yet." description="A brief shows up here on the day one is prepared for you." />
  }
  return (
    <ul className="max-md:divide-y max-md:divide-un1t-border md:space-y-1">
      {briefs.map((brief) => {
        const current = brief.id === currentId
        return (
          <li key={brief.id} ref={current ? currentRef : undefined}>
            <Link
              href={`/briefs/${brief.id}`}
              aria-current={current ? 'page' : undefined}
              className={clsx(
                'block rounded-xl px-3 py-2.5 focus-visible:-outline-offset-2',
                current
                  ? 'bg-un1t-bg shadow-[inset_0_0_0_1px_rgb(var(--un1t-border))] green:bg-un1t-control-hover green:shadow-none'
                  : 'hover:bg-un1t-border/40',
              )}
            >
              <span className="block font-semibold text-un1t-text break-words">{formatBriefDate(brief.local_date, { year: true })}</span>
              <span className="block text-sm text-un1t-subtle break-words">{[brief.title, briefNote(brief)].filter(Boolean).join(', ')}</span>
              {brief.agent_name && <span className="block text-sm text-un1t-subtle break-words">{`Prepared by ${brief.agent_name}`}</span>}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
