'use client'
// LOOK.1: Tabs, the one strip for the pages inside a section. It only draws:
// the caller passes the tabs it wants shown (permissions already applied) and
// either the current pathname or an activeId. Counts come in as `badge`, or as
// `badgeNode` when the count polls, so this file never fetches.
//
// Scroller, measured edge fades and longest-match come from HubTabs.jsx, which
// moves onto this part in a later release.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import clsx from 'clsx'
import { ExternalLink } from 'lucide-react'
import { badgeText, resolveActiveTab, tabClasses } from './styles.js'

function Badge({ badge }) {
  const text = badgeText(badge)
  if (text == null) return null
  return (
    <span className="ml-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-un1t-danger px-1 align-middle text-xs font-bold text-white green:h-auto green:min-w-0 green:bg-transparent green:px-0 green:text-[15px] green:text-current">
      {text}
    </span>
  )
}

/**
 * @param {object} props
 * @param {Array<{id:string, label:React.ReactNode, href:string, badge?:number|string, badgeNode?:React.ReactNode, newTab?:boolean}>} props.tabs
 * @param {string} [props.activeId]   decides the current tab outright
 * @param {string} [props.pathname]   otherwise the longest matching href wins
 * @param {string} [props.label]      name of the strip for screen readers
 * @param {string} [props.className]  e.g. a bottom margin or a width cap
 */
export default function Tabs({ tabs, activeId, pathname, label = 'Section pages', className }) {
  const activeRef = useRef(null)
  const scrollerRef = useRef(null)
  const [edges, setEdges] = useState({ start: false, end: false })
  const current = resolveActiveTab({ tabs: tabs || [], activeId, pathname })

  const measure = useCallback(() => {
    const el = scrollerRef.current
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    const next = { start: max > 1 && el.scrollLeft > 1, end: max > 1 && el.scrollLeft < max - 1 }
    // Same reference back on a no-op, so measuring never causes a re-render.
    setEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next))
  }, [])

  useLayoutEffect(() => {
    measure()
    const el = scrollerRef.current
    if (!el) return undefined
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure])

  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    measure()
  }, [current, measure])

  // One tab is no choice, so there is no strip.
  if (!tabs || tabs.length < 2) return null

  return (
    <nav aria-label={label} className={clsx('relative print:hidden green:-ml-3', className)}>
      <div
        ref={scrollerRef}
        data-testid="tabs-scroller"
        onScroll={measure}
        className="overflow-x-auto overscroll-x-contain scroll-px-7 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex w-max min-w-full rounded-xl border border-un1t-border bg-un1t-surface p-1 green:gap-1 green:rounded-none green:border-0 green:bg-transparent green:p-0">
          {tabs.map((t) => {
            const badge = t.badgeNode ?? <Badge badge={t.badge} />
            if (t.newTab) {
              // A plain anchor: the page is outside this app, so no prefetch.
              return (
                <a key={t.id} href={t.href} target="_blank" rel="noopener noreferrer" className={tabClasses()}>
                  {t.label}
                  {badge}
                  <ExternalLink size={12} className="ml-1 inline-block opacity-60" aria-hidden="true" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              )
            }
            const active = t.id === current
            return (
              <Link
                key={t.id}
                href={t.href}
                ref={active ? activeRef : undefined}
                aria-current={active ? 'page' : undefined}
                className={tabClasses({ active })}
              >
                {t.label}
                {badge}
              </Link>
            )
          })}
        </div>
      </div>
      {edges.start && (
        <div
          data-testid="tabs-fade-start"
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-10 rounded-l-xl bg-gradient-to-r from-un1t-surface from-15% via-un1t-surface/80 to-transparent green:rounded-none green:from-un1t-bg green:via-un1t-bg/80"
        />
      )}
      {edges.end && (
        <div
          data-testid="tabs-fade-end"
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-10 rounded-r-xl bg-gradient-to-l from-un1t-surface from-15% via-un1t-surface/80 to-transparent green:rounded-none green:from-un1t-bg green:via-un1t-bg/80"
        />
      )}
    </nav>
  )
}
