'use client'

// The "View as user" panel for masters, opened from the account menu
// (menu/AccountMenu.jsx owns open and close). Lazy-loads the full users list
// on first open (cached for the lifetime of this component instance: re-mount
// = re-fetch). Fast filter as you type.

import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Search } from 'lucide-react'
import { menuPanelClass } from './menu/MenuFrame'
import { roleLabel } from './menu/role-label'

export default function ImpersonatePicker({ open }) {
  const [users, setUsers] = useState(null)
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState('')
  const [error, setError] = useState(null)
  const [busyId, setBusyId] = useState(null)

  // Lazy load on first open.
  useEffect(() => {
    if (!open || users) return
    setLoading(true); setError(null)
    fetch('/api/impersonate/users')
      .then(r => r.json())
      .then(j => {
        if (!j.success) throw new Error(j.error || 'Failed to load')
        setUsers(j.users || [])
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false))
  }, [open, users])

  async function impersonate(targetId) {
    setBusyId(targetId); setError(null)
    try {
      const res = await fetch('/api/impersonate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_user_id: targetId }),
      })
      const j = await res.json()
      if (!j.success) {
        setError(j.error || 'Impersonation failed')
        setBusyId(null)
        return
      }
      // Hard reload — every server component must re-fetch
      // getCurrentUser with the new cookie.
      window.location.assign('/')
    } catch (e) {
      setError(e.message)
      setBusyId(null)
    }
  }

  const filtered = (users || []).filter(u => {
    if (!filter) return true
    const q = filter.toLowerCase()
    return (
      u.full_name?.toLowerCase().includes(q)
      || u.email?.toLowerCase().includes(q)
      || u.role?.toLowerCase().includes(q)
      || u.locations?.some(l => l?.toLowerCase().includes(q))
    )
  })

  if (!open) return null

  return (
    // Opens upwards: its button is at the foot of the menu.
    <div
      role="dialog"
      aria-label="View as user"
      className={clsx(menuPanelClass, 'bottom-full left-0 mb-2 flex max-h-[70vh] w-full flex-col md:w-[340px]')}
    >
      <div className="px-3 pt-2.5">
        <p className="text-lg font-bold leading-tight">View as user</p>
        <p className="text-sm text-un1t-subtle">See the CRM as they see it</p>
      </div>
      <label className="mx-3 my-2.5 flex min-h-[44px] items-center gap-2.5 rounded-md border border-un1t-muted px-3 text-un1t-subtle focus-within:border-un1t-accent green:rounded-[10px]">
        <Search size={18} aria-hidden="true" className="shrink-0" />
        <span className="sr-only">Find a person</span>
        <input
          autoFocus
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder="Name, email or role"
          className="min-w-0 flex-1 bg-transparent text-base text-un1t-text placeholder:text-un1t-subtle focus:outline-none md:text-sm md:green:text-[15px]"
        />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && <p className="p-3 text-sm text-un1t-subtle">Loading…</p>}
        {error && <p role="alert" className="p-3 text-sm text-un1t-danger">{error}</p>}
        {!loading && !error && filtered.length === 0 && (
          <p className="p-3 text-sm text-un1t-subtle">No users match.</p>
        )}
        {filtered.map(u => (
          <button
            key={u.id}
            type="button"
            onClick={() => impersonate(u.id)}
            disabled={busyId === u.id}
            className="flex min-h-[54px] w-full items-center gap-3 rounded-md px-3 py-1.5 text-left hover:bg-un1t-control disabled:opacity-50 green:rounded-[10px]"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">
                {u.full_name}
                {!u.active && <span className="font-normal text-un1t-subtle"> (inactive)</span>}
              </span>
              <span className="block truncate text-sm text-un1t-subtle">
                {u.email}
                {u.locations?.length > 0 && <> · {u.locations.join(', ')}</>}
              </span>
            </span>
            <span className="shrink-0 text-sm text-un1t-subtle">{roleLabel(u.role)}</span>
          </button>
        ))}
      </div>
      <a
        href="/settings/impersonate"
        className="flex min-h-[44px] shrink-0 items-center justify-center rounded-md text-sm font-semibold text-un1t-accent hover:bg-un1t-control green:rounded-[10px] green:text-[15px]"
      >
        See everyone
      </a>
    </div>
  )
}
