'use client'

// GEO-ATT.5 — per-location mobile geofence attendance card.
//
// Operator card (Settings → Locations → <name> → Attendance and
// pay): enable toggle + gym coordinates + radius +
// the permission-gate copy staff see on mobile. OFF by default. When
// enabled, the CRM mobile app blocks staff at this location behind a
// background-location ("Always") permission screen and auto-stamps
// shift arrivals when their phone enters the geofence
// (source='geofence', mig 463). Exempt staff (per-assignment toggle in
// the staff editor) are never gated or stamped.
//
// Reads + writes via /api/locations/[id]/geofence-attendance.

import { useState } from 'react'
import { Field } from '@/components/ui'
import GeofenceMapPicker from './GeofenceMapPicker'
import {
  DEFAULT_GATE_COPY,
  GEOFENCE_MIN_RADIUS_M,
  GEOFENCE_MAX_RADIUS_M,
} from '@/lib/geofence-attendance'
import { INPUT } from '../field-classes'
import { FULL, HINT } from '../staff-form/parts'
import { MainSwitch, Problem, SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

// The GET always echoes the effective gate copy — when it's the
// default, keep the textarea blank so "blank = default" stays true.
function fromApi(d) {
  return {
    enabled: d.enabled,
    lat: d.latitude === null ? '' : String(d.latitude),
    lng: d.longitude === null ? '' : String(d.longitude),
    radius: d.radius_m,
    gateCopy: d.gate_copy === DEFAULT_GATE_COPY ? '' : (d.gate_copy || ''),
  }
}

export default function GeofenceAttendanceCard({ locationId }) {
  const [error, setError] = useState(null)
  const [canEdit, setCanEdit] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [lat, setLat] = useState('')
  const [lng, setLng] = useState('')
  const [radius, setRadius] = useState(150)
  const [gateCopy, setGateCopy] = useState('')
  const [saved, setSaved] = useState({ enabled: false, lat: '', lng: '', radius: 150, gateCopy: '' })
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()

  function apply(d) {
    const s = fromApi(d)
    setEnabled(s.enabled)
    setLat(s.lat)
    setLng(s.lng)
    setRadius(s.radius)
    setGateCopy(s.gateCopy)
    setSaved(s)
  }
  const [state, reload, reason] = useStored(`/api/locations/${locationId}/geofence-attendance`, (d) => {
    apply(d)
    setCanEdit(!!d.can_edit)
  })

  const radiusNum = Number(radius)
  const radiusValid = Number.isInteger(radiusNum)
    && radiusNum >= GEOFENCE_MIN_RADIUS_M
    && radiusNum <= GEOFENCE_MAX_RADIUS_M
  const latNum = lat === '' ? null : Number(lat)
  const lngNum = lng === '' ? null : Number(lng)
  const latValid = latNum === null ? !enabled : (Number.isFinite(latNum) && latNum >= -90 && latNum <= 90)
  const lngValid = lngNum === null ? !enabled : (Number.isFinite(lngNum) && lngNum >= -180 && lngNum <= 180)
  const valid = radiusValid && latValid && lngValid
  const dirty = enabled !== saved.enabled
    || lat !== saved.lat
    || lng !== saved.lng
    || radiusNum !== saved.radius
    || gateCopy !== saved.gateCopy

  async function save() {
    if (!valid || saving) return
    setSaving(true); setError(null)
    const { data, error: problem } = await sendSave(`/api/locations/${locationId}/geofence-attendance`, {
      enabled,
      latitude: latNum,
      longitude: lngNum,
      radius_m: radiusNum,
      gate_copy: gateCopy.trim() ? gateCopy.trim() : null,
    })
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  return (
    <SettingSection
      title="Geofence attendance"
      hint={<>When this is on, the staff mobile app detects arrival at the gym and stamps shift attendance automatically. People on the rota here are asked for &quot;Always&quot; location access before they can use the rest of the app. They can ask to do without it and clock in by hand; you answer on Approvals.</>}
      state={state} what="the geofence settings" onRetry={reload} reason={reason}
    >
      <MainSwitch canEdit={canEdit} label="Stamp arrivals by location" name="Enable geofence attendance" checked={enabled} onChange={setEnabled} />

      <div className="space-y-4 border-t border-un1t-border pt-4">
        <GeofenceMapPicker
          latitude={latValid && latNum !== null ? latNum : null}
          longitude={lngValid && lngNum !== null ? lngNum : null}
          radiusM={radiusValid ? radiusNum : 0}
          interactive={canEdit}
          onPick={({ latitude, longitude }) => {
            setLat(String(latitude))
            setLng(String(longitude))
          }}
        />
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <Field id="geo-att-lat" label="Latitude">
              {(control) => (
                <input
                  {...control} type="number" step="0.000001" min={-90} max={90} placeholder="53.290500"
                  value={lat} disabled={!canEdit} onChange={(e) => setLat(e.target.value)} className={FULL}
                />
              )}
            </Field>
            <Field id="geo-att-lng" label="Longitude">
              {(control) => (
                <input
                  {...control} type="number" step="0.000001" min={-180} max={180} placeholder="-6.198800"
                  value={lng} disabled={!canEdit} onChange={(e) => setLng(e.target.value)} className={FULL}
                />
              )}
            </Field>
          </div>
          <p className={HINT}>Fine-tune the exact coordinates here if needed. The map and the boxes stay in step.</p>
          {(!latValid || !lngValid) && (
            <Problem>
              {enabled && (latNum === null || lngNum === null)
                ? 'Latitude and longitude are required when geofencing is enabled.'
                : 'Latitude must be between -90 and 90; longitude between -180 and 180.'}
            </Problem>
          )}
        </div>

        <Field
          id="geo-att-radius"
          label="Radius (metres)"
          hint={`From ${GEOFENCE_MIN_RADIUS_M} to ${GEOFENCE_MAX_RADIUS_M}.`}
          error={radiusValid ? undefined : `Radius must be a whole number between ${GEOFENCE_MIN_RADIUS_M} and ${GEOFENCE_MAX_RADIUS_M} metres.`}
        >
          {(control) => (
            <input
              {...control} type="number" min={GEOFENCE_MIN_RADIUS_M} max={GEOFENCE_MAX_RADIUS_M} step={1}
              value={radius} disabled={!canEdit}
              onChange={(e) => setRadius(e.target.value === '' ? '' : Number(e.target.value))}
              className={`${INPUT} block w-32`}
            />
          )}
        </Field>

        <Field
          id="geo-att-gate-copy"
          label="What staff are told"
          hint="Shown to staff when the app asks for Always location. Leave blank for the default."
        >
          {(control) => (
            <textarea
              {...control} rows={3} maxLength={2000} value={gateCopy} disabled={!canEdit}
              placeholder={DEFAULT_GATE_COPY} onChange={(e) => setGateCopy(e.target.value)} className={`${FULL} resize-y`}
            />
          )}
        </Field>
      </div>

      <SaveRow canEdit={canEdit} error={error} saving={saving} saved={savedFlash} disabled={!dirty || !valid} onSave={save} />
    </SettingSection>
  )
}
