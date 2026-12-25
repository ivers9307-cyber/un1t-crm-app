'use client'

// AC Devices integration tab — Sensibo + LG ThinQ credentials and the AC
// units of THIS location (the one in the URL, `location.id`).
//
// STUDIO-AC-DEVICES.3. Three sections:
//   1. Sensibo credentials (API key only).
//   2. LG ThinQ credentials (PAT + client id, country code).
//   3. The units at this location: discovery + add, and per-row
//      enable / disable / rename / defaults.
//
// ACDEVLOC.1 — everything here acts on `location.id`, never the caller's
// active studio: list, discovery, add and edits go through
// /api/locations/[id]/ac-devices…, credentials through
// PUT /api/locations/[id]/integrations/ac (write-only secrets, masked echo,
// registry re-sync in the handler). This tab never reads or renders the
// stored key or PAT: its `location` prop carries only has_sensibo_key /
// has_thinq_pat, a typed secret travels once in a request BODY, and a URL
// never carries one. Nor does the `user` object any more: SECFIX.3a made
// getCurrentUser() load only the named, credential-free location columns
// (plus `settings`, masked). The page's `location` prop still carries the
// `settings` credentials (Glofox, UniFi) until SECFIX.3b.
//
// Master + owner can view (`canEdit`); only a master manages (`canManage`),
// the same rule every route behind this tab enforces.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil, Plus, Power, PowerOff, X } from 'lucide-react'
import { Button, Loading, Tag } from '@/components/ui'
import { useAsk } from '@/components/use-ask'
import { TEXT_LINK } from '@/components/field-classes'
import ReadFailedNote from '@/components/settings/ReadFailedNote'
import AcDeviceNameDialog from './AcDeviceNameDialog'
import { Box, ErrorNote, Group, HINT, NO_ANSWER, noAnswer, SavedNote, SaveRow, TOUCH } from './parts'

const JSON_HEADERS = { 'Content-Type': 'application/json' }
const ADD_NOT_KNOWN = 'No answer came back, so it is not known whether the unit was added. Reload the page and check the list before trying again.'
const CHANGE_NOT_KNOWN = 'No answer came back, so it is not known whether that change was saved. Reload the page to check.'

export default function AcDevicesIntegrationTab({ location, canEdit, canManage = false }) {
  const router = useRouter()

  // ---- Credentials: write-only. Stored values are never in this tab's props. ----
  const [hasSensiboKey, setHasSensiboKey] = useState(!!location.has_sensibo_key)
  const [hasThinqPat, setHasThinqPat] = useState(!!location.has_thinq_pat)
  const [sensiboApiKey, setSensiboApiKey] = useState('')
  const [thinqPat, setThinqPat] = useState('')
  const [thinqClientId, setThinqClientId] = useState(location.thinq_client_id || '')
  const [thinqCountryCode, setThinqCountryCode] = useState(location.thinq_country_code || 'IE')

  // ---- Save state ----
  const [savingCreds, setSavingCreds] = useState(false)
  const [credsError, setCredsError] = useState(null)
  const [credsSavedAt, setCredsSavedAt] = useState(null)

  // ---- Devices ----
  // CHANNELREAD.1 — `devices` is null until a read SUCCEEDS, and a failed
  // read puts it back to null: no "No devices configured", no Add buttons
  // over a list we could not read.
  const [devices, setDevices] = useState(null)
  // true from the first render: with `devices` null and loading false, the
  // "could not load" note would flash before the mount effect starts the read.
  const [devicesLoading, setDevicesLoading] = useState(true)

  // ---- Add-device flow ----
  const [adding, setAdding] = useState(null)  // 'sensibo' | 'thinq' | null
  const [discoveryLoading, setDiscoveryLoading] = useState(false)
  const [discoveryError, setDiscoveryError] = useState(null)
  const [discoveryResults, setDiscoveryResults] = useState(null)
  const [naming, setNaming] = useState(null) // { id, label } of the found unit being named
  const [deviceError, setDeviceError] = useState(null)
  const [ask, askDialog] = useAsk()

  useEffect(() => { loadDevices() }, [])

  // silent: the Try again re-read keeps ReadFailedNote mounted, so a retry
  // that fails again can say so ("Still could not load").
  async function loadDevices({ silent = false } = {}) {
    if (!silent) setDevicesLoading(true)
    try {
      // include_disabled: a disabled unit must stay listed so it can be re-enabled.
      const r = await fetch(`/api/locations/${location.id}/ac-devices?include_disabled=1`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success !== true || !Array.isArray(j.devices)) throw new Error(j.error || `Failed (${r.status})`)
      setDevices(j.devices)
    } catch {
      setDevices(null)
    } finally {
      setDevicesLoading(false)
    }
  }

  async function saveCreds() {
    setSavingCreds(true); setCredsError(null); setCredsSavedAt(null)
    // Only what was typed is sent. A secret left blank keeps the stored one
    // (the route's write-only merge); a blank client id is left out too, so
    // the stored one is kept (the route generates one when a PAT first
    // arrives without it).
    const body = {}
    if (sensiboApiKey.trim()) body.sensibo_api_key = sensiboApiKey.trim()
    if (thinqPat.trim()) body.thinq_pat = thinqPat.trim()
    if (thinqClientId.trim()) body.thinq_client_id = thinqClientId.trim()
    if (thinqCountryCode.trim()) body.thinq_country_code = thinqCountryCode.trim()
    try {
      const r = await fetch(`/api/locations/${location.id}/integrations/ac`, {
        method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(body),
      }).catch(noAnswer(NO_ANSWER))
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success !== true) throw new Error(j.error || `Save failed (${r.status})`)
      setHasSensiboKey(!!j.data?.has_sensibo_key)
      setHasThinqPat(!!j.data?.has_thinq_pat)
      setThinqClientId(j.data?.thinq_client_id || '')
      setThinqCountryCode(j.data?.thinq_country_code || 'IE')
      setSensiboApiKey('')
      setThinqPat('')
      setCredsSavedAt(new Date())
      router.refresh()
    } catch (e) {
      setCredsError(e.message || 'Save failed')
    } finally {
      setSavingCreds(false)
    }
  }

  async function startDiscovery(provider) {
    setAdding(provider)
    setDiscoveryResults(null)
    setDiscoveryError(null)
    setDiscoveryLoading(true)
    // POST, credential in the BODY and only when just typed; otherwise the
    // server uses what is stored on this location.
    const body = { provider }
    if (provider === 'sensibo' && sensiboApiKey.trim()) body.api_key = sensiboApiKey.trim()
    if (provider === 'thinq') {
      if (thinqPat.trim()) body.pat = thinqPat.trim()
      if (thinqClientId.trim()) body.client_id = thinqClientId.trim()
      if (thinqCountryCode.trim()) body.country_code = thinqCountryCode.trim()
    }
    try {
      const r = await fetch(`/api/locations/${location.id}/ac-devices/discover`, {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success !== true || !Array.isArray(j.data)) throw new Error(j.error || `Discovery failed (${r.status})`)
      setDiscoveryResults(j.data)
    } catch (e) {
      setDiscoveryError(e.message || 'Discovery failed')
    } finally {
      setDiscoveryLoading(false)
    }
  }

  async function addDevice(provider, providerDeviceId, label) {
    setDeviceError(null)
    try {
      const r = await fetch(`/api/locations/${location.id}/ac-devices`, {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify({ provider, provider_device_id: providerDeviceId, label }),
      }).catch(noAnswer(ADD_NOT_KNOWN))
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success !== true) throw new Error(j.error || `Add failed (${r.status})`)
      setAdding(null)
      setDiscoveryResults(null)
      await loadDevices()
    } catch (e) {
      setDeviceError(e.message || 'Add failed')
    }
  }

  // Answers null when it worked, or the words to show beside what was pressed.
  async function patchDevice(deviceId, patch, verb = 'Save') {
    try {
      const r = await fetch(`/api/locations/${location.id}/ac-devices/${deviceId}`, {
        method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(patch),
      }).catch(noAnswer(CHANGE_NOT_KNOWN))
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success !== true) return j.error || `${verb} failed (${r.status})`
      await loadDevices()
      return null
    } catch (e) {
      return e.message || `${verb} failed`
    }
  }

  async function disableDevice(deviceId, label) {
    if (!(await ask({
      title: `Disable "${label}"?`,
      body: 'Staff will lose access. You can re-enable it from this same screen.',
      confirmLabel: 'Disable',
      danger: true,
    }))) return null
    return patchDevice(deviceId, { enabled: false }, 'Disable')
  }

  if (!canEdit) {
    return (
      <p className={HINT}>Only an owner or the master can see the AC settings.</p>
    )
  }

  const sensiboReady = hasSensiboKey || !!sensiboApiKey.trim()
  const thinqReady = (hasThinqPat || !!thinqPat.trim()) && !!thinqClientId.trim()
  // Discovery takes a just-typed secret in its body, but adding a unit needs
  // it SAVED on this location (the add route answers 412 otherwise).
  const unsavedSecret = !!sensiboApiKey.trim() || !!thinqPat.trim()

  return (
    <div className="space-y-6">
      <p className={`max-w-prose ${HINT}`}>
        AC devices at this location. Sensibo and LG ThinQ are supported.
        One Sensibo API key controls every pod on that account, and one ThinQ PAT controls every
        LG device on that account. The device list below is per physical unit; who may use each
        unit is set on the staff edit screen. Saved keys are never shown here.
      </p>

      <Group first title="Sensibo credentials">
        {canManage ? (
          <Box
            label="API key"
            aria-label="Sensibo API key"
            hint={hasSensiboKey
              ? 'Saved. It is never shown here; paste a new key to replace it.'
              : 'From Sensibo Web → Profile → API Keys.'}
            type="password"
            autoComplete="new-password"
            mono
            value={sensiboApiKey}
            onChange={(e) => setSensiboApiKey(e.target.value)}
            placeholder={hasSensiboKey ? 'Saved (hidden)' : 'paste Sensibo API key'}
          />
        ) : <ReadOnly label="API key" value={hasSensiboKey ? 'Saved' : 'Not set'} />}
      </Group>

      <Group
        title="LG ThinQ credentials"
        hint={(
          <>
            Generate a PAT at <a href="https://connect-pat.lgthinq.com/" target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>connect-pat.lgthinq.com</a> scoped to Air Conditioner status + control. The client id is generated when you first save a PAT.
          </>
        )}
      >
        {canManage ? (
          <>
            <Box
              label="Personal Access Token (PAT)"
              aria-label="LG ThinQ PAT"
              hint={hasThinqPat ? 'Saved. It is never shown here; paste a new PAT to replace it.' : undefined}
              type="password"
              autoComplete="new-password"
              mono
              value={thinqPat}
              onChange={(e) => setThinqPat(e.target.value)}
              placeholder={hasThinqPat ? 'Saved (hidden)' : 'paste LG ThinQ PAT'}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Box
                label="Client ID"
                aria-label="ThinQ client ID"
                hint="A long code, made for you on the first PAT save."
                mono
                value={thinqClientId}
                onChange={(e) => setThinqClientId(e.target.value)}
                placeholder="generated on save"
              />
              <Box
                label="Country code"
                aria-label="ThinQ country code"
                hint="Two-letter ISO. Defaults to IE."
                mono
                value={thinqCountryCode}
                onChange={(e) => setThinqCountryCode(e.target.value.toUpperCase())}
                maxLength={2}
                boxClassName="uppercase !w-24"
              />
            </div>
          </>
        ) : (
          <>
            <ReadOnly label="Personal Access Token (PAT)" value={hasThinqPat ? 'Saved' : 'Not set'} />
            <ReadOnly label="Client ID" value={thinqClientId || 'Not set'} />
            <ReadOnly label="Country code" value={thinqCountryCode} />
          </>
        )}
      </Group>

      <ErrorNote>{credsError}</ErrorNote>
      {canManage && (
        <SaveRow
          onSave={saveCreds}
          saving={savingCreds}
          label="Save credentials"
          saved={credsSavedAt && !credsError && <SavedNote>Credentials saved at {credsSavedAt.toLocaleTimeString()}</SavedNote>}
        />
      )}

      <Group
        title="Devices"
        action={canManage && devices !== null && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={Plus}
              className={TOUCH}
              onClick={() => startDiscovery('sensibo')}
              disabled={!sensiboReady || discoveryLoading}
              title={!sensiboReady ? 'Save or paste a Sensibo API key first' : ''}
            >
              Add Sensibo
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={Plus}
              className={TOUCH}
              onClick={() => startDiscovery('thinq')}
              disabled={!thinqReady || discoveryLoading}
              title={!thinqReady ? 'Save a ThinQ PAT first (a client id is generated then)' : ''}
            >
              Add LG ThinQ
            </Button>
          </div>
        )}
      >
        {canManage && devices !== null && unsavedSecret && (
          <p className={HINT}>Save the key first, then add units.</p>
        )}
        <ErrorNote>{deviceError}</ErrorNote>

        {/* What the vendor found (never over an unread device list) */}
        {adding && devices !== null && (
          <div className="space-y-2 rounded-lg bg-un1t-control p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-un1t-text">
                Discover {adding === 'sensibo' ? 'Sensibo pods' : 'LG ThinQ devices'}
              </span>
              <Button
                variant="ghost"
                size="icon"
                icon={X}
                aria-label="Close"
                className="max-md:h-11 max-md:w-11"
                onClick={() => { setAdding(null); setDiscoveryResults(null); setDiscoveryError(null) }}
              />
            </div>
            {discoveryLoading && <p role="status" className={HINT}>Asking the vendor…</p>}
            <ErrorNote>{discoveryError}</ErrorNote>
            {discoveryResults && discoveryResults.length === 0 && (
              <p className={HINT}>No devices returned by the vendor.</p>
            )}
            {discoveryResults && discoveryResults.length > 0 && (
              <ul className="divide-y divide-un1t-border">
                {discoveryResults.map((r) => {
                  const pdid = adding === 'sensibo' ? r.id : r.device_id
                  const defaultLabel = adding === 'sensibo'
                    ? (r.room_name || r.product_model || pdid)
                    : (r.alias || r.model || pdid)
                  return (
                    <li key={pdid}>
                      <button
                        type="button"
                        onClick={() => setNaming({ id: pdid, label: defaultLabel })}
                        className="min-h-[44px] w-full rounded-lg px-2 py-2 text-left hover:bg-un1t-control-hover"
                      >
                        <span className="block text-sm font-medium text-un1t-text">{defaultLabel}</span>
                        <span className="block break-all font-mono text-xs text-un1t-subtle">{pdid}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}

        {devicesLoading && devices === null && <Loading inline />}
        {!devicesLoading && devices === null && (
          <ReadFailedNote what="this studio's AC devices" onRetry={() => loadDevices({ silent: true })} />
        )}
        {devices !== null && devices.length === 0 && (
          <p className={HINT}>
            No devices configured.{canManage ? ' Add one above after saving credentials.' : ''}
          </p>
        )}
        {devices !== null && devices.length > 0 && (
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {devices.map((d) => (
              <DeviceRow
                key={d.id}
                device={d}
                readOnly={!canManage}
                onPatch={(patch, verb) => patchDevice(d.id, patch, verb)}
                onDisable={() => disableDevice(d.id, d.label)}
              />
            ))}
          </ul>
        )}
      </Group>

      {naming && (
        <AcDeviceNameDialog
          defaultName={naming.label}
          onClose={() => setNaming(null)}
          onAdd={(name) => { setNaming(null); addDevice(adding, naming.id, name) }}
        />
      )}
      {askDialog}
    </div>
  )
}

function ReadOnly({ label, value }) {
  return (
    <p className="text-sm">
      <span className="block text-un1t-subtle">{label}</span>
      <span className="break-words font-medium text-un1t-text">{value}</span>
    </p>
  )
}

// ============================================================
// DeviceRow — inline-editable per-device card
// ============================================================

function DeviceRow({ device, readOnly = false, onPatch, onDisable }) {
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [label, setLabel] = useState(device.label)
  const [deviceGroup, setDeviceGroup] = useState(device.device_group || '')
  const [mode, setMode] = useState(device.default_mode || 'cool')
  const [tempC, setTempC] = useState(device.default_temp_c ?? 22)
  const [fan, setFan] = useState(device.default_fan || 'auto')
  const [sessionMinutes, setSessionMinutes] = useState(device.session_minutes ?? 30)
  // STUDIO-AC-EXTERNAL-RULE.1 — '' (empty input) means "off". Any
  // positive integer is the cap in minutes. The PATCH route
  // coerces both to a clean integer or null.
  const [externalOff, setExternalOff] = useState(
    device.external_auto_off_minutes == null ? '' : String(device.external_auto_off_minutes)
  )

  function reset() {
    setError(null)
    setLabel(device.label)
    setDeviceGroup(device.device_group || '')
    setMode(device.default_mode || 'cool')
    setTempC(device.default_temp_c ?? 22)
    setFan(device.default_fan || 'auto')
    setSessionMinutes(device.session_minutes ?? 30)
    setExternalOff(device.external_auto_off_minutes == null ? '' : String(device.external_auto_off_minutes))
  }

  // The editor closes only once the change is saved, so nothing typed is lost.
  async function run(change) {
    setBusy(true); setError(null)
    const problem = await change()
    setBusy(false)
    setError(problem || null)
    return !problem
  }

  async function save() {
    const saved = await run(() => onPatch({
      label: label.trim() || device.label,
      // Send empty string and let the server normalise to null. The
      // PATCH handler treats null as "clear the group".
      device_group: deviceGroup.trim(),
      default_mode: mode,
      default_temp_c: Number(tempC),
      default_fan: fan,
      session_minutes: Number(sessionMinutes),
      // Send the raw value. The PATCH handler coerces '' / null to
      // null (disable rule), positive int to int.
      external_auto_off_minutes: externalOff === '' ? null : Number(externalOff),
    }))
    if (saved) setEditing(false)
  }

  const icon = 'max-md:h-11 max-md:w-11'
  return (
    <li className="py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-words font-semibold text-un1t-text">{device.label}</span>
            <Tag>{device.provider === 'thinq' ? 'LG ThinQ' : 'Sensibo'}</Tag>
            {device.device_group && <Tag tone="plum">{device.device_group}</Tag>}
            {!device.enabled && <Tag tone="rose">Disabled</Tag>}
          </div>
          <p className="mt-1 text-un1t-subtle">
            Default: {device.default_mode} · {device.default_temp_c}°C · fan {device.default_fan} · {device.session_minutes} min
          </p>
          <p className="text-un1t-subtle">
            External auto-off:{' '}
            {device.external_auto_off_minutes == null ? 'off' : `${device.external_auto_off_minutes} min`}
          </p>
        </div>
        {!readOnly && (
          <div className="flex shrink-0 items-center">
            <Button
              variant="ghost"
              size="icon"
              icon={editing ? X : Pencil}
              className={icon}
              disabled={busy}
              onClick={() => { reset(); setEditing(!editing) }}
              aria-label={editing ? 'Cancel edit' : 'Edit device'}
            />
            {device.enabled ? (
              <Button variant="ghost" size="icon" icon={PowerOff} className={icon} disabled={busy} onClick={() => run(onDisable)} aria-label="Disable device" title="Disable" />
            ) : (
              <Button variant="ghost" size="icon" icon={Power} className={icon} disabled={busy} onClick={() => run(() => onPatch({ enabled: true }))} aria-label="Re-enable device" title="Re-enable" />
            )}
          </div>
        )}
      </div>
      {!editing && <ErrorNote className="mt-2">{error}</ErrorNote>}

      {editing && !readOnly && (
        <div className="mt-3 space-y-3 border-t border-un1t-border pt-3">
          <Box label="Label" value={label} onChange={(e) => setLabel(e.target.value)} />
          <Box
            label="Group"
            hint="Devices with the same group show together on the control panel (e.g. 'Gym Floor', 'Bathrooms'). Leave blank to show under 'Other'."
            value={deviceGroup}
            onChange={(e) => setDeviceGroup(e.target.value)}
            placeholder="e.g. Bathrooms"
          />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Box as="select" label="Mode" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="cool">Cool</option>
              <option value="heat">Heat</option>
              <option value="auto">Auto</option>
              <option value="fan">Fan</option>
              <option value="dry">Dry</option>
            </Box>
            <Box label="Temp °C" type="number" min={16} max={30} value={tempC} onChange={(e) => setTempC(e.target.value)} />
            <Box as="select" label="Fan" value={fan} onChange={(e) => setFan(e.target.value)}>
              <option value="auto">Auto</option>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </Box>
            <Box label="Session (min)" type="number" min={5} max={720} value={sessionMinutes} onChange={(e) => setSessionMinutes(e.target.value)} />
          </div>
          <Box
            label="External auto-off (min)"
            hint="How long this unit may run when started outside the CRM (LG remote, Sensibo app, wall panel). Leave empty to switch the rule off for this device."
            type="number"
            min={5}
            max={720}
            value={externalOff}
            onChange={(e) => setExternalOff(e.target.value)}
            placeholder="off"
          />
          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} onClick={save} className={TOUCH}>Save</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { reset(); setEditing(false) }} className={TOUCH}>Cancel</Button>
          </div>
        </div>
      )}
    </li>
  )
}
