'use client'

import { useState } from 'react'
import { Button } from '@/components/ui'
import FormSection from '../FormSection'
import { ON_CARD } from './parts'

// SAAS-4 (mig 417) — Organisation Admin grants card. Master-only (the
// parent gates rendering on callerIsMaster). One checkbox per active
// organisation; Save PUTs the desired-state list to
// /api/staff/[id]/org-admin, which diffs grants/revokes server-side.
// Separate from the main form save on purpose: the grant is a
// tenant-shaping act like the master flag, and keeping it off the
// profile payload means an unrelated profile edit can never
// accidentally rewrite org grants.
export default function OrgAdminCard({ staffId, organizations, initialOrgIds, loadFailed = false }) {
  const [selected, setSelected] = useState(() => new Set(initialOrgIds))
  const [saved, setSaved] = useState(() => new Set(initialOrgIds))
  const [state, setState] = useState('idle')   // 'idle' | 'saving' | 'error'
  const [error, setError] = useState(null)

  const dirty = selected.size !== saved.size || [...selected].some(id => !saved.has(id))

  function toggle(orgId) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(orgId)) next.delete(orgId)
      else next.add(orgId)
      return next
    })
  }

  async function save() {
    setState('saving')
    setError(null)
    try {
      const res = await fetch(`/api/staff/${staffId}/org-admin`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_ids: [...selected] }),
      })
      const data = await res.json()
      if (!res.ok || data.success === false) {
        throw new Error(data.error || `Save failed (${res.status})`)
      }
      setSaved(new Set(selected))
      setState('idle')
    } catch (e) {
      setState('error')
      setError(e.message || 'Save failed')
    }
  }

  // Saving replaces the whole list, so ticks that could not be read must not
  // be offered: an empty list would take every organisation away.
  if (loadFailed) {
    return (
      <FormSection title="Organisation Admin">
        <p role="alert" className="rounded-lg bg-tone-rose px-3 py-2 text-sm text-tone-rose-ink">
          Couldn&apos;t load which organisations this person runs, so they cannot be changed here. Reload to try again.
        </p>
      </FormSection>
    )
  }

  return (
    <FormSection
      title="Organisation Admin"
      hint="Acts as owner at every studio in the ticked organisations, including studios added later, without being added to each one below. A studio they are added to keeps its own role. Only a master can give this, and it saves on its own button here."
    >
      <div className="divide-y divide-un1t-border border-y border-un1t-border">
        {organizations.map(org => (
          <label key={org.id} className="flex min-h-[44px] cursor-pointer flex-wrap items-center gap-x-2.5 py-2 text-sm text-un1t-text">
            <input
              type="checkbox"
              checked={selected.has(org.id)}
              onChange={() => toggle(org.id)}
              className="h-5 w-5 shrink-0 accent-un1t-accent"
            />
            <span className="font-medium">{org.name}</span>
            <span className="text-un1t-subtle">{org.slug}</span>
          </label>
        ))}
      </div>

      {error && <p role="alert" className="text-sm font-medium text-un1t-danger">{error}</p>}

      {dirty && (
        <Button size="sm" variant="secondary" className={ON_CARD} loading={state === 'saving'} onClick={save}>
          {state === 'saving' ? 'Saving…' : 'Save organisation grants'}
        </Button>
      )}
    </FormSection>
  )
}
