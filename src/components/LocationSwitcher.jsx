'use client'

// The top of the studio menu: the company name over the active studio. With
// more than one studio it is a button that opens the list.
import { useRouter } from 'next/navigation'
import { Check, ChevronDown } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import clsx from 'clsx'
import { setActiveLocation } from '@/lib/active-location'
import { MenuHeading, menuPanelClass, menuPanelRowClass, menuTriggerClass } from './menu/MenuFrame'
import { useDismiss } from './menu/use-dismiss'

/** "UN1T" over "UN1T Hatch Street" says the name twice, so the place drops it. */
export function placeUnder(title, studioName) {
  return studioName?.startsWith(`${title} `) ? studioName.slice(title.length + 1) : studioName
}

export default function LocationSwitcher({ locations, activeLocationId, title, logoUrl, place }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(ref, open, close)

  const heading = <MenuHeading title={title} logoUrl={logoUrl} place={placeUnder(title, place)} />

  if (!locations || locations.length <= 1) return <div className="flex min-h-[54px] items-center px-2 md:px-3">{heading}</div>

  function switchLocation(locationId) {
    // Set the active-location cookie (the ONE shared path, see
    // src/lib/active-location.js) then refresh so getCurrentUser()
    // re-reads it server-side.
    setActiveLocation(locationId)
    setOpen(false)
    router.refresh()
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={clsx(
          menuTriggerClass(open),
          'green:text-white green:hover:bg-white/10 green:focus-visible:outline-white',
          open && 'green:bg-white/[.14]',
        )}
      >
        {heading}
        <span className="sr-only">, switch studio</span>
        <ChevronDown size={18} aria-hidden="true" className="shrink-0" />
      </button>

      {open && (
        <div className={clsx(menuPanelClass, 'left-0 top-full mt-1 max-h-[70vh] w-full md:w-[300px]')}>
          <p className="px-3 pb-1.5 pt-2 text-sm text-un1t-subtle">Switch studio</p>
          {locations.map((loc) => {
            const on = loc.id === activeLocationId
            return (
              <button
                key={loc.id}
                type="button"
                aria-current={on ? 'true' : undefined}
                onClick={() => switchLocation(loc.id)}
                className={clsx(menuPanelRowClass, on && 'bg-un1t-selected font-semibold')}
              >
                <span className="min-w-0 flex-1">{loc.name}</span>
                {on && <Check size={20} aria-hidden="true" className="shrink-0 text-un1t-accent" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
