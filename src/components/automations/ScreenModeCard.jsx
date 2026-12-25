'use client'

// SCREENMODE.12 — the "Class screens" card on the automations hub. Toggle +
// config for the Hatch floor screens: which screens follow the class
// timetable, the class app's Android package, lead-in/out minutes, an optional
// class filter, and "Today's plan" — the merged windows the screens will show
// the class app, computed here from the synced timetable with the SAME planner
// the server uses. Clicking a class excludes its weekly slot (the class
// climate card's pattern). Unlike the climate cards it renders OUTSIDE the
// membership-source gate (un1t.online declares no schedule capability, yet is
// where the timetable comes from), so it gates itself on the data the page
// reads: screens exist, and a timetable is being synced.

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Field } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import { slotKey } from '@/lib/class-climate'
import { zoneCity } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import {
  SCREEN_MODE_KEY,
  DEFAULT_SCREEN_CONFIG,
  PACKAGE_NAME_RE,
  resolveScreenConfig,
  planScreenWindows,
} from '@/lib/screen-mode'
import { AUTOMATIONS } from '@/lib/automations/registry'
import { fmtClassTime } from './climate-parts'
import { CARD, CardHead, ExcludedSlots, GroupHead } from './card-parts'
import { ResultLine } from './device-parts'

const DESCRIPTION = AUTOMATIONS.find((a) => a.key === SCREEN_MODE_KEY)?.description || ''

// The route's refusal codes, in words an operator can act on. Anything not
// listed falls through as the raw code (cannot_enable is mapped in the card,
// where the matching whyNot text lives).
const ERROR_COPY = {
  unknown_device: 'One of the chosen screens is no longer at this studio. Untick it and save again.',
  bad_package_name: "That doesn't look like an Android package name (e.g. com.example.app).",
  bad_lead: 'Lead-in and lead-out must be 0–1440 minutes.',
}

export default function ScreenModeCard({ locationId, timezone, screens, hasTimetable, initialEnabled, initialConfig }) {
  const viewerZone = useViewerZone()
  const router = useRouter()
  const cfg0 = initialConfig || {}
  const [enabled, setEnabled] = useState(Boolean(initialEnabled))
  // Only screens that still exist at this studio: a box re-homed since the last
  // save would otherwise stay ticked, invisible, and make the route refuse
  // every Save with unknown_device.
  const [deviceNames, setDeviceNames] = useState(() => {
    const here = new Set((screens || []).map((s) => s.device_name))
    return Array.isArray(cfg0.device_names) ? cfg0.device_names.filter((n) => here.has(n)) : []
  })
  const [pkg, setPkg] = useState(typeof cfg0.class_app_package === 'string' ? cfg0.class_app_package : '')
  const [leadIn, setLeadIn] = useState(cfg0.lead_in_min ?? DEFAULT_SCREEN_CONFIG.lead_in_min)
  const [leadOut, setLeadOut] = useState(cfg0.lead_out_min ?? DEFAULT_SCREEN_CONFIG.lead_out_min)
  const [filterText, setFilterText] = useState(Array.isArray(cfg0.class_filter) ? cfg0.class_filter.join(', ') : '')
  const [excludedSlots, setExcludedSlots] = useState(Array.isArray(cfg0.excluded_slots) ? cfg0.excluded_slots : [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)
  const [classes, setClasses] = useState([])
  const [schedLoading, setSchedLoading] = useState(false)
  const [schedError, setSchedError] = useState(false)

  const loadSchedule = useCallback(async () => {
    if (!locationId || !hasTimetable) return
    setSchedLoading(true); setSchedError(false)
    try {
      const res = await fetch(`/api/automations/${SCREEN_MODE_KEY}/schedule?location_id=${encodeURIComponent(locationId)}`)
      const j = await res.json()
      if (res.ok && j.success !== false) setClasses(j.classes || [])
      else setSchedError(true)
    } catch { setSchedError(true) } finally { setSchedLoading(false) }
  }, [locationId, hasTimetable])

  useEffect(() => { loadSchedule() }, [loadSchedule])

  const trimmedPkg = pkg.trim()
  const pkgValid = PACKAGE_NAME_RE.test(trimmedPkg)
  const pkgError = trimmedPkg && !pkgValid ? 'Not a valid Android package name (for example com.example.classapp).' : null
  const canEnable = hasTimetable && pkgValid && deviceNames.length > 0
  const whyNot = !hasTimetable
    ? 'No class timetable is being synced for this studio'
    : !pkgValid
      ? 'Enter the class app package name to enable'
      : deviceNames.length === 0
        ? 'Pick at least one screen to enable'
        : ''

  function buildConfig() {
    return {
      device_names: deviceNames,
      class_app_package: trimmedPkg || null,
      lead_in_min: Math.max(0, Number(leadIn) || 0),
      lead_out_min: Math.max(0, Number(leadOut) || 0),
      class_filter: filterText.split(',').map((s) => s.trim()).filter(Boolean),
      excluded_slots: excludedSlots,
    }
  }

  // The preview runs the saved config shape through the same resolver the
  // server applies, so what is shown cannot drift from what is saved.
  const windows = hasTimetable
    ? planScreenWindows({ occurrences: classes, config: resolveScreenConfig(buildConfig()), zone: timezone })
    : []

  function toggleSlot(key) {
    if (!key) return
    setExcludedSlots((s) => (s.includes(key) ? s.filter((x) => x !== key) : [...s, key]))
    setSaved(false)
  }

  function toggleScreen(name) {
    setDeviceNames((names) => (names.includes(name) ? names.filter((x) => x !== name) : [...names, name]))
    setSaved(false)
  }

  async function save(nextEnabled) {
    // A card that is on must stay enableable: refuse rather than persist
    // enabled:true with no package, no screen or no timetable behind it.
    if (nextEnabled && !canEnable) { setError(whyNot); setSaved(false); return }
    setBusy(true); setError(null); setSaved(false)
    try {
      const res = await fetch(`/api/automations/${SCREEN_MODE_KEY}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, enabled: nextEnabled, config: buildConfig() }),
      })
      const j = await res.json()
      if (!res.ok || j.success === false) {
        const code = j.error || 'Save failed'
        throw new Error(code === 'cannot_enable' ? whyNot || code : (ERROR_COPY[code] || code))
      }
      setEnabled(nextEnabled); setSaved(true)
      router.refresh()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <div className={`${CARD} space-y-4`}>
      <CardHead title="Class screens" description={DESCRIPTION} on={enabled} onToggle={() => save(!enabled)}
        disabled={busy || (!enabled && !canEnable)} reason={!enabled && !canEnable ? whyNot : null} />

      <div className="grid gap-x-10 gap-y-5 border-t border-un1t-border pt-4 xl:grid-cols-2">
        {/* Config */}
        <div className="min-w-0 space-y-4">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-un1t-text">Which screens follow the timetable</legend>
            <div className="flex flex-wrap gap-2">
              {screens.map((s) => (
                <label key={s.device_name} className={`${chipClasses(false)} cursor-pointer`}>
                  <input type="checkbox" className="h-4 w-4 accent-un1t-accent" checked={deviceNames.includes(s.device_name)} onChange={() => toggleScreen(s.device_name)} />
                  {s.label || s.device_name}
                </label>
              ))}
            </div>
          </fieldset>

          <Field
            id="screen-mode-package"
            label="Class app package"
            hint="The Android package name of the class app on the screens, for example com.example.classapp."
            error={pkgError || undefined}
          >
            {(props) => (
              <input
                {...props}
                type="text"
                value={pkg}
                onChange={(e) => { setPkg(e.target.value); setSaved(false) }}
                placeholder="com.example.classapp"
                className={`${INPUT} w-full`}
              />
            )}
          </Field>

          <div className="grid grid-cols-2 items-end gap-3">
            <label className="block min-w-0 text-sm font-medium text-un1t-text">
              Show class app (min before)
              <input type="number" min="0" value={leadIn} onChange={(e) => { setLeadIn(e.target.value); setSaved(false) }} className={`${INPUT} mt-1 w-full`} />
            </label>
            <label className="block min-w-0 text-sm font-medium text-un1t-text">
              Keep it (min after)
              <input type="number" min="0" value={leadOut} onChange={(e) => { setLeadOut(e.target.value); setSaved(false) }} className={`${INPUT} mt-1 w-full`} />
            </label>
          </div>

          <label className="block text-sm font-medium text-un1t-text">
            Only these classes (optional)
            <input type="text" value={filterText} onChange={(e) => { setFilterText(e.target.value); setSaved(false) }}
              placeholder="e.g. Strength, Conditioning" className={`${INPUT} mt-1 w-full`} />
            <span className="mt-1 block font-normal text-un1t-subtle">Separate names with commas. Leave blank for all.</span>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" className="max-md:h-11" onClick={() => save(enabled)} loading={busy} disabled={busy}>Save settings</Button>
            {saved && <ResultLine role="status">Saved ✓</ResultLine>}
          </div>
          {error && <ResultLine tone="error" role="alert">{error}</ResultLine>}
        </div>

        {/* Today's plan: the merged windows the screens show the class app */}
        <div className="min-w-0 space-y-2">
          <GroupHead title="Today's plan" onRefresh={hasTimetable ? loadSchedule : null} refreshing={schedLoading} />

          {!hasTimetable ? (
            <p className="text-sm text-un1t-subtle">No class timetable is being synced for this studio.</p>
          ) : (
            <>
              <p className="text-sm text-un1t-subtle">
                The class app shows on the screens in these windows, marketing content the rest of the time. Press a class to leave its weekly time slot out. Times in {zoneCity(timezone)}.
              </p>
              <ExcludedSlots slots={excludedSlots} onToggle={toggleSlot} />
              {schedError && <ResultLine tone="error" role="alert">Couldn&apos;t load the schedule. Reload to try again.</ResultLine>}
              {windows.length === 0 && !schedLoading && !schedError && (
                <p className="text-sm text-un1t-subtle">No class windows in the synced schedule.</p>
              )}
              {windows.length > 0 && (
                <ul className="max-h-72 divide-y divide-un1t-border overflow-y-auto border-y border-un1t-border">
                  {windows.map((w) => (
                    <li key={w.from} data-testid="plan-window" className="px-1 py-2">
                      <p className="text-sm tabular-nums text-un1t-subtle">
                        {fmtClassTime(w.from, timezone, viewerZone)} → {fmtClassTime(w.until, timezone, viewerZone)}
                      </p>
                      <div className="flex flex-wrap gap-x-4">
                        {w.classes.map((c) => (
                          <button key={c.id} type="button" onClick={() => toggleSlot(slotKey(c.starts_at, timezone))}
                            title="Press to leave this weekly time slot out"
                            className="min-h-[44px] text-sm font-medium text-un1t-text underline-offset-4 hover:underline md:min-h-[28px]">
                            {c.name || 'Class'}
                          </button>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-sm text-un1t-subtle">Changes apply when you save.</p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
