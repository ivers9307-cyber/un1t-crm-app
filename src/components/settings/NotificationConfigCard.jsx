'use client'

// NOTIF.3 — per-location push-notification config editor.
//
// Edits locations.notification_config (mig 170). Surface design:
//
//   - One sub-card per configurable category (currently tasks +
//     bookings — driven by CONFIGURABLE_CATEGORIES so adding a new
//     configurable category in the registry auto-shows up here).
//   - Lead times rendered as a list of chips (e.g. "1h", "1d") with
//     an X to remove + an "Add lead time" picker (presets: 15m, 30m,
//     1h, 2h, 4h, 1d, 2d, 1w; plus a "custom" input).
//   - Booking notify_roles as a checkbox row (owner / manager /
//     head_coach / staff).
//   - Per-card save (PUT only that slice). Cancel reverts to last-
//     saved.
//
// Reads + writes via /api/locations/[id]/notification-config.
// Validation mirrors the server's validateConfig so feedback is
// instant; the server is still the authority.

import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT } from '@/components/field-classes'
import { HINT, ON_CARD } from '@/components/staff-form/parts'
import { Problem, SettingSection } from '@/components/location-settings/parts'
import { NO_ANSWER, useSavedFlash, useStored } from '@/components/location-settings/save'
import {
  CONFIGURABLE_CATEGORIES,
} from '@/lib/notifications-registry'
import {
  validateConfig, formatLeadTime, VALID_NOTIFY_ROLES,
  LEAD_TIME_MIN_MINUTES, LEAD_TIME_MAX_MINUTES,
} from '@/lib/notification-config'

const LEAD_PRESETS_MIN = [15, 30, 60, 120, 240, 1440, 2880, 10080]
const ROLE_LABELS = {
  owner: 'Owner',
  manager: 'Manager',
  head_coach: 'Head coach',
  reception: 'Reception',
  staff: 'Staff (all on-shift)',
}

export default function NotificationConfigCard({ locationId }) {
  const [effective, setEffective] = useState(null)
  // Working draft. Shape mirrors `effective` so each category's
  // sub-card can mutate its own slice without touching siblings.
  const [draft, setDraft] = useState(null)
  // MAILFIX-BRANDGATE.2 — the SERVER decides, and it decides against the
  // location being edited. This used to key off the caller's ACTIVE-location
  // role, which is exactly what the route stopped trusting: an owner at
  // Stillorgan who is plain staff at Hatch got an enabled editor here and a
  // 403 on Save. Same rule as the sibling cards on this page.
  const [editable, setEditable] = useState(false)

  const [state, reload, reason] = useStored(`/api/locations/${locationId}/notification-config`, (data) => {
    setEffective(data.effective)
    setDraft(deepClone(data.effective))
    setEditable(!!data.can_edit)
  })

  if (state !== 'ready' || !effective || !draft) {
    return <SettingSection title="Push notifications" state={state} what="the notification settings" onRetry={reload} reason={reason} />
  }

  return (
    <div className="space-y-5">
      {CONFIGURABLE_CATEGORIES.map(meta => (
        <CategoryEditor
          key={meta.category}
          meta={meta}
          slice={draft.categories[meta.category]}
          savedSlice={effective.categories[meta.category]}
          editable={editable}
          locationId={locationId}
          onSaved={(newSlice) => {
            setEffective(prev => ({
              ...prev,
              categories: { ...prev.categories, [meta.category]: newSlice },
            }))
            setDraft(prev => ({
              ...prev,
              categories: { ...prev.categories, [meta.category]: deepClone(newSlice) },
            }))
          }}
          onChange={(newSlice) => {
            setDraft(prev => ({
              ...prev,
              categories: { ...prev.categories, [meta.category]: newSlice },
            }))
          }}
        />
      ))}
      {!editable && (
        <p className={HINT}>You can look at these. Only owners and masters can change them.</p>
      )}
    </div>
  )
}

function CategoryEditor({ meta, slice, savedSlice, editable, locationId, onChange, onSaved }) {
  const [saving, setSaving] = useState(false)
  const [saved, flashSaved] = useSavedFlash()
  const [err, setErr] = useState(null)

  const dirty = JSON.stringify(slice) !== JSON.stringify(savedSlice)
  const validation = validateConfig({
    categories: { [meta.category]: slice },
  })
  const sliceErrors = !validation.ok
    ? Object.entries(validation.errors).filter(([k]) => k.startsWith(`categories.${meta.category}`))
    : []

  async function save() {
    setErr(null); setSaving(true)
    try {
      // PUT just this slice — the server merges with whatever's
      // already stored (since validate(null) returns null = use
      // defaults, sending just one category's slice does NOT wipe
      // the other categories' stored config, because we're not
      // sending them in the body — actually we ARE wiping, the
      // server stores the full payload. So include all current
      // draft categories on save).
      //
      // Pull the full effective state from the parent and include
      // every category that has a configured slice. This is the
      // simplest correct semantics.
      const body = await buildFullPutBody(locationId, meta.category, slice)
      const res = await fetch(`/api/locations/${locationId}/notification-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await res.json()
      if (!res.ok || !j.success) {
        setErr(j.error || `HTTP ${res.status}`)
        return
      }
      onSaved(j.data.effective.categories[meta.category])
      flashSaved()
    } catch (e) {
      setErr(e instanceof StoredUnread ? e.message : NO_ANSWER)
    } finally {
      setSaving(false)
    }
  }

  function cancel() {
    onChange(deepClone(savedSlice))
    setErr(null)
  }

  return (
    <SettingSection title={meta.label} hint={meta.description}>
      {meta.configurable.leadTimes && (
        <div role="group" aria-label={`${meta.label}: lead times`} className="space-y-2">
          <p className="text-sm font-medium text-un1t-text green:text-[15px]">Lead times</p>
          <LeadTimeEditor
            values={slice.lead_times_minutes || []}
            editable={editable}
            onChange={(next) => onChange({ ...slice, lead_times_minutes: next })}
          />
        </div>
      )}

      {meta.configurable.roles && (
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-un1t-text green:text-[15px]">Notify these roles</legend>
          <RoleEditor
            values={slice.notify_roles || []}
            editable={editable}
            onChange={(next) => onChange({ ...slice, notify_roles: next })}
          />
        </fieldset>
      )}

      {sliceErrors.map(([k, v]) => <Problem key={k}>{v}</Problem>)}
      {err && <NoteStrip>{err}</NoteStrip>}

      {editable && dirty && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" className="max-md:min-h-[44px]" onClick={save} loading={saving} disabled={sliceErrors.length > 0}>Save</Button>
          <Button type="button" variant="secondary" className={ON_CARD} onClick={cancel} disabled={saving}>Cancel</Button>
        </div>
      )}
      {saved && <p role="status" className="text-sm font-medium text-tone-mint-ink">Saved</p>}
    </SettingSection>
  )
}

function LeadTimeEditor({ values, editable, onChange }) {
  const [customMin, setCustomMin] = useState('')
  function remove(idx) {
    onChange(values.filter((_, i) => i !== idx))
  }
  function add(min) {
    const next = [...values, min].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b)
    onChange(next)
  }
  function addCustom() {
    const n = Number(customMin)
    if (!Number.isInteger(n) || n < LEAD_TIME_MIN_MINUTES || n > LEAD_TIME_MAX_MINUTES) return
    add(n)
    setCustomMin('')
  }
  const presets = LEAD_PRESETS_MIN.filter(p => !values.includes(p))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {values.length === 0 && <span className={HINT}>No reminders are set.</span>}
        {values.map((v, i) => (
          <span
            key={`${v}-${i}`}
            className={`inline-flex min-h-[34px] items-center rounded-full bg-un1t-selected pl-3 text-sm font-medium text-un1t-text ${editable ? '' : 'pr-3'}`}
          >
            {formatLeadTime(v)}
            {editable && (
              <button
                type="button"
                onClick={() => remove(i)}
                className="grid h-[34px] w-9 place-items-center rounded-full text-un1t-subtle hover:text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent max-md:h-11 max-md:w-11"
                aria-label={`Remove ${formatLeadTime(v)}`}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </span>
        ))}
      </div>
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          {presets.map(p => (
            <Button key={p} type="button" variant="secondary" size="sm" icon={Plus} className={ON_CARD} onClick={() => add(p)}>
              {formatLeadTime(p)}
            </Button>
          ))}
          <span className="inline-flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 text-sm text-un1t-subtle">
              or minutes:
              <input
                type="number"
                min={LEAD_TIME_MIN_MINUTES}
                max={LEAD_TIME_MAX_MINUTES}
                value={customMin}
                onChange={(e) => setCustomMin(e.target.value)}
                placeholder="e.g. 45"
                className={`${INPUT} w-24`}
              />
            </label>
            <Button type="button" variant="secondary" size="sm" className={ON_CARD} onClick={addCustom} disabled={!customMin}>Add</Button>
          </span>
        </div>
      )}
    </div>
  )
}

function RoleEditor({ values, editable, onChange }) {
  function toggle(role) {
    onChange(values.includes(role) ? values.filter(r => r !== role) : [...values, role])
  }
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1">
      {VALID_NOTIFY_ROLES.map(role => (
        <label key={role} className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-un1t-text md:min-h-[32px]">
          <input
            type="checkbox"
            checked={values.includes(role)}
            onChange={() => toggle(role)}
            disabled={!editable}
            className="h-4 w-4 accent-un1t-accent"
          />
          {ROLE_LABELS[role] || role}
        </label>
      ))}
    </div>
  )
}

// Build the PUT body that preserves all categories' current state
// (so saving Tasks doesn't wipe Bookings). The endpoint replaces
// the whole notification_config row each PUT — sending less = the
// missing categories drop to defaults next read. So if what is stored cannot be
// read, nothing is saved.
class StoredUnread extends Error {}

async function buildFullPutBody(locationId, changedCategory, changedSlice) {
  const j = await fetch(`/api/locations/${locationId}/notification-config`).then((res) => res.json()).catch(() => null)
  if (!j?.success) throw new StoredUnread('Not saved: the other notification settings of this studio could not be read. Everything you changed is still here. Try again in a minute.')
  const stored = j?.data?.stored?.categories || {}
  const next = {
    categories: {
      ...stored,
      [changedCategory]: changedSlice,
    },
  }
  return next
}

function deepClone(o) { return JSON.parse(JSON.stringify(o)) }
