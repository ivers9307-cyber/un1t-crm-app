'use client'

// UniFi Access integration tab. Extracted from LocationForm as part
// of SETTINGS.1. Master-only (the route's role gate; mig 034's DB-side
// trigger also rejects browser writes to settings.unifi from non-masters).
//
// SECFIX.3b — saves through the masked, service-role PUT
// /api/locations/[id]/integrations/unifi (write-only token: a blank field
// keeps the stored value; the registry re-syncs in-handler). It never reads
// or writes locations from the browser.
//
// Drives the door-access toggle on staff profiles and the live
// unlock button in /studio-management (which calls UniFi's
// /doors/<id>/remote_unlock).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { SwitchRow } from '../../staff-form/parts'
import { Box, CODE, ErrorNote, HINT, NO_ANSWER, SavedNote, SaveRow, SecretField } from './parts'

export default function UnifiIntegrationTab({ location, canEdit }) {
  const router = useRouter()
  const initial = location.settings?.unifi || {}

  const [host, setHost] = useState(initial.host || '')
  // SECFIX.3b — masked on the page; the input starts blank (write-only).
  const [savedToken, setSavedToken] = useState(!!initial.api_token)
  const [apiToken, setApiToken] = useState('')
  const [staffPolicyId, setStaffPolicyId] = useState(initial.staff_policy_id || '')
  const [managerPolicyId, setManagerPolicyId] = useState(initial.manager_policy_id || '')
  const [allowSelfSigned, setAllowSelfSigned] = useState(initial.allow_self_signed === true)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  async function save() {
    setSaving(true); setError(null); setSavedAt(null)
    const body = {
      host,
      staff_policy_id: staffPolicyId,
      manager_policy_id: managerPolicyId,
      allow_self_signed: allowSelfSigned,
      ...(apiToken.trim() ? { api_token: apiToken.trim() } : {}),
    }
    let res
    let json = null
    try {
      res = await fetch(`/api/locations/${location.id}/integrations/unifi`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      json = await res.json().catch(() => null)
    } catch {
      setSaving(false)
      setError(NO_ANSWER)
      return
    }
    setSaving(false)
    if (!res.ok || !json?.success) { setError(json?.error || `Save failed (${res.status})`); return }
    setSavedToken(!!json.data?.has_token)
    setApiToken('')
    setSavedAt(new Date())
    router.refresh()
  }

  if (!canEdit) return <p className={HINT}>UniFi controller settings are master-only.</p>

  return (
    <div className="space-y-5">
      <p className={`max-w-prose ${HINT}`}>
        The CRM must be able to reach the controller over the internet. A Cloudflare Tunnel works well; opening a port on
        the studio&apos;s own network does not. The API token needs <code className={CODE}>view:user</code>,{' '}
        <code className={CODE}>edit:user</code> and <code className={CODE}>view:policy</code>. Make the two policies in
        UniFi Access first: staff is the main door and physio, manager is all staff doors.
      </p>
      <Box
        id="unifi-host"
        label="Host"
        hint="The public address, with its port (usually 12445), for example https://unifi.example.com:12445"
        mono
        placeholder="https://unifi.example.com:12445"
        value={host}
        onChange={(e) => setHost(e.target.value)}
      />
      <SecretField id="unifi-api-token" label="API Token" isSet={savedToken} value={apiToken} onChange={setApiToken} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Box id="unifi-staff-policy" label="Staff policy ID" mono value={staffPolicyId} onChange={(e) => setStaffPolicyId(e.target.value)} />
        <Box id="unifi-manager-policy" label="Manager policy ID" mono value={managerPolicyId} onChange={(e) => setManagerPolicyId(e.target.value)} />
      </div>
      <SwitchRow
        label="Allow self-signed certs"
        hint="Only for testing or a local network. Leave it off for a live studio."
        checked={allowSelfSigned}
        onChange={setAllowSelfSigned}
      />
      <ErrorNote>{error}</ErrorNote>
      <SaveRow onSave={save} saving={saving} saved={savedAt && !error && <SavedNote>Saved at {savedAt.toLocaleTimeString()}</SavedNote>} />
    </div>
  )
}
