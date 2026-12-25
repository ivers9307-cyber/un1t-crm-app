'use client'
// The menu beside a long form. Every group stays on the page (nothing is
// hidden, so nothing can be missed or left unchecked); the menu only moves to
// one. A strip across the top until there is room beside the form.
import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'

export default function FormMenu({ groups, label }) {
  const ids = groups.map((g) => g.id).join(' ')
  const [current, setCurrent] = useState(groups[0]?.id)
  const pressedAt = useRef(0)
  const strip = useRef(null)

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    const list = ids.split(' ')
    const inView = new Set()
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) (e.isIntersecting ? inView.add(e.target.id) : inView.delete(e.target.id))
      const top = list.find((id) => inView.has(id))
      // A press picks the group outright: the last one may never reach the top.
      if (top && Date.now() - pressedAt.current > 1000) setCurrent(top)
    }, { rootMargin: '0px 0px -65% 0px' })
    for (const id of list) {
      const el = document.getElementById(id)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [ids])

  // Keep the current one in sight along the strip.
  useEffect(() => {
    const el = strip.current?.querySelector('[aria-current]')
    if (el) strip.current.scrollLeft = el.offsetLeft - 16
  }, [current])

  function go(id) {
    const el = document.getElementById(id)
    pressedAt.current = Date.now()
    setCurrent(id)
    el?.scrollIntoView?.({ block: 'start' })
    el?.focus?.({ preventScroll: true })
  }

  return (
    <nav aria-label={label} className="sticky top-0 z-20 mb-4 min-w-0 border-b border-un1t-border bg-un1t-bg py-1.5 xl:top-6 xl:z-auto xl:mb-0 xl:self-start xl:border-0 xl:py-0">
      <ul ref={strip} className="relative flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden xl:flex-col">
        {groups.map((g) => (
          <li key={g.id} className="shrink-0">
            <button
              type="button"
              onClick={() => go(g.id)}
              aria-current={g.id === current ? 'true' : undefined}
              className={clsx(
                'min-h-[44px] w-full whitespace-nowrap rounded-lg px-3 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent green:rounded-[10px] green:text-[15px] xl:min-h-[38px]',
                g.id === current ? 'bg-un1t-control font-semibold text-un1t-text green:bg-un1t-selected' : 'text-un1t-subtle hover:bg-un1t-surface hover:text-un1t-text',
              )}
            >
              {g.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** One group the menu can move to. */
export function FormGroup({ id, label, children }) {
  return (
    <section id={id} aria-label={label} tabIndex={-1} className="scroll-mt-20 space-y-5 outline-none md:scroll-mt-6">
      {children}
    </section>
  )
}
