'use client'

// HR bridge management — register a champ-bridge (Raspberry Pi),
// see its live status, and rotate its token. Talks to the existing
// /api/admin/bridges routes (master-only).
//
// The bearer token is shown exactly once — on create or rotate — with a
// ready-to-paste .env snippet so the operator can drop it straight onto
// the Pi.

import { useEffect, useState } from 'react'
import { Plus, KeyRound } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Modal, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import OneTimeToken from '@/components/admin/OneTimeToken'
import { FULL, ROWS, SMALL } from '@/components/admin/parts'
import SettingsPage from '@/components/settings/SettingsPage'
import { changeProblem, readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'

const STATUS = {
  online: { label: 'Online', tone: 'mint' },
  offline: { label: 'Offline', tone: 'neutral' },
  error: { label: 'Error', tone: 'rose' },
}

// The token comes back in the answer and nowhere else.
const LOST_TOKEN = 'No answer came back, so it is not known whether this went through. If it did, its new token was never shown: reload the page, then rotate the token to get one you can use.'

export default function BridgesAdmin({ locations, studiosUnread = false }) {
  const [bridges, setBridges] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [error, setError] = useState(null)
  const [adding, setAdding] = useState(false)
  // One-time token reveal: { token, bridge, kind: 'created'|'rotated' }.
  const [reveal, setReveal] = useState(null)
  const [rotatingId, setRotatingId] = useState(null)
  const [ask, askDialog] = useAsk()

  const locationName = (id) => locations.find((l) => l.id === id)?.name || 'Studio not known'

  async function load() {
    setLoadError(null)
    try {
      const res = await fetch('/api/admin/bridges', { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to load bridges')
      setBridges(data.bridges || [])
    } catch (e) {
      setLoadError(readProblem(e, 'them'))
      setBridges(null)
    }
  }

  useEffect(() => { load() }, [])

  async function handleRegister(input) {
    const res = await fetch('/api/admin/bridges', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    const data = await res.json()
    if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to register bridge')
    setAdding(false)
    setReveal({ token: data.token, bridge: data.bridge, kind: 'created' })
    await load()
  }

  async function handleRotate(bridge) {
    const yes = await ask({
      title: `Rotate the token for "${bridge.name}"?`,
      body: 'The previous token keeps working for 24 hours, so live heart rates won’t drop while you update the Pi.',
      confirmLabel: 'Rotate token',
    })
    if (!yes) return
    setRotatingId(bridge.id)
    setError(null)
    try {
      const res = await fetch(`/api/admin/bridges/${bridge.id}/rotate-token`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to rotate token')
      setReveal({
        token: data.token,
        bridge: data.bridge,
        kind: 'rotated',
        previousExpiresAt: data.previous_token_expires_at,
      })
      await load()
    } catch (e) {
      setError(`${bridge.name}: ${changeProblem(e, LOST_TOKEN)}`)
    } finally {
      setRotatingId(null)
    }
  }

  return (
    <SettingsPage
      title="HR bridges"
      context="Each studio runs a champ-bridge on a Raspberry Pi that reads heart-rate straps over ANT+ and Bluetooth. Register a bridge here to get its token, then paste it into the Pi's config."
      action={<Button type="button" icon={Plus} onClick={() => setAdding(true)}>Register a bridge</Button>}
    >
      <div className="space-y-4">
        {error && <NoteStrip onDismiss={() => setError(null)}>{error}</NoteStrip>}
        {loadError && <LoadProblem what="Could not load the registered bridges." detail={loadError} onRetry={load} />}
        {bridges === null && !loadError && <Loading label="Loading bridges…" />}

        {bridges && bridges.length === 0 && (
          <EmptyState title="No bridges registered yet" description="Register one to set up a studio's Pi." />
        )}

        {bridges && bridges.length > 0 && (
          <ul className={ROWS}>
            {bridges.map((b) => {
              const strapCount = Array.isArray(b.last_seen_straps) ? b.last_seen_straps.length : 0
              const status = STATUS[b.status] || { label: b.status || 'Status not known', tone: 'neutral' }
              return (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-4">
                  <div className="min-w-0 flex-[1_1_260px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="break-words font-medium text-un1t-text">{b.name}</p>
                      <Tag tone={status.tone}>{status.label}</Tag>
                    </div>
                    <p className="mt-0.5 break-words text-sm text-un1t-subtle">{locationName(b.location_id)} · {b.hardware_id}</p>
                    <p className="mt-0.5 text-sm text-un1t-subtle">
                      {b.last_seen_at
                        ? `Last seen ${formatSince(b.last_seen_at)}`
                        : 'Never connected'}
                      {b.software_version && ` · v${b.software_version}`}
                      {b.status === 'online' && ` · ${strapCount} strap${strapCount === 1 ? '' : 's'} visible`}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    icon={KeyRound}
                    className={SMALL}
                    loading={rotatingId === b.id}
                    onClick={() => handleRotate(b)}
                  >
                    Rotate token<span className="sr-only"> for {b.name}</span>
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {adding && (
        <RegisterForm
          locations={locations}
          studiosUnread={studiosUnread}
          onCancel={() => setAdding(false)}
          onSubmit={handleRegister}
        />
      )}
      {reveal && <TokenReveal reveal={reveal} onDone={() => setReveal(null)} />}
      {askDialog}
    </SettingsPage>
  )
}

// ── token reveal ─────────────────────────────────────────────────

function TokenReveal({ reveal, onDone }) {
  const { token, bridge, kind, previousExpiresAt } = reveal
  // REPSET-P6.S2 — operator snippet points new bridges at the canonical
  // repset CRM host (the legacy host keeps serving existing bridges).
  const envSnippet = `CHAMP_BRIDGE_TOKEN=${token}\nCHAMP_API_URL=https://crm.repset.ie`

  return (
    <OneTimeToken
      title={`${kind === 'created' ? 'Bridge registered' : 'Token rotated'}: ${bridge?.name}`}
      values={[{ label: 'Token', value: token }, { label: 'For the Pi’s .env file', value: envSnippet }]}
      onDone={onDone}
    >
      <p>This token is shown <strong>once</strong>. Copy it now: if you lose it you&apos;ll have to rotate again.</p>
      {kind === 'rotated' && previousExpiresAt && (
        <p>
          The previous token still works until <strong>{formatUntil(previousExpiresAt)}</strong>, so the bridge
          keeps sending heart rates while you update the Pi.
        </p>
      )}
    </OneTimeToken>
  )
}

// ── register form ────────────────────────────────────────────────

function RegisterForm({ locations, studiosUnread, onSubmit, onCancel }) {
  const [name, setName] = useState('')
  const [locationId, setLocationId] = useState(locations[0]?.id || '')
  const [hardwareId, setHardwareId] = useState('')
  const [tailscaleHostname, setTailscaleHostname] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      await onSubmit({
        name: name.trim(),
        location_id: locationId,
        hardware_id: hardwareId.trim(),
        tailscale_hostname: tailscaleHostname.trim(),
      })
    } catch (e2) {
      setErr(changeProblem(e2, LOST_TOKEN))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onCancel}
      title="Register a bridge"
      dismissable={!busy}
      dismissOnBackdrop={false}
      footer={(
        <>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button type="submit" form="bridge-form" loading={busy} disabled={!name.trim() || !locationId || !hardwareId.trim()}>Register bridge</Button>
        </>
      )}
    >
      <form id="bridge-form" onSubmit={submit} className="space-y-4">
        {err && <NoteStrip>{err}</NoteStrip>}
        {studiosUnread && <NoteStrip tone="apricot">The list of studios could not be loaded. Reload the page before registering a bridge.</NoteStrip>}
        <Field id="bridge-name" label="Bridge name">
          {(p) => <input {...p} type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Stillorgan studio bridge" className={FULL} />}
        </Field>
        <Field id="bridge-studio" label="Location">
          {(p) => (
            <select {...p} required value={locationId} onChange={(e) => setLocationId(e.target.value)} className={FULL}>
              <option value="" disabled>Select a studio…</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          )}
        </Field>
        <Field id="bridge-hardware" label="Hardware ID" hint="A label for the physical Pi that no other bridge has. Anything memorable works, such as the studio name plus a number.">
          {(p) => <input {...p} type="text" required value={hardwareId} onChange={(e) => setHardwareId(e.target.value)} placeholder="stillorgan-pi-01" className={FULL} />}
        </Field>
        <Field
          id="bridge-tailscale"
          label="Tailscale hostname (optional)"
          hint="The device name from fleet.yaml in un1t-pi. It lets fleet alerting tell “the Pi is off” apart from “the Pi is on but the bridge is dead”. Leave it blank if this bridge isn’t on the tailnet."
        >
          {(p) => <input {...p} type="text" value={tailscaleHostname} onChange={(e) => setTailscaleHostname(e.target.value)} placeholder="stillorgan-bridge" className={FULL} />}
        </Field>
      </form>
    </Modal>
  )
}

// ── helpers ──────────────────────────────────────────────────────

function formatSince(iso) {
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms)) return 'recently'
  if (ms < 60_000) return 'just now'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`
  return `${Math.floor(ms / 86_400_000)}d ago`
}

function formatUntil(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'in 24h'
  return d.toLocaleString('en-IE', {
    weekday: 'short', hour: '2-digit', minute: '2-digit',
  })
}
