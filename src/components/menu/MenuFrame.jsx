'use client'

// The menu every staff frame shares: Sidebar (a studio), AccountShell (the
// organisation) and PlatformShell (the console) pass their own heading, rows
// and foot. From 768px it is a 212px column; below that it is the page the
// phone bar's More button opens, and it stops above the bar.
import { useEffect, useRef } from 'react'
import Link from 'next/link'
import clsx from 'clsx'
import { ChevronRight, ExternalLink } from 'lucide-react'

export const MENU_ID = 'main-menu'

/**
 * @param {object} props
 * @param {boolean} [props.mobileOpen]     showing on a phone
 * @param {() => void} [props.onNavigate]  a link in the menu was pressed, even one to this page
 * @param {React.ReactNode} props.heading
 * @param {React.ReactNode} [props.foot]
 */
export default function MenuFrame({ mobileOpen = false, onNavigate, heading, foot, children }) {
  const ref = useRef(null)
  // On a phone the menu replaces the page, so focus moves into it.
  useEffect(() => {
    if (mobileOpen) ref.current?.focus({ preventScroll: true })
  }, [mobileOpen])

  return (
    <aside
      id={MENU_ID}
      ref={ref}
      tabIndex={-1}
      onClick={(e) => { if (e.target.closest('a')) onNavigate?.() }}
      className={clsx(
        'flex flex-col bg-un1t-bg text-un1t-text outline-none print:hidden',
        'max-md:fixed max-md:inset-x-0 max-md:top-0 max-md:bottom-[var(--phone-bar)] max-md:z-[45]',
        !mobileOpen && 'max-md:hidden',
        // md:w-[212px] is mirrored in mail/dock-geometry.test.js.
        'md:relative md:w-[212px] md:shrink-0 md:border-r md:border-un1t-border md:bg-un1t-menu md:green:border-r-0',
      )}
    >
      <div className="shrink-0 border-b border-un1t-border bg-un1t-menu px-3 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] green:border-b-0 md:border-b-0 md:pb-1 md:pt-3">
        {heading}
      </div>
      <nav aria-label="Main menu" className="min-h-0 flex-1 overflow-y-auto px-5 py-2 md:px-3 md:py-1">
        {children}
      </nav>
      {foot && (
        <div className="shrink-0 border-t border-un1t-border px-3 py-2 md:green:border-white/15">
          {foot}
        </div>
      )}
    </aside>
  )
}

/** Name over place, for the top of the menu. `logoUrl` shows in the classic look only: a dark logo would vanish on the green. */
export function MenuHeading({ title, place, logoUrl }) {
  return (
    <span className="block min-w-0 flex-1 text-un1t-text green:text-white">
      {logoUrl && <img src={logoUrl} alt={title} className="h-10 max-w-full object-contain object-left green:hidden" />}
      <span className={clsx('break-words text-[23px] font-bold leading-[1.15]', logoUrl ? 'hidden green:block' : 'block')}>
        {title}
      </span>
      {place && <span className="mt-0.5 block truncate text-sm text-un1t-subtle green:text-white/80">{place}</span>}
    </span>
  )
}

/** A group of rows. Its heading shows only above two or more: one link needs no title. */
export function MenuSection({ label, count, children }) {
  if (!count) return null
  return (
    <div className="md:mt-[3px]">
      {label && count > 1 && (
        <p className="pb-1 pt-4 text-sm font-medium text-un1t-subtle md:px-3 md:pt-3 md:green:text-white/70">{label}</p>
      )}
      <div className="md:space-y-[3px]">{children}</div>
    </div>
  )
}

// Ring colour for controls that sit on the dark green.
const ON_MENU_FOCUS = 'md:green:focus-visible:outline-white'

export function menuRowClass({ active = false, disabled = false } = {}) {
  return clsx(
    'flex w-full items-center gap-2 text-left transition-colors',
    'min-h-[56px] border-b border-un1t-border text-[17px] font-semibold',
    'md:min-h-[38px] md:rounded-md md:border-b-0 md:px-3 md:text-sm md:green:rounded-[10px] md:green:text-[15px]',
    ON_MENU_FOCUS,
    disabled && 'cursor-default text-un1t-subtle md:font-medium md:green:text-white/70',
    !disabled && (active
      ? 'text-un1t-accent md:bg-un1t-border/50 md:text-un1t-text md:green:bg-un1t-selected md:green:text-un1t-menu'
      : 'text-un1t-text md:font-medium md:text-un1t-subtle md:hover:bg-un1t-border/30 md:hover:text-un1t-text md:green:text-white/90 md:green:hover:bg-white/10 md:green:hover:text-white'),
  )
}

/** A button on the menu that opens a panel (studio switcher, account). */
export const menuTriggerClass = (open) => clsx(
  'flex min-h-[54px] w-full items-center gap-2 rounded-md px-2 text-left transition-colors green:rounded-[10px] md:px-3',
  'hover:bg-un1t-border/40',
  open && 'bg-un1t-border/50',
)

/** The white panel those buttons open. */
export const menuPanelClass = 'absolute z-50 overflow-y-auto rounded-lg border border-un1t-border bg-un1t-bg p-2 text-un1t-text shadow-xl green:rounded-2xl'

export const menuPanelRowClass = 'flex min-h-[46px] w-full items-center gap-3 rounded-md px-3 text-left text-sm font-medium text-un1t-text transition-colors hover:bg-un1t-control disabled:opacity-50 green:rounded-[10px] green:text-[15px]'

function MenuBadge({ count }) {
  if (!(count > 0)) return null
  return (
    <>
      {/* The number alone is read out as "Approvals 7", which could count
          anything, so the pill is hidden from screen readers and the full,
          uncapped sentence sits beside it. */}
      <span
        data-testid="nav-badge"
        aria-hidden="true"
        className="ml-auto rounded-[7px] bg-tone-apricot px-2 py-0.5 text-xs font-semibold tabular-nums text-tone-apricot-ink md:bg-transparent md:px-0 md:text-sm md:font-bold md:text-current"
      >
        {count > 99 ? '99+' : count}
      </span>
      <span className="sr-only">{`${count} ${count === 1 ? 'item needs' : 'items need'} your attention`}</span>
    </>
  )
}

/** One link in the menu. */
export function MenuLink({ href, label, active = false, badge = 0, newTab = false, trailing }) {
  const inside = (
    <>
      <span className="truncate">{label}</span>
      {newTab && <ExternalLink size={12} aria-hidden="true" className="shrink-0 opacity-60" />}
      <MenuBadge count={badge} />
      {trailing}
      {!(badge > 0) && !trailing && <MenuChevron />}
    </>
  )
  if (newTab) {
    return <a href={href} target="_blank" rel="noopener noreferrer" className={menuRowClass()}>{inside}</a>
  }
  return (
    <Link href={href} className={menuRowClass({ active })} aria-current={active ? 'page' : undefined}>
      {inside}
    </Link>
  )
}

/** The arrow a row carries on a phone. */
export function MenuChevron() {
  return <ChevronRight size={18} aria-hidden="true" className="ml-auto shrink-0 text-un1t-subtle md:hidden" />
}
