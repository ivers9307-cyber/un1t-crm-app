'use client'

// The person's name at the foot of every menu, and what it opens: their
// account, View as user (masters), the frame's own links, and Sign out.
import { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import clsx from 'clsx'
import { LogOut, MoreHorizontal, User, Users } from 'lucide-react'
import ImpersonatePicker from '../ImpersonatePicker'
import { menuPanelClass, menuPanelRowClass, menuTriggerClass } from './MenuFrame'
import { roleLabel } from './role-label'
import { useDismiss } from './use-dismiss'
import { useSignOut } from './use-sign-out'

/**
 * @param {object} props
 * @param {object} props.user
 * @param {boolean} [props.canViewAs]  show View as user
 * @param {Array<{href:string,label:string,icon:React.ElementType}>} [props.links]
 */
export default function AccountMenu({ user, canViewAs = false, links = [] }) {
  const [panel, setPanel] = useState(null) // null | 'account' | 'viewas'
  const ref = useRef(null)
  const close = useCallback(() => setPanel(null), [])
  useDismiss(ref, panel !== null, close)
  const { signOut, signingOut } = useSignOut(user)

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={panel !== null}
        aria-label={`Your account: ${user?.full_name || 'User'}`}
        onClick={() => setPanel((p) => (p ? null : 'account'))}
        className={clsx(
          menuTriggerClass(panel !== null),
          'md:green:text-white md:green:hover:bg-white/10 md:green:focus-visible:outline-white',
          panel !== null && 'md:green:bg-white/[.14]',
        )}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold green:text-[15px]">{user?.full_name || 'User'}</span>
          <span className="block truncate text-sm text-un1t-subtle md:green:text-white/80">{roleLabel(user?.role)}</span>
        </span>
        <MoreHorizontal size={18} aria-hidden="true" className="shrink-0" />
      </button>

      {panel === 'account' && (
        <div className={clsx(menuPanelClass, 'bottom-full left-0 mb-2 max-h-[70vh] w-full md:w-[260px]')}>
          <Link href="/account" onClick={close} className={menuPanelRowClass}>
            <User size={20} strokeWidth={1.75} aria-hidden="true" /> My account
          </Link>
          {canViewAs && (
            <button type="button" onClick={() => setPanel('viewas')} className={menuPanelRowClass}>
              <Users size={20} strokeWidth={1.75} aria-hidden="true" /> View as user
            </button>
          )}
          {links.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} onClick={close} className={menuPanelRowClass}>
              <Icon size={20} strokeWidth={1.75} aria-hidden="true" /> {label}
            </Link>
          ))}
          <div className="my-1.5 border-t border-un1t-border" />
          <button type="button" onClick={signOut} disabled={signingOut} className={menuPanelRowClass}>
            <LogOut size={20} strokeWidth={1.75} aria-hidden="true" /> {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      )}
      {/* Stays mounted while closed, so the list is fetched once. */}
      {canViewAs && <ImpersonatePicker open={panel === 'viewas'} />}
    </div>
  )
}
