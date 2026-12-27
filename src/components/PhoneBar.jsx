'use client'

// The bar along the bottom of a phone. It sits in the frame's own column under
// the page, not on top of it, so nothing in the page can end up behind it. Its
// height is also --phone-bar (StaffShell), for anything a page fixes to the
// bottom of the window.
//
// StudioPhoneBar is the CRM's five buttons; the account and platform frames
// have their own shorter bars. Links follow the menu's permission rules
// (src/lib/nav-visibility.js).
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import clsx from 'clsx'
import { ArrowRight, ArrowUpRight, CalendarDays, MessageSquare, MoreHorizontal, Search, Users } from 'lucide-react'
import { activeHrefFor } from '@/lib/nav-items'
import { phoneBarLinks, visibleNav } from '@/lib/nav-visibility'
import { ACCOUNT_OVERVIEW, resolveAccountNav } from '@/lib/account-nav'
import { PLATFORM_EXIT_ROUTE, PLATFORM_PRIMARY_ITEMS } from '@/lib/platform-nav'
import { useOpenStudio } from './account/use-open-studio'
import { MENU_ID } from './menu/MenuFrame'

const ICONS = { today: CalendarDays, messages: MessageSquare, members: Users }

const itemClass = (on) => clsx(
  'flex min-h-[64px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] text-xs transition-colors',
  'focus-visible:-outline-offset-2',
  on ? 'font-semibold text-un1t-accent' : 'font-medium text-un1t-subtle',
)

function Item({ icon: Icon, label }) {
  return (
    <>
      <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
      <span className="max-w-full truncate">{label}</span>
    </>
  )
}

/**
 * @param {object} props
 * @param {Array<{id:string,label:string,icon:React.ElementType,href?:string,onClick?:Function,active?:boolean}>} props.items
 * @param {boolean} props.menuOpen
 * @param {() => void} props.onMore          opens and closes the full menu
 * @param {() => void} props.onNavigate      any other button was pressed
 */
export function PhoneBarFrame({ items, menuOpen, onMore, onNavigate }) {
  return (
    <nav
      aria-label="Quick menu"
      className="flex shrink-0 border-t border-un1t-border bg-un1t-surface pb-[env(safe-area-inset-bottom)] md:hidden print:hidden"
    >
      {items.map(({ id, label, icon, href, onClick, active }) => (href ? (
        <Link
          key={id}
          href={href}
          onClick={onNavigate}
          aria-current={active ? 'page' : undefined}
          className={itemClass(active && !menuOpen)}
        >
          <Item icon={icon} label={label} />
        </Link>
      ) : (
        <button key={id} type="button" onClick={() => { onNavigate(); onClick() }} className={itemClass(false)}>
          <Item icon={icon} label={label} />
        </button>
      )))}
      <button
        type="button"
        data-phone-more
        aria-expanded={menuOpen}
        aria-controls={MENU_ID}
        onClick={onMore}
        className={itemClass(menuOpen)}
      >
        <Item icon={MoreHorizontal} label="More" />
      </button>
    </nav>
  )
}

export default function StudioPhoneBar({ user, ...frame }) {
  const pathname = usePathname()
  const activeHref = activeHrefFor(pathname, visibleNav(user))?.itemHref
  const items = [
    ...phoneBarLinks(user).map((link) => ({
      ...link,
      icon: ICONS[link.id],
      active: link.id === 'today'
        ? pathname === link.href || pathname.startsWith(`${link.href}/`)
        : activeHref === link.href,
    })),
    // CommandPalette.jsx listens for this event.
    { id: 'search', label: 'Search', icon: Search, onClick: () => window.dispatchEvent(new CustomEvent('un1t:open-search')) },
  ]
  return <PhoneBarFrame items={items} {...frame} />
}

export function AccountPhoneBar({ user, ...frame }) {
  const pathname = usePathname()
  const openStudio = useOpenStudio()
  const { enterStudioId } = resolveAccountNav(user)
  const items = [
    { id: 'overview', label: ACCOUNT_OVERVIEW.label, icon: ACCOUNT_OVERVIEW.icon, href: ACCOUNT_OVERVIEW.href, active: pathname === ACCOUNT_OVERVIEW.href },
    enterStudioId && { id: 'studio', label: 'Enter studio', icon: ArrowRight, onClick: () => openStudio(enterStudioId) },
  ].filter(Boolean)
  return <PhoneBarFrame items={items} {...frame} />
}

export function PlatformPhoneBar(frame) {
  const pathname = usePathname()
  const tenants = PLATFORM_PRIMARY_ITEMS[0]
  const items = [
    { id: tenants.key, label: tenants.label, icon: tenants.icon, href: tenants.href, active: pathname === tenants.href || pathname.startsWith(`${tenants.href}/`) },
    { id: 'exit', label: 'Exit to app', icon: ArrowUpRight, href: PLATFORM_EXIT_ROUTE },
  ]
  return <PhoneBarFrame items={items} {...frame} />
}
