'use client'
// LOOK.7.1: the settings groups, down the left on a wide screen. Below `xl`
// there is no room beside a settings page, so /settings itself lists the
// groups and SettingsBreadcrumb leads back.
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { groupForPath, groupHref, isFullWidth } from './settings-frame'

export default function SettingsNav({ groups, paths }) {
  const pathname = usePathname()
  const asked = useSearchParams()?.get('group')
  if (isFullWidth(pathname)) return null
  // An address for a group this person does not have shows the first one, as the page does.
  const active = pathname === '/settings'
    ? (groups.some((g) => g.id === asked) ? asked : 'workspace')
    : groupForPath(paths, pathname)
  return (
    <nav aria-label="Settings" className="hidden w-52 shrink-0 border-r border-un1t-border bg-un1t-surface print:hidden xl:block">
      <div className="sticky top-0 max-h-screen overflow-y-auto px-3 py-5">
        <p className="px-3 pb-3 text-lg font-bold text-un1t-text">Settings</p>
        <ul className="space-y-1">
          {groups.map((g) => (
            <li key={g.id}>
              <Link
                href={groupHref(g.id)}
                aria-current={active === g.id ? 'true' : undefined}
                className={
                  'flex min-h-[44px] items-center rounded-lg px-3 text-sm green:rounded-[10px] green:text-[15px] ' +
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent ' +
                  (active === g.id ? 'bg-un1t-selected font-semibold text-un1t-text' : 'text-un1t-subtle hover:bg-un1t-control hover:text-un1t-text')
                }
              >
                {g.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  )
}
