'use client'

// BATHROOM-CLIMATE.2 — the dedicated card for the bathroom-climate
// automation. Same skeleton as ClassClimateCard (schedule spine,
// click-to-exclude weekly slots, run-now/test affordances) but the
// timing semantics differ: on at class start + delay, off on a timer.
// Kept as a sibling rather than a parameterised mega-card so each
// card's timing model stays readable on its own. All config lives in
// location_automations.config for key bathroom_climate.

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Button } from '@/components/ui'
import { INPUT, TEXT_LINK, chipClasses } from '@/components/field-classes'
import { CARD, CardHead, GroupHead } from './card-parts'
import { ResultLine } from './device-parts'
import { ClimateActivity, ClimateSchedule, ClimateTests } from './climate-parts'

export { fmtClassTime } from './climate-parts'

const KEY = 'bathroom_climate'

// TZ.10 — `timezone` is the location's zone. The excluded-slot keys this card
// writes ("Thu 06:00") are that studio's wall clock, and the runner matches
// them in the same zone, so the two must agree.
export default function BathroomClimateCard({ locationId, timezone, glofoxConnected, glofoxUnknown = false, devices, devicesUnread = false, initialEnabled, initialConfig }) {
  const router = useRouter()
  const cfg0 = initialConfig || {}
  const [enabled, setEnabled] = useState(Boolean(initialEnabled))
  const [deviceIds, setDeviceIds] = useState(Array.isArray(cfg0.device_ids) ? cfg0.device_ids : [])
  const [delayMin, setDelayMin] = useState(cfg0.delay_after_start_min ?? 45)
  const [durationMin, setDurationMin] = useState(cfg0.run_duration_min ?? 30)
  const [filterText, setFilterText] = useState(Array.isArray(cfg0.class_filter) ? cfg0.class_filter.join(', ') : '')
  const [excludedSlots, setExcludedSlots] = useState(Array.isArray(cfg0.excluded_slots) ? cfg0.excluded_slots : [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)
  const [run, setRun] = useState(null)
  const [schedule, setSchedule] = useState([])
  const [schedLoading, setSchedLoading] = useState(false)
  const [schedFailed, setSchedFailed] = useState(false)

  const loadSchedule = useCallback(async () => {
    if (!locationId) return
    setSchedLoading(true); setSchedFailed(false)
    try {
      const res = await fetch(`/api/automations/${KEY}/schedule?location_id=${encodeURIComponent(locationId)}`)
      const j = await res.json()
      if (res.ok && j.success !== false) setSchedule(j.classes || [])
      else setSchedFailed(true)
    } catch { setSchedFailed(true) } finally { setSchedLoading(false) }
  }, [locationId])

  useEffect(() => { loadSchedule() }, [loadSchedule])

  const [history, setHistory] = useState([])
  const [histLoading, setHistLoading] = useState(false)
  const [histFailed, setHistFailed] = useState(false)
  const loadHistory = useCallback(async () => {
    if (!locationId) return
    setHistLoading(true); setHistFailed(false)
    try {
      const res = await fetch(`/api/automations/${KEY}/history?location_id=${encodeURIComponent(locationId)}`)
      const j = await res.json()
      if (res.ok && j.success !== false) setHistory(j.items || [])
      else setHistFailed(true)
    } catch { setHistFailed(true) } finally { setHistLoading(false) }
  }, [locationId])
  useEffect(() => { loadHistory() }, [loadHistory])

  const enabledDevices = (devices || []).filter((d) => d.enabled)
  const hasDevices = enabledDevices.length > 0
  const canEnable = glofoxConnected && hasDevices && deviceIds.length > 0

  const filters = filterText.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  const classMatches = (name) => filters.length === 0 || filters.some((f) => String(name || '').toLowerCase().includes(f))

  function toggleSlot(key) {
    if (!key) return
    setExcludedSlots((s) => (s.includes(key) ? s.filter((x) => x !== key) : [...s, key]))
    setSaved(false)
  }

  function buildConfig() {
    return {
      device_ids: deviceIds,
      delay_after_start_min: Math.max(0, Number(delayMin) || 0),
      run_duration_min: Math.max(1, Number(durationMin) || 0),
      class_filter: filterText.split(',').map((s) => s.trim()).filter(Boolean),
      excluded_slots: excludedSlots,
    }
  }

  async function save(nextEnabled) {
    setBusy(true); setError(null); setSaved(false)
    try {
      const res = await fetch(`/api/automations/${KEY}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, enabled: nextEnabled, config: buildConfig() }),
      })
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Save failed')
      setEnabled(nextEnabled); setSaved(true)
      router.refresh()
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  function toggleDevice(id) {
    setDeviceIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))
  }

  async function runNow(dryRun) {
    setRun({ phase: 'running' }); setError(null)
    try {
      const res = await fetch(`/api/automations/${KEY}/run-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, dry_run: dryRun }),
      })
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Run failed')
      setRun({ phase: 'done', ...j })
      loadSchedule(); loadHistory()
    } catch (e) { setRun({ phase: 'error', message: e.message }) }
  }

  async function testDevices() {
    if (deviceIds.length === 0) { setRun({ phase: 'error', message: 'Pick at least one AC unit first.' }); return }
    setRun({ phase: 'running' }); setError(null)
    const tests = []
    for (const id of deviceIds) {
      const label = enabledDevices.find((d) => d.id === id)?.label || id
      try {
        const res = await fetch(`/api/studio-management/ac/devices/${id}/turn-on`, { method: 'POST' })
        const j = await res.json()
        tests.push({ label, ok: res.ok && j.success !== false, error: j.error || (j.code === 'already_running' ? 'already on' : null) })
      } catch (e) { tests.push({ label, ok: false, error: e.message }) }
    }
    setRun({ phase: 'tested', tests })
  }

  const blocked = glofoxUnknown ? "Couldn't check Glofox. Reload to try again." : 'Connect a membership source with a class schedule and pick at least one AC unit to turn this on'

  return (
    <div className={`${CARD} space-y-4`}>
      <CardHead
        title="Bathroom climate control"
        description="Turn the bathroom AC on after each class starts and off on a timer, automatically, on the class schedule."
        on={enabled}
        onToggle={() => save(!enabled)}
        disabled={busy || (!enabled && !canEnable)}
        reason={!enabled && !canEnable ? blocked : null}
      />

      {/* PROFILESPREAD.1 — the page could not read Glofox presence.
          W1.M3a — there is no "not connected" line: the page renders this card
          only behind <MembershipSourceGate>, which owns that copy, so here
          connected is true unless the check failed. */}
      {glofoxUnknown && <ResultLine tone="warn">Couldn&apos;t check Glofox. Reload to try again.</ResultLine>}
      {devicesUnread && <ResultLine tone="error" role="alert">The AC units could not be loaded. Reload to try again.</ResultLine>}
      {glofoxConnected && !hasDevices && !devicesUnread && (
        <ResultLine tone="warn">
          No AC units found here. Add one in <Link href="/studio-management" className={TEXT_LINK}>Studio</Link>.
        </ResultLine>
      )}
      {glofoxConnected && hasDevices && (
        <ResultLine tone="quiet">Glofox connected · {enabledDevices.length} AC unit{enabledDevices.length === 1 ? '' : 's'} available</ResultLine>
      )}

      <div className="grid gap-x-10 gap-y-5 border-t border-un1t-border pt-4 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          {hasDevices && (
            <>
              <div className="space-y-2">
                <GroupHead title="Which AC unit(s) to control" />
                <div className="flex flex-wrap gap-2">
                  {enabledDevices.map((d) => (
                    <button key={d.id} type="button" onClick={() => toggleDevice(d.id)} aria-pressed={deviceIds.includes(d.id)} className={chipClasses(deviceIds.includes(d.id))}>
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 items-end gap-3">
                <label className="block min-w-0 text-sm font-medium text-un1t-text">
                  Start after class begins (min)
                  <input type="number" min="0" value={delayMin} onChange={(e) => setDelayMin(e.target.value)} className={`${INPUT} mt-1 w-full`} />
                </label>
                <label className="block min-w-0 text-sm font-medium text-un1t-text">
                  Run for (min)
                  <input type="number" min="1" value={durationMin} onChange={(e) => setDurationMin(e.target.value)} className={`${INPUT} mt-1 w-full`} />
                </label>
              </div>

              <label className="block text-sm font-medium text-un1t-text">
                Only these classes (optional)
                <input type="text" value={filterText} onChange={(e) => setFilterText(e.target.value)}
                  placeholder="e.g. DR1VE, TEMPO" className={`${INPUT} mt-1 w-full`} />
                <span className="mt-1 block font-normal text-un1t-subtle">Separate names with commas. Leave blank for all.</span>
              </label>

              <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" className="max-md:h-11" onClick={() => save(enabled)} loading={busy} disabled={busy}>Save settings</Button>
                {saved && <ResultLine role="status">Saved ✓</ResultLine>}
              </div>
            </>
          )}
          {error && <ResultLine tone="error" role="alert">{error}</ResultLine>}
          {hasDevices && (
            <ClimateTests run={run} disabled={deviceIds.length === 0} onRun={runNow} onTest={testDevices}
              nothingDue="No class is within its shower window right now, so there is nothing to turn on yet." />
          )}
        </div>

        <div className="min-w-0 space-y-4">
          {glofoxConnected && (
            <ClimateSchedule
              list={{ rows: schedule, loading: schedLoading, failed: schedFailed }}
              timezone={timezone}
              excludedSlots={excludedSlots}
              onToggleSlot={toggleSlot}
              filtered={filters.length > 0}
              classMatches={classMatches}
              onRefresh={loadSchedule}
            />
          )}
          <ClimateActivity list={{ rows: history, loading: histLoading, failed: histFailed }} timezone={timezone} onRefresh={loadHistory} />
        </div>
      </div>
    </div>
  )
}
