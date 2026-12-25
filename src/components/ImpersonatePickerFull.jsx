'use client'

// Full picker used on the dedicated /settings/impersonate page.
// Server-rendered users list (no fetch needed). Adds a reason
// field that's saved on the audit row.

import { useState, useMemo } from 'react'
import { Search } from 'lucide-react'
import { Button, Field, Tag } from '@/components/ui'
import { chipClasses, INPUT } from './field-classes'
import NoteStrip from './NoteStrip'

const ROLE_LABELS = { master: 'Master', owner: 'Owner', manager: 'Manager', head_coach: 'Head Coach', staff: 'Staff' }

const ROLE_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'master', label: 'Master' },
  { key: 'owner', label: 'Owner' },
  { key: 'manager', label: 'Manager' },
  { key: 'head_coach', label: 'Head Coach' },
  { key: 'staff', label: 'Staff' },
]

export default function ImpersonatePickerFull({ users }) {
  const [filter, setFilter] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [showInactive, setShowInactive] = useState(false)
  const [reason, setReason] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)

  const filtered = useMemo(() => {
    return (users || []).filter(u => {
      if (!showInactive && !u.active) return false
      if (roleFilter !== 'all' && u.role !== roleFilter) return false
      if (!filter) return true
      const q = filter.toLowerCase()
      return (
        u.full_name?.toLowerCase().includes(q)
        || u.email?.toLowerCase().includes(q)
        || u.locations?.some(l => l?.toLowerCase().includes(q))
      )
    })
  }, [users, filter, roleFilter, showInactive])

  async function impersonate(targetId) {
    setBusyId(targetId); setError(null)
    try {
      const res = await fetch('/api/impersonate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_user_id: targetId, reason: reason || null }),
      })
      const j = await res.json()
      if (!j.success) {
        setError(j.error || 'Impersonation failed')
        setBusyId(null)
        return
      }
      window.location.assign('/')
    } catch (e) {
      setError(e.message)
      setBusyId(null)
    }
  }

  return (
    <div>
      <div className="mb-5 space-y-4">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-un1t-subtle" aria-hidden="true" />
          <input
            type="text"
            value={filter}
            onChange={e => setFilter(e.target.value)}
            aria-label="Search people"
            placeholder="Search name / email / location…"
            className={`w-full !pl-9 ${INPUT}`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div role="group" aria-label="Role" className="flex flex-wrap gap-2">
            {ROLE_FILTERS.map(r => (
              <button
                key={r.key}
                type="button"
                aria-pressed={roleFilter === r.key}
                onClick={() => setRoleFilter(r.key)}
                className={chipClasses(roleFilter === r.key)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-un1t-text md:min-h-[34px]">
            <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} className="h-5 w-5 accent-un1t-accent" />
            Show inactive
          </label>
        </div>
        <Field id="view-as-reason" label="Reason (optional, saved to audit log)">
          {(p) => (
            <input
              {...p}
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="e.g. Investigating Sarah&rsquo;s schedule access bug"
              className={`w-full ${INPUT}`}
            />
          )}
        </Field>
        {error && <NoteStrip>{error}</NoteStrip>}
      </div>

      {filtered.length === 0 ? (
        <p className="border-y border-un1t-border py-8 text-center text-sm text-un1t-subtle">No users match.</p>
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {filtered.map(u => (
            <li key={u.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="break-words font-medium text-un1t-text green:text-[15px]">{u.full_name}</span>
                  <Tag>{ROLE_LABELS[u.role] || u.role}</Tag>
                  {!u.active && <Tag tone="rose">Inactive</Tag>}
                </p>
                <p className="mt-0.5 break-words text-un1t-subtle">
                  {u.email}
                  {u.locations?.length > 0 && <> · {u.locations.join(', ')}</>}
                </p>
              </div>
              <Button
                size="sm" variant="secondary" className="shrink-0 max-md:min-h-[44px]"
                loading={busyId === u.id} aria-label={`View as ${u.full_name}`} onClick={() => impersonate(u.id)}
              >
                {busyId === u.id ? 'Switching…' : 'View as'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
