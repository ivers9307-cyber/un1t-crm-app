'use client'
// MSGLIST.1 — the top of an open chat, shared by WhatsApp and Instagram: who it
// is, who is handling it, then Snooze, Done and More. Everything else a person
// can do with the thread is inside More (`more`). Display only.
import { useEffect, useRef } from 'react'
import { ArrowLeft, Check, MoreHorizontal, RotateCcw } from 'lucide-react'
import { Button, buttonClasses } from '@/components/ui'
import { HEADER_BUTTON, HEADER_WORD, ICON_BUTTON, MENU, POPOVER } from './styles'

export default function ChatHeader({ name, tag = null, line, onBack = null, snooze = null, done = false, onDone, moreOpen, onMoreOpen, moreButtonRef, more }) {
  const panelRef = useRef(null)
  useEffect(() => {
    if (!moreOpen) return undefined
    function onDown(e) {
      if (moreButtonRef.current?.contains(e.target) || panelRef.current?.contains(e.target)) return
      onMoreOpen(false)
    }
    function onKey(e) {
      if (e.key !== 'Escape') return
      onMoreOpen(false)
      moreButtonRef.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [moreOpen, onMoreOpen, moreButtonRef])
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-un1t-border px-4 py-3 md:px-6">
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
        {onBack && (
          <button type="button" onClick={onBack} className="grid h-11 w-11 shrink-0 place-items-center text-un1t-subtle md:hidden" aria-label="Back">
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="min-w-0 max-w-full truncate text-lg font-semibold leading-tight md:text-xl">{name}</h2>
            {tag}
          </div>
          <p data-testid="handled-line" className="mt-0.5 text-sm text-un1t-subtle">{line}</p>
        </div>
      </div>
      {/* The row can take a second line: a snoozed thread says until when. */}
      <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-start justify-end gap-2">
        {/* INBOXPERM.1 — Snooze and Done drop to the next line together. */}
        <div data-testid="snooze-done" className="flex min-w-0 max-w-full items-start gap-2">
          {snooze}
          {onDone && (
            <Button type="button" variant="secondary" size="sm" icon={done ? RotateCcw : Check} onClick={onDone} className={`shrink-0 ${HEADER_BUTTON}`}>
              <span className={HEADER_WORD}>{done ? 'Reopen' : 'Done'}</span>
            </Button>
          )}
        </div>
        {more && (
          <div className="relative">
            <button
              ref={moreButtonRef}
              type="button"
              onClick={() => onMoreOpen(!moreOpen)}
              className={buttonClasses({ variant: 'secondary', size: 'icon', className: ICON_BUTTON })}
              aria-expanded={moreOpen}
              aria-label="More actions"
              title="More actions"
            >
              <MoreHorizontal size={18} aria-hidden="true" />
            </button>
            {moreOpen && (
              <div ref={panelRef} className={`${MENU} ${POPOVER} w-80 md:max-h-[70vh] md:overflow-y-auto`}>
                {more}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// The parts inside More: what is known about the thread, who has it, then the actions.
export function MoreFacts({ facts }) {
  const shown = facts.filter(Boolean)
  if (!shown.length) return null
  return (
    <ul className="px-3 py-2 text-sm text-un1t-subtle">
      {shown.map(fact => <li key={fact}>{fact}</li>)}
    </ul>
  )
}
export function MoreControls({ children }) {
  return <div className="space-y-2.5 border-y border-un1t-border px-3 py-3 first:border-t-0">{children}</div>
}
