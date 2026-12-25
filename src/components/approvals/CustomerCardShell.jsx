'use client'

// APPROVALSQ.1 — the one row layout every item on /approvals uses (customer
// requests, and team and money). Words on the left: labels, name and amount,
// when, summary, children (the why line, warnings, lists), contact, links,
// outcome. The decision on the right, under the words on a phone. No <form>:
// every button is type="button".
import { MapPin } from 'lucide-react'
import { Tag } from '@/components/ui'
import { CARD_NOTE } from './card-styles'

export default function CustomerCardShell({
  source, kind, state, name, meta, when, amount,
  summary, children, contact, links, outcome, outcomeAction, actions, quietAction, error,
  sourceTone = 'neutral', sourceClassName, kindTone = 'neutral', leading, summaryClassName, studio, metaIsPlace = true,
}) {
  // One studio per card. With a studio chip (All my studios) the chip is the studio
  // the item was listed under and decided at. A provider meta that is a PLACE
  // (where the leave was filed) and differs from it is said once, in the body, as
  // "Filed at <place>"; one equal to the chip is not repeated; a description
  // ("via the customer agent", metaIsPlace false) stays a chip. Without a studio
  // chip (This studio) the meta is the chip it always was.
  const hasPlaceMeta = !!studio && metaIsPlace && typeof meta === 'string' && meta.length > 0
  const filedAt = hasPlaceMeta && meta !== studio.name ? meta : null
  const showMeta = meta && !(studio && (hasPlaceMeta || meta === studio.name))
  return (
    <article className="flex flex-wrap items-start gap-x-8 gap-y-3 border-t border-un1t-border py-5">
      {leading}
      <div className="min-w-0 flex-[1_1_340px] space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {source && <Tag tone={sourceTone} className={sourceClassName}>{source}</Tag>}
          {kind && <Tag tone={kindTone}>{kind}</Tag>}
          {state && <Tag tone={state.tone}>{state.label}</Tag>}
          {/* APPROVALSQ.6 — in "All my studios", another studio's item stands out. */}
          {studio?.name && <Tag title="Studio" icon={MapPin} tone={studio.other ? 'apricot' : 'neutral'}>{studio.name}</Tag>}
          {showMeta && <Tag>{meta}</Tag>}
        </div>
        <div>
          <h3 className="flex flex-wrap items-baseline gap-x-2.5 text-base font-bold leading-snug text-un1t-text green:text-[19px]">
            <span className="min-w-0 break-words">{name}</span>
            {amount && <span className="tabular-nums">{amount}</span>}
          </h3>
          {when && <div className="text-sm text-un1t-subtle">{when}</div>}
        </div>

        {filedAt && <div className="text-sm text-un1t-subtle">Filed at {filedAt}</div>}
        {summary && <div className={summaryClassName || 'text-sm text-un1t-subtle'}>{summary}</div>}
        {children}
        {contact && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-un1t-subtle">{contact}</div>}
        {links && <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{links}</div>}

        {outcome && (
          <div role="status" className={`${CARD_NOTE[outcome.tone] || CARD_NOTE.neutral}${outcomeAction ? ' flex items-center justify-between gap-3' : ''}`}>
            {/* APPROVALSQ.5 — an Undo beside the result; plain text otherwise. */}
            {outcomeAction ? <span>{outcome.text}</span> : outcome.text}
            {outcomeAction}
          </div>
        )}
        {error && <div role="alert" className={CARD_NOTE.bad}>{error}</div>}
      </div>

      {(actions || quietAction) && (
        <div className="flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>a]:min-h-[44px] max-md:[&>a]:flex-auto max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-auto md:max-w-lg md:justify-end">
          {quietAction}
          {actions}
        </div>
      )}
    </article>
  )
}
