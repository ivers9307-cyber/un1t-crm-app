'use client'

// STUDIO-PIN.2 — admin UI for paired devices + trusted IPs.
//
// Three lists, each read on its own, so one that did not load says so and
// the others still work:
//   - Trusted IPs (per location) — list + add + remove. The IP gate
//     for PIN-login is checked against these CIDRs.
//   - Paired devices — list across all locations + pair new + revoke.
//     On pair, the cleartext token is shown ONCE (OneTimeToken).
//   - Recent PIN activity.
//
// Master-only — the server-side routes enforce that; this page is also
// redirect-gated in the parent server component.
//
// Mutations go through fetch(); on success we re-fetch the relevant
// list to refresh the table. No optimistic state — the round-trip is
// fast enough that the simpler shape is worth the half-second.

import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button, Field, Loading, Modal, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import RecordTable from '@/components/requests/RecordTable'
import { changeProblem, readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
import { describePinOutcome, bareHost } from '@/lib/studio-pin-outcomes'
import OneTimeToken from './OneTimeToken'
import { FULL, SMALL, Section } from './parts'

// The token comes back in the answer and nowhere else.
const LOST_TOKEN = 'No answer came back, so it is not known whether the device was paired. Reload the page: if it is in the list, revoke it and pair it again, because its token was never shown.'

/** One of the three lists. `rows` stays null until a read worked. */
function useList(url, key) {
  const [rows, setRows] = useState(null)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState(null)
  const refresh = useCallback(async () => {
    setLoading(true)
    setProblem(null)
    try {
      const res = await fetch(url)
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to load')
      setRows(json[key] || [])
    } catch (e) {
      setRows(null)
      setProblem(readProblem(e, 'it'))
    } finally {
      setLoading(false)
    }
  }, [url, key])
  useEffect(() => { refresh() }, [refresh])
  return { rows, loading, problem, refresh }
}

async function change(url, method, body, fallback) {
  const res = await fetch(url, {
    method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  const json = await res.json()
  if (!res.ok || !json.success) throw new Error(json.error || fallback)
  return json
}

export default function StudioDevicesManager({ locations, studiosUnread = false }) {
  const ips = useList('/api/admin/location-trusted-ips', 'ips')
  const devices = useList('/api/admin/studio-devices', 'devices')
  const activity = useList('/api/admin/studio-devices/activity', 'attempts')
  const [pairingToken, setPairingToken] = useState(null) // shown once
  // Set by the activity list's "Add to trusted IPs" to open the form filled
  // in. A new object each time, so the same IP can be picked twice.
  const [ipPrefill, setIpPrefill] = useState(null)

  const locName = (id) => locations.find((l) => l.id === id)?.name || id
  const shared = { locations, locName, studiosUnread }

  return (
    <div className="space-y-10">
      <TrustedIps list={ips} prefill={ipPrefill} {...shared} />
      <Devices list={devices} onPaired={setPairingToken} {...shared} />
      <RecentActivity
        list={activity}
        locName={locName}
        onAddTrusted={(ip, locationId) => setIpPrefill({ location_id: locationId, ip_cidr: ip, label: 'Studio wifi' })}
      />
      {pairingToken && (
        <OneTimeToken
          title={`Pairing token for "${pairingToken.device.label}"`}
          values={[{ label: 'Pairing token', value: pairingToken.token }]}
          onDone={() => setPairingToken(null)}
        >
          <p>{KINDS[pairingToken.device.device_kind] || pairingToken.device.device_kind} at {locName(pairingToken.device.location_id)}.</p>
          <p>Copy this now: it&apos;s shown only once. Paste it into the device&apos;s pairing screen.</p>
        </OneTimeToken>
      )}
    </div>
  )
}

const KINDS = { mac: 'Mac', ipad: 'iPad' }

/** What a list shows before it has rows: loading, not loaded, or none. */
function ListBody({ list, what, empty, children }) {
  if (list.rows === null) {
    return list.loading
      ? <Loading inline size="sm" label={`Loading ${what}…`} className="text-un1t-subtle" />
      : <LoadProblem what={`Could not load ${what}.`} detail={list.problem} onRetry={list.refresh} />
  }
  if (list.rows.length === 0) return <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">{empty}</p>
  return children
}

/** A form in a dialog. What was typed stays until it is saved, even after Cancel. */
function FormDialog({ id, title, submitLabel, busy, error, studiosUnread, onSubmit, onClose, children }) {
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      dismissable={!busy}
      dismissOnBackdrop={false}
      footer={(
        <>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" form={id} loading={busy}>{submitLabel}</Button>
        </>
      )}
    >
      <form id={id} onSubmit={onSubmit} className="space-y-4">
        {error && <NoteStrip>{error}</NoteStrip>}
        {studiosUnread && <NoteStrip tone="apricot">The list of studios could not be loaded. Reload the page before adding anything here.</NoteStrip>}
        {children}
      </form>
    </Modal>
  )
}

function StudioField({ id, locations, value, onChange }) {
  return (
    <Field id={id} label="Location">
      {(p) => (
        <select {...p} required value={value} onChange={(e) => onChange(e.target.value)} className={FULL}>
          <option value="">Pick a location</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      )}
    </Field>
  )
}

// ============================================================
// Trusted IPs
// ============================================================

const NO_IP = { location_id: '', ip_cidr: '', label: '' }

function TrustedIps({ list, locations, locName, studiosUnread, prefill }) {
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(NO_IP)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState(null)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  // Apply a prefill pushed from the activity list: open the form and
  // drop in the offending IP + its device's location.
  useEffect(() => {
    if (!prefill) return
    setForm(prefill)
    setFormError(null)
    setShowForm(true)
  }, [prefill])

  const submit = async (e) => {
    e.preventDefault()
    if (!form.location_id || !form.ip_cidr) return
    setSubmitting(true)
    setFormError(null)
    try {
      await change('/api/admin/location-trusted-ips', 'POST', {
        location_id: form.location_id,
        ip_cidr: form.ip_cidr.trim(),
        label: form.label.trim() || undefined,
      }, 'Failed to add trusted IP')
      setForm(NO_IP)
      setShowForm(false)
      await list.refresh()
    } catch (err) {
      setFormError(changeProblem(err))
    } finally {
      setSubmitting(false)
    }
  }

  const remove = async (ip) => {
    const yes = await ask({
      title: `Remove ${ip.ip_cidr}?`,
      body: `This is a trusted IP at ${locName(ip.location_id)}. Devices on this network will no longer be able to PIN-login.`,
      confirmLabel: 'Remove trusted IP',
      cancelLabel: 'Keep it',
      danger: true,
    })
    if (!yes) return
    setError(null)
    try {
      await change(`/api/admin/location-trusted-ips/${ip.id}`, 'DELETE', null, 'Failed to remove')
      await list.refresh()
    } catch (err) {
      setError(`${ip.ip_cidr}: ${changeProblem(err)}`)
    }
  }

  return (
    <Section
      title="Trusted IPs"
      hint={<>CIDRs that PIN-login accepts as &quot;on studio wifi&quot;. Get the studio&apos;s public IP from <a className={TEXT_LINK} href="https://www.whatismyip.com/" target="_blank" rel="noreferrer">whatismyip.com</a> when standing on the studio network.</>}
      action={<Button type="button" variant="secondary" size="sm" className={SMALL} icon={Plus} onClick={() => { setFormError(null); setShowForm(true) }}>Add IP</Button>}
    >
      {error && <NoteStrip className="mb-3" onDismiss={() => setError(null)}>{error}</NoteStrip>}
      <ListBody list={list} what="the trusted IPs" empty="No trusted IPs configured yet. Add the studio's public IP before pairing any devices.">
        <RecordTable
          rows={list.rows || []}
          rowKey={(ip) => ip.id}
          columns={[
            { key: 'location', header: 'Location', lead: true, render: (ip) => locName(ip.location_id) },
            { key: 'cidr', header: 'CIDR', render: (ip) => ip.ip_cidr },
            { key: 'label', header: 'Label', render: (ip) => ip.label || null },
            { key: 'added', header: 'Added', render: (ip) => new Date(ip.created_at).toLocaleDateString('en-IE') },
            {
              key: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right',
              bare: true,
              render: (ip) => (
                <Button type="button" variant="secondary" size="sm" className={SMALL} onClick={() => remove(ip)}>
                  Remove<span className="sr-only"> {ip.ip_cidr}</span>
                </Button>
              ),
            },
          ]}
        />
      </ListBody>
      {showForm && (
        <FormDialog id="trusted-ip-form" title="Add a trusted IP" submitLabel="Save" busy={submitting} error={formError} studiosUnread={studiosUnread} onSubmit={submit} onClose={() => setShowForm(false)}>
          <StudioField id="ip-location" locations={locations} value={form.location_id} onChange={(v) => setForm({ ...form, location_id: v })} />
          <Field id="ip-cidr" label="CIDR" hint="A range, or one address.">
            {(p) => <input {...p} required type="text" placeholder="203.0.113.0/24 or 192.168.1.10" value={form.ip_cidr} onChange={(e) => setForm({ ...form, ip_cidr: e.target.value })} className={FULL} />}
          </Field>
          <Field id="ip-label" label="Label (optional)">
            {(p) => <input {...p} type="text" placeholder="Main wifi" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} className={FULL} />}
          </Field>
        </FormDialog>
      )}
      {askDialog}
    </Section>
  )
}

// ============================================================
// Devices
// ============================================================

const NO_DEVICE = { location_id: '', device_kind: 'mac', label: '' }

function Devices({ list, locations, locName, studiosUnread, onPaired }) {
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(NO_DEVICE)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState(null)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  const submit = async (e) => {
    e.preventDefault()
    if (!form.location_id || !form.label) return
    setSubmitting(true)
    setFormError(null)
    try {
      const json = await change('/api/admin/studio-devices', 'POST', form, 'Failed to pair device')
      onPaired({ token: json.pairing_token, device: json.device })
      setForm(NO_DEVICE)
      setShowForm(false)
      await list.refresh()
    } catch (err) {
      setFormError(changeProblem(err, LOST_TOKEN))
    } finally {
      setSubmitting(false)
    }
  }

  const revoke = async (d) => {
    const yes = await ask({
      title: `Revoke "${d.label || 'this device'}"?`,
      body: `${KINDS[d.device_kind] || d.device_kind} at ${locName(d.location_id)}. Its pairing token will stop working immediately.`,
      confirmLabel: 'Revoke device',
      cancelLabel: 'Keep it',
      danger: true,
    })
    if (!yes) return
    setError(null)
    try {
      await change(`/api/admin/studio-devices/${d.id}`, 'DELETE', null, 'Failed to revoke')
      await list.refresh()
    } catch (err) {
      setError(`${d.label || 'This device'}: ${changeProblem(err)}`)
    }
  }

  const active = (list.rows || []).filter((d) => !d.revoked_at)
  const revoked = (list.rows || []).filter((d) => d.revoked_at)

  return (
    <Section
      title="Paired devices"
      hint="Each Mac shell or iPad in the studio needs to be paired before staff can PIN-login on it."
      action={<Button type="button" size="sm" className={SMALL} icon={Plus} onClick={() => { setFormError(null); setShowForm(true) }}>Pair new device</Button>}
    >
      {error && <NoteStrip className="mb-3" onDismiss={() => setError(null)}>{error}</NoteStrip>}
      <ListBody list={list} what="the paired devices" empty="No devices paired yet.">
        <div className="space-y-6">
          <DevicesTable title="Active" rows={active} locName={locName} onRevoke={revoke} />
          {revoked.length > 0 && <DevicesTable title="Revoked" rows={revoked} locName={locName} />}
        </div>
      </ListBody>
      {showForm && (
        <FormDialog id="pair-device-form" title="Pair a new device" submitLabel="Pair device" busy={submitting} error={formError} studiosUnread={studiosUnread} onSubmit={submit} onClose={() => setShowForm(false)}>
          <StudioField id="device-location" locations={locations} value={form.location_id} onChange={(v) => setForm({ ...form, location_id: v })} />
          <Field id="device-kind" label="Kind">
            {(p) => (
              <select {...p} value={form.device_kind} onChange={(e) => setForm({ ...form, device_kind: e.target.value })} className={FULL}>
                <option value="mac">Mac</option>
                <option value="ipad">iPad</option>
              </select>
            )}
          </Field>
          <Field id="device-label" label="Label">
            {(p) => <input {...p} required type="text" placeholder="Reception Mac" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} className={FULL} />}
          </Field>
        </FormDialog>
      )}
      {askDialog}
    </Section>
  )
}

function DevicesTable({ title, rows, locName, onRevoke }) {
  const columns = [
    { key: 'label', header: 'Label', lead: true, render: (d) => d.label || <span className="text-un1t-subtle">No label</span> },
    { key: 'kind', header: 'Kind', render: (d) => KINDS[d.device_kind] || d.device_kind },
    { key: 'location', header: 'Location', render: (d) => locName(d.location_id) },
    { key: 'paired', header: 'Paired', render: (d) => new Date(d.paired_at).toLocaleDateString('en-IE') },
    {
      key: 'seen',
      header: 'Last seen',
      render: (d) => (d.last_seen_at
        ? new Date(d.last_seen_at).toLocaleString('en-IE', { dateStyle: 'short', timeStyle: 'short' })
        : 'Never'),
    },
    ...(onRevoke ? [{
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      bare: true,
      render: (d) => (
        <Button type="button" variant="secondary" size="sm" className={SMALL} onClick={() => onRevoke(d)}>
          Revoke<span className="sr-only"> {d.label || 'this device'}</span>
        </Button>
      ),
    }] : []),
  ]
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-un1t-text">{title} ({rows.length})</h3>
      {rows.length === 0
        ? <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">None.</p>
        : <RecordTable rows={rows} rowKey={(d) => d.id} columns={columns} />}
    </div>
  )
}

// ============================================================
// Recent PIN activity
// ============================================================

const OUTCOME_TONES = { success: 'mint', warn: 'apricot', error: 'rose', muted: 'neutral' }

function RecentActivity({ list, locName, onAddTrusted }) {
  return (
    <Section
      title="Recent PIN activity"
      hint={(
        <>
          The real reason each sign-in attempt passed or failed. The device itself only ever
          shows a generic &quot;Incorrect PIN&quot;, so when staff can&apos;t get in, check here:
          an untrusted network means the device&apos;s IP isn&apos;t in the trusted list above
          (add it with one click).
        </>
      )}
      action={<Button type="button" variant="secondary" size="sm" className={SMALL} loading={list.loading} onClick={list.refresh}>Refresh</Button>}
    >
      <ListBody list={list} what="the PIN activity" empty="No PIN attempts logged yet.">
        <RecordTable
          rows={list.rows || []}
          rowKey={(a) => a.id}
          columns={[
            { key: 'when', header: 'When', lead: true, render: (a) => new Date(a.attempted_at).toLocaleString('en-IE', { dateStyle: 'short', timeStyle: 'short' }) },
            {
              key: 'result',
              header: 'Result',
              render: (a) => {
                const { label, tone } = describePinOutcome(a.outcome)
                return (
                  <span className="inline-flex flex-wrap items-center gap-2 max-md:justify-end">
                    <Tag tone={OUTCOME_TONES[tone]}>{label}</Tag>
                    {a.matched_name && <span>{a.matched_name}</span>}
                  </span>
                )
              },
            },
            { key: 'device', header: 'Device', render: (a) => a.device?.label || 'Not known' },
            { key: 'location', header: 'Location', render: (a) => (a.device?.location_id ? locName(a.device.location_id) : null) },
            { key: 'ip', header: 'Source IP', render: (a) => bareHost(a.source_ip) },
            {
              key: 'actions',
              header: <span className="sr-only">Actions</span>,
              align: 'right',
              bare: true,
              render: (a) => {
                const ip = bareHost(a.source_ip)
                const canAdd = describePinOutcome(a.outcome).actionable === 'trusted_ip' && ip && a.device?.location_id
                return canAdd ? (
                  <Button type="button" variant="secondary" size="sm" className={SMALL} onClick={() => onAddTrusted(ip, a.device.location_id)}>
                    Add to trusted IPs
                  </Button>
                ) : null
              },
            },
          ]}
        />
      </ListBody>
    </Section>
  )
}
