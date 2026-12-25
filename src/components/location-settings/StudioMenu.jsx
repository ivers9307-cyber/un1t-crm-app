'use client'
// The menu beside a studio's settings: one topic at a time, each with its own
// address. The page passes the links, so it alone decides who is offered what.
// A strip across the top until there is room beside the topic. `parts` lists what
// is on the open topic, as [id, label] pairs, for the long ones.
import { useEffect, useRef } from 'react'
import Link from 'next/link'
import clsx from 'clsx'

export function StudioMenuLink({ href, current = false, children }) {
  return (
    <li className="shrink-0">
      <Link
        href={href}
        aria-current={current ? 'page' : undefined}
        className={clsx(
          'flex min-h-[44px] items-center whitespace-nowrap rounded-lg px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent green:rounded-[10px] green:text-[15px] xl:min-h-[38px]',
          current ? 'bg-un1t-control font-semibold text-un1t-text green:bg-un1t-selected' : 'text-un1t-subtle hover:bg-un1t-surface hover:text-un1t-text',
        )}
      >
        {children}
      </Link>
    </li>
  )
}

export default function StudioMenu({ active, parts, children }) {
  const strip = useRef(null)
  // Keep the open topic in sight along the strip.
  useEffect(() => {
    const el = strip.current?.querySelector('[aria-current]')
    if (el) strip.current.scrollLeft = el.offsetLeft - 16
  }, [active])
  return (
    <nav aria-label="Studio settings" className="mb-4 min-w-0 border-b border-un1t-border py-1.5 xl:sticky xl:top-6 xl:mb-0 xl:self-start xl:border-0 xl:py-0">
      <ul ref={strip} className="relative flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden xl:flex-col">
        {children}
      </ul>
      {parts?.length > 1 && (
        <div className="mt-1 flex items-center xl:mt-3 xl:block xl:border-t xl:border-un1t-border xl:pt-3">
          <p id="studio-parts" className="shrink-0 pl-3 pr-1 text-sm font-medium text-un1t-text xl:pb-1">On this page</p>
          <ul aria-labelledby="studio-parts" className="flex min-w-0 gap-x-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden xl:flex-col">
            {parts.map(([id, label]) => (
              <li key={id} className="shrink-0">
                <a href={`#${id}`} className="flex min-h-[44px] items-center whitespace-nowrap rounded-lg px-3 text-sm text-un1t-subtle underline-offset-4 hover:text-un1t-text hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent xl:min-h-[34px]">{label}</a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </nav>
  )
}
