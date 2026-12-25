'use client'

// SETTINGS.2g Task 2: the way back up, above every settings page (rendered by
// src/app/settings/layout.js). With the groups down the left (`groups`) it goes
// to the page's own group and shows only where that column does not; without
// them it goes to /settings, as it always has.

import { usePathname, useSearchParams } from 'next/navigation'
import BackLink from '@/components/BackLink'
import { groupForPath, groupHref, isFullWidth } from './settings-frame'

export default function SettingsBreadcrumb({ groups = null, paths = {} }) {
  const pathname = usePathname()
  const inGroup = !!useSearchParams()?.get('group')
  if (pathname === '/settings' && !(groups && inGroup)) return null

  const group = pathname === '/settings' ? null : groups?.find((g) => g.id === groupForPath(paths, pathname))
  return (
    <div className={`px-4 pt-3 print:hidden md:px-8 [&>a]:mb-0 ${groups && !isFullWidth(pathname) ? 'xl:hidden' : ''}`}>
      <BackLink href={group ? groupHref(group.id) : '/settings'}>{group?.label || 'Settings'}</BackLink>
    </div>
  )
}
