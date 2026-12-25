'use client'

// PERM-AUDIT.2 — operator-editable role permission templates.
//
// Edits what each ROLE grants at this location (mig 364). The
// resolver reads the template between the per-user override and the
// code default, so:
//   • flipping a toggle here changes every user of that role at this
//     location who has no explicit per-user override for that key;
//   • per-user overrides in StaffForm still win;
//   • a key left at its default keeps inheriting future code-default
//     changes (the server stores only the sparse diff).
//
// RECEPTION.2 (mig 367): the Staff role additionally splits by
// employment type — an "All staff" base template plus FTE /
// Contractor / Casual variants that layer on top of it for users
// whose profiles.employment_type matches. Variant toggles show the
// full effective state (code defaults + base + variant) and
// "Changed" marks keys that differ from what the variant inherits.
//
// Access mirrors the PUT route: master or owner at this location.
// 'master' has no tab — the resolver short-circuits master, so a
// master template could never take effect.

import { useCallback, useEffect, useState } from 'react'
import { Button, Loading, Tag } from '@/components/ui'
import {
  WEB_PERMISSIONS,
  MOBILE_PERMISSIONS,
  permissionOfferedToRole,
  hydratePermissions,
} from '@shared/permissions'
import AcDeviceAllowlistPicker from './AcDeviceAllowlistPicker'
import FormSection from './FormSection'
import NoteStrip from './NoteStrip'
import { chipClasses } from './field-classes'
import { FormGroup } from './staff-form/FormMenu'
import { HINT, SwitchRow } from './staff-form/parts'
import { LoadFailed } from './location-settings/parts'
import { NO_ANSWER } from './location-settings/save'

const ROLE_TABS = [
  { key: 'owner', label: 'Owner' },
  { key: 'manager', label: 'Manager' },
  { key: 'head_coach', label: 'Head coach' },
  { key: 'staff', label: 'Staff' },
  { key: 'reception', label: 'Reception' },
]

// Employment-type variants (RECEPTION.2). Shown for the staff role
// only — the other roles are single-template. 'all' is the base.
const SEGMENTS = [
  { key: 'all', label: 'All staff' },
  { key: 'fte', label: 'FTE' },
  { key: 'contractor', label: 'Contractor' },
  { key: 'casual', label: 'Casual' },
]
const SEGMENTED_ROLES = ['staff']

/** The switches of one group, side by side where there is room. */
function SwitchGrid({ items, value, inherited, where, busy, onSet }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-x-8 [&>*]:border-t [&>*]:border-un1t-border">
      {items.map((p) => (
        <SwitchRow
          key={p.key}
          label={p.label}
          name={where ? `${p.label} (${where})` : undefined}
          hint={p.hint}
          tag={value?.[p.key] !== inherited?.[p.key] && <Tag tone="plum" title="Changed from what this role inherits by default">Changed</Tag>}
          checked={value?.[p.key] === true}
          disabled={busy}
          onChange={(next) => onSet(p.key, next)}
        />
      ))}
    </div>
  )
}

export default function RolePermissions({ locationId }) {
  const [activeRole, setActiveRole] = useState('staff')
  const [activeSegment, setActiveSegment] = useState('all')
  // Server truth from GET: { [role]: { template, effective, variants } }
  const [data, setData] = useState(null)
  // Local edits, keyed `${role}|${segment}` → full effective blob.
  const [edits, setEdits] = useState({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [loadProblem, setLoadProblem] = useState(null) // null, or { reason }
  const [savedAt, setSavedAt] = useState(null)

  const load = useCallback(async () => {
    const res = await fetch(`/api/locations/${locationId}/role-permissions`)
    const json = await res.json()
    if (!json.success) throw new Error(json.error || 'Failed to load role permissions')
    setData(json.data)
  }, [locationId])

  // Until this loads there is nothing to show and nothing to save.
  const firstLoad = useCallback(async () => {
    try {
      await load()
      setLoadProblem(null)
    } catch (e) {
      setLoadProblem({ reason: e instanceof TypeError || e instanceof SyntaxError ? null : e.message })
    }
  }, [load])
  useEffect(() => { firstLoad() }, [firstLoad])

  // Non-segmented roles always edit the 'all' slice.
  const segment = SEGMENTED_ROLES.includes(activeRole) ? activeSegment : 'all'
  const editKey = `${activeRole}|${segment}`

  // What this slice inherits BEFORE its own stored diffs — the
  // baseline for the "Changed" tags and the reset affordance.
  // 'all' inherits the code defaults; a variant inherits code
  // defaults + the role's saved 'all' template.
  const baseline = segment === 'all'
    ? hydratePermissions(null, activeRole)
    : hydratePermissions(null, activeRole, data?.[activeRole]?.template || null)

  const serverBlob = segment === 'all'
    ? data?.[activeRole]?.effective
    : data?.[activeRole]?.variants?.[segment]?.effective
  const blob = edits[editKey] || serverBlob

  const [acEdits, setAcEdits] = useState({})
  const serverAc = segment === 'all'
    ? (data?.[activeRole]?.ac_device_ids ?? null)
    : (data?.[activeRole]?.variants?.[segment]?.ac_device_ids ?? null)
  const currentAc = (editKey in acEdits) ? acEdits[editKey] : serverAc
  function setAc(next) {
    setAcEdits((prev) => ({ ...prev, [editKey]: next }))
    setSavedAt(null)
  }

  // APPROVALS-PERCAT.1 — approvals_inbox is location-gate-only (edited in
  // Location Features, not here); the six per-category grants render in
  // their own "Approvals" group below.
  const webItems = WEB_PERMISSIONS.filter((p) => !p.locationGateOnly && p.group !== 'approvals')
  const approvalItems = WEB_PERMISSIONS.filter((p) => p.group === 'approvals')
  const mobileItems = MOBILE_PERMISSIONS.filter((p) => !p.isNotify)
  const notifyItems = MOBILE_PERMISSIONS.filter((p) => p.isNotify && permissionOfferedToRole(p, activeRole))

  function setKey(key, mobile, value) {
    const cur = blob
    const next = mobile
      ? { ...cur, mobile: { ...cur.mobile, [key]: value } }
      : { ...cur, [key]: value }
    setEdits((prev) => ({ ...prev, [editKey]: next }))
    setSavedAt(null)
  }

  async function save() {
    setSaving(true); setError(null)
    let stored = false
    try {
      const res = await fetch(`/api/locations/${locationId}/role-permissions`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: activeRole, employment_type: segment, permissions: blob, ac_device_ids: currentAc }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Save failed')
      stored = true
      // Re-fetch the whole map: saving the 'all' base shifts what
      // every variant inherits, so a local patch isn't enough.
      await load()
      setEdits((prev) => {
        const next = { ...prev }
        delete next[editKey]
        return next
      })
      setAcEdits((prev) => {
        const next = { ...prev }
        delete next[editKey]
        return next
      })
      setSavedAt(Date.now())
    } catch (e) {
      if (stored) setError('Saved, but the permissions could not be read back. Reload the page before you change anything else.')
      else setError(e instanceof TypeError ? NO_ANSWER : e.message)
    } finally {
      setSaving(false)
    }
  }

  function resetToBaseline() {
    setEdits((prev) => ({ ...prev, [editKey]: baseline }))
    setSavedAt(null)
  }

  if (!blob) {
    return (
      <FormSection title="Role permissions">
        {loadProblem
          ? <LoadFailed what="the role permissions" onRetry={firstLoad} reason={loadProblem.reason} />
          : <Loading inline size="sm" label="Loading role permissions…" className="text-un1t-subtle" />}
      </FormSection>
    )
  }

  const dirty = !!edits[editKey] || (editKey in acEdits)
  const changedCount =
    webItems.filter((p) => blob[p.key] !== baseline[p.key]).length +
    approvalItems.filter((p) => blob[p.key] !== baseline[p.key]).length +
    MOBILE_PERMISSIONS.filter((p) => blob.mobile?.[p.key] !== baseline.mobile?.[p.key]).length

  const roleLabel = ROLE_TABS.find((t) => t.key === activeRole)?.label
  const segmentLabel = SEGMENTS.find((s) => s.key === segment)?.label

  const unsaved = (role) => [...Object.keys(edits), ...Object.keys(acEdits)].some((k) => k.startsWith(`${role}|`))
  const setWeb = (key, next) => setKey(key, false, next)
  const setMobile = (key, next) => setKey(key, true, next)

  return (
    <div className="space-y-6">
      <FormSection title="Role permissions">
        <div role="group" aria-label="Role" className="flex flex-wrap gap-2">
          {ROLE_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={activeRole === t.key}
              onClick={() => { setActiveRole(t.key); setSavedAt(null) }}
              className={chipClasses(activeRole === t.key)}
            >
              {t.label}{unsaved(t.key) ? ' (not saved)' : ''}
            </button>
          ))}
        </div>

        {SEGMENTED_ROLES.includes(activeRole) && (
          <div role="group" aria-label="Employment type" className="flex flex-wrap gap-2 border-t border-un1t-border pt-4">
            {SEGMENTS.map((s) => (
              <button
                key={s.key}
                type="button"
                aria-pressed={activeSegment === s.key}
                onClick={() => { setActiveSegment(s.key); setSavedAt(null) }}
                className={chipClasses(activeSegment === s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}

        <p className={`max-w-prose ${HINT}`}>
          {segment === 'all' ? (
            <>These are the defaults every <span className="font-medium text-un1t-text">{roleLabel?.toLowerCase()}</span> at
            this studio starts with. What is set on one person&apos;s own page still wins.</>
          ) : (
            <>These apply to <span className="font-medium text-un1t-text">{segmentLabel === 'FTE' ? 'FTE' : segmentLabel?.toLowerCase()}</span> staff only, on
            top of the All staff defaults. What is set on one person&apos;s own page still wins.</>
          )}{' '}
          Anything not marked &ldquo;Changed&rdquo; keeps following future updates by itself.
          {changedCount > 0 && <> {changedCount} changed here.</>}
        </p>
      </FormSection>

      <FormGroup id="role-web" label="Web features">
        <FormSection title="Web features">
          <SwitchGrid items={webItems} value={blob} inherited={baseline} busy={saving} onSet={setWeb} />
        </FormSection>
      </FormGroup>

      <FormGroup id="role-approvals" label="Approvals">
        <FormSection title="Approvals">
          <SwitchGrid items={approvalItems} value={blob} inherited={baseline} where="approvals" busy={saving} onSet={setWeb} />
        </FormSection>
      </FormGroup>

      <FormGroup id="role-ac" label="AC devices">
        <FormSection
          title="AC devices"
          hint="The AC units this role controls at this studio, to start with. It only counts when Studio Management is on for the role. One person's own page can say otherwise."
        >
          <AcDeviceAllowlistPicker
            locationId={locationId}
            locationName=""
            value={currentAc}
            inheritLabel="Inherit code default"
            onChange={setAc}
          />
        </FormSection>
      </FormGroup>

      <FormGroup id="role-mobile" label="Mobile features">
        <FormSection title="Mobile features">
          <SwitchGrid items={mobileItems} value={blob.mobile} inherited={baseline.mobile} where="mobile" busy={saving} onSet={setMobile} />
        </FormSection>
      </FormGroup>

      <FormGroup id="role-notifications" label="Notification defaults">
        <FormSection
          title="Notification defaults"
          hint="The push notifications people start with, for new users and anyone whose choices were never changed. Each person can still be set on their own page."
        >
          <SwitchGrid items={notifyItems} value={blob.mobile} inherited={baseline.mobile} where="notification" busy={saving} onSet={setMobile} />
        </FormSection>
      </FormGroup>

      <div className="sticky bottom-0 z-10 space-y-3 border-t border-un1t-border bg-un1t-bg py-3">
        {error && <NoteStrip>{error}</NoteStrip>}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={save} loading={saving} disabled={!dirty} className="max-md:min-h-[44px] max-md:w-full">
            {`Save ${segment === 'all' ? roleLabel : `${segmentLabel} staff`} permissions`}
          </Button>
          <Button type="button" variant="secondary" onClick={resetToBaseline} disabled={saving} className="max-md:min-h-[44px] max-md:w-full">
            Reset to inherited defaults
          </Button>
          {savedAt && !dirty && <span role="status" className="text-sm font-medium text-tone-mint-ink">Saved</span>}
        </div>
      </div>
    </div>
  )
}
