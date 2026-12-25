'use client'

// ADS-REPORT.0 — Ads integration settings tab (per-location tokens).
//
// Unlike the sibling tabs that write straight to `locations.settings`
// via the browser Supabase client, `ad_accounts` is service-role-only
// (RLS denies the browser client) — everything here goes through the
// /api/settings/ads route built in ADS-REPORT.0's API task:
//   GET  /api/settings/ads?locationId=…  → masked rows
//   PUT  /api/settings/ads               → upsert one provider's row
//   POST /api/settings/ads/test          → live connection check
//       (endpoint lands in a later task; a 404/400 here is expected
//       and just surfaces as an error string, not a crash)
//
// Tokens are never echoed: the GET returns a fixed mask (no character
// of the token; N8NECHO.1) plus a `has_access_token` boolean, and the
// field's placeholder says "Saved (hidden)" or "Not set". We only send a
// fresh `access_token` in the PUT when the operator actually typed a
// new value (tracked per-card via `tokenEdited`) — the server ignores
// a re-submitted mask anyway (`isFreshSecret`), but there's no reason
// to send it.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Loading, Tag } from '@/components/ui'
import ReadFailedNote from '@/components/settings/ReadFailedNote'
import { SwitchRow } from '../../staff-form/parts'
import { Box, ErrorNote, Group, HINT, noAnswer, SavedNote, SaveRow, SecretField, TOUCH } from './parts'

const OWNERS_ONLY = 'Only an owner or the master can change the ads settings.'

const PROVIDERS = [
  { key: 'meta', label: 'Meta (Facebook & Instagram)', comingSoon: false },
  { key: 'tiktok', label: 'TikTok', comingSoon: true },
]

// `onChanged` (optional): called after a successful account save so a host
// surface (the Integrations hub drawer) can re-grade its own card without a
// full route refresh. When absent, the standalone location-tab behaviour is
// unchanged (router.refresh() re-runs the tab's server data + status dots).
export default function AdsIntegrationTab({ location, canEdit, onChanged }) {
  const router = useRouter()
  // CHANNELREAD.1 — `rows` is null until a read SUCCEEDS, and a failed read
  // puts it back to null. null renders ReadFailedNote and no form: the old
  // code rendered every provider form with row=null (Account ID blank,
  // Active off) under a red banner, so a Save could deactivate a live account.
  const [rows, setRows] = useState(null) // provider -> masked row, or null = not read
  const [recipients, setRecipients] = useState('')
  // METADATASET.1 — { dataset_id, has_token } as the GET last answered.
  const [conversions, setConversions] = useState({ dataset_id: '', has_token: false })
  const [loading, setLoading] = useState(true)

  async function load({ silent = false } = {}) {
    if (!silent) setLoading(true)
    try {
      const res = await fetch(`/api/settings/ads?locationId=${location.id}`, { credentials: 'same-origin' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.success || !Array.isArray(j.data)) throw new Error(j.error || 'Failed to load ad accounts')
      const byProvider = {}
      for (const row of j.data) byProvider[row.provider] = row
      setRows(byProvider)
      setRecipients((j.report_recipients || []).join(', '))
      setConversions({ dataset_id: j.conversions?.dataset_id || '', has_token: j.conversions?.has_token === true })
    } catch {
      setRows(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <p className={`max-w-prose ${HINT}`}>
        Connect the ad account(s) that report into this location&apos;s ads dashboard. Tokens are
        stored server-side and never shown in full once saved.
      </p>

      {loading ? (
        <Loading inline />
      ) : rows === null ? (
        <ReadFailedNote what="this location's ad accounts" onRetry={() => load({ silent: true })} />
      ) : (
        <div className="space-y-6">
          <ReportRecipientsSection
            locationId={location.id}
            recipients={recipients}
            setRecipients={setRecipients}
            canEdit={canEdit}
          />

          <ConversionsSection
            locationId={location.id}
            conversions={conversions}
            canEdit={canEdit}
            onSaved={setConversions}
          />

          {PROVIDERS.map((p) => (
            <ProviderCard
              key={p.key}
              locationId={location.id}
              provider={p.key}
              label={p.label}
              comingSoon={p.comingSoon}
              row={rows[p.key] || null}
              canEdit={canEdit}
              onSaved={(row) => {
                setRows((prev) => ({ ...prev, [p.key]: row }))
                if (onChanged) onChanged()
                else router.refresh()
              }}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// METADATASET.1 — where this location's website events (a booking made on its
// landing page) are reported to Meta. The token is write-only: the field is
// always blank and a blank save keeps whatever is stored.
function ConversionsSection({ locationId, conversions, canEdit, onSaved }) {
  const [datasetId, setDatasetId] = useState(conversions.dataset_id || '')
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  async function save() {
    setSaving(true); setError(null); setSavedAt(null)
    try {
      const payload = { dataset_id: datasetId.trim() }
      if (token.trim()) payload.capi_access_token = token.trim()
      const res = await fetch('/api/settings/ads', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationId, conversions: payload }),
      }).catch(noAnswer())
      const j = await res.json().catch(() => ({}))
      if (!j.success) throw new Error(j.error || 'Failed to save')
      setDatasetId(j.conversions?.dataset_id || '')
      setToken('')
      onSaved({ dataset_id: j.conversions?.dataset_id || '', has_token: j.conversions?.has_token === true })
      setSavedAt(new Date())
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Group
      title="Website conversions (Meta dataset)"
      hint={(
        <>
          When someone books or leaves their details on this studio&apos;s landing page, the CRM tells Meta so ads can
          optimise for leads. Enter the dataset (pixel) ID from Meta Events Manager. Leave the ID blank to send nothing.
        </>
      )}
    >
      {!canEdit ? (
        <p className={HINT}>{OWNERS_ONLY}</p>
      ) : (
        <>
          <Box
            id="conversions-dataset-id"
            label="Dataset ID"
            mono
            inputMode="numeric"
            value={datasetId}
            onChange={(e) => setDatasetId(e.target.value)}
            disabled={saving}
            placeholder="e.g. 1234567890123456"
          />
          <SecretField
            id="conversions-access-token"
            label="Dataset access token"
            isSet={conversions.has_token}
            value={token}
            onChange={setToken}
            disabled={saving}
          />
          {!conversions.has_token && (
            <p className={HINT}>
              In Events Manager: the dataset, Settings, Conversions API, Generate access token. If left blank, this
              studio&apos;s WhatsApp number token is used.
            </p>
          )}
          <ErrorNote>{error}</ErrorNote>
          <SaveRow onSave={save} saving={saving} saved={savedAt && !error && <SavedNote>Saved at {savedAt.toLocaleTimeString()}</SavedNote>} />
        </>
      )}
    </Group>
  )
}

function ReportRecipientsSection({ locationId, recipients, setRecipients, canEdit }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  async function save() {
    setSaving(true); setError(null); setSavedAt(null)
    try {
      const report_recipients = recipients.split(',').map((s) => s.trim()).filter(Boolean)
      const res = await fetch('/api/settings/ads', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationId, report_recipients }),
      }).catch(noAnswer())
      const j = await res.json().catch(() => ({}))
      if (!j.success) throw new Error(j.error || 'Failed to save')
      setRecipients((j.report_recipients || []).join(', '))
      setSavedAt(new Date())
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Group title="Daily report recipients" hint="Who gets the daily ads performance email. Leave it empty to send no report for this studio.">
      {!canEdit ? (
        <p className={HINT}>{OWNERS_ONLY}</p>
      ) : (
        <>
          <Box
            label="Email addresses, separated by commas"
            value={recipients}
            onChange={(e) => setRecipients(e.target.value)}
            disabled={saving}
            placeholder="owner@example.com, manager@example.com"
          />
          <ErrorNote>{error}</ErrorNote>
          <SaveRow onSave={save} saving={saving} saved={savedAt && !error && <SavedNote>Saved at {savedAt.toLocaleTimeString()}</SavedNote>} />
        </>
      )}
    </Group>
  )
}

function ProviderCard({ locationId, provider, label, comingSoon, row, canEdit, onSaved }) {
  const [externalAccountId, setExternalAccountId] = useState(row?.external_account_id || '')
  const [accessToken, setAccessToken] = useState('')
  const [tokenEdited, setTokenEdited] = useState(false)
  const [isActive, setIsActive] = useState(row?.is_active ?? false)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null) // { success, name?, error? }

  async function save() {
    setSaving(true); setError(null); setSavedAt(null); setTestResult(null)
    try {
      const body = {
        locationId,
        provider,
        external_account_id: externalAccountId || null,
        is_active: isActive,
      }
      if (tokenEdited && accessToken) body.access_token = accessToken

      const res = await fetch('/api/settings/ads', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(noAnswer())
      const j = await res.json().catch(() => ({}))
      if (!j.success) throw new Error(j.error || 'Failed to save')

      setAccessToken('')
      setTokenEdited(false)
      setSavedAt(new Date())
      onSaved(j.data)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  async function testConnection() {
    setTesting(true); setTestResult(null)
    try {
      const res = await fetch('/api/settings/ads/test', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationId, provider }),
      }).catch(noAnswer('No answer came back, so the connection was not checked. Try again.'))
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.success) {
        setTestResult({ success: false, error: j.error || `Test connection failed (${res.status})` })
        return
      }
      setTestResult(j)
    } catch (e) {
      setTestResult({ success: false, error: e.message || 'Network error' })
    } finally {
      setTesting(false)
    }
  }

  return (
    <Group
      title={label}
      tag={comingSoon && <Tag tone="apricot">Sync coming soon</Tag>}
      hint={comingSoon && 'Config is saved now so it’s ready when TikTok sync ships — reporting isn’t wired up yet.'}
    >
      {!canEdit ? (
        <p className={HINT}>{OWNERS_ONLY}</p>
      ) : (
        <>
          <Box
            id={`${provider}-account-id`}
            label="Account ID"
            mono
            value={externalAccountId}
            onChange={(e) => setExternalAccountId(e.target.value)}
            placeholder={provider === 'meta' ? 'act_1234567890' : 'External account ID'}
          />
          <SecretField
            id={`${provider}-access-token`}
            label="Access token"
            isSet={!!row?.has_access_token}
            value={accessToken}
            onChange={(v) => { setAccessToken(v); setTokenEdited(true) }}
          />
          <SwitchRow
            label="Active"
            name={`Active: ${label}`}
            hint="Only active accounts are used for reporting sync."
            checked={isActive}
            onChange={setIsActive}
          />

          {row?.last_sync_error && <ErrorNote>Last sync error: {row.last_sync_error}</ErrorNote>}
          <p className={HINT}>
            Last synced: {row?.last_synced_at ? new Date(row.last_synced_at).toLocaleString() : 'Never'}
          </p>

          <ErrorNote>{error}</ErrorNote>
          {testResult && (testResult.success
            ? <p><SavedNote>Connected{testResult.name ? ` — ${testResult.name}` : ''}</SavedNote></p>
            : <ErrorNote>{testResult.error || 'Test connection failed'}</ErrorNote>)}

          <SaveRow onSave={save} saving={saving} saved={savedAt && !error && <SavedNote>Saved at {savedAt.toLocaleTimeString()}</SavedNote>}>
            <Button
              variant="secondary"
              onClick={testConnection}
              loading={testing}
              disabled={!row}
              title={!row ? 'Save the account before testing the connection' : undefined}
              className={TOUCH}
            >
              {testing ? 'Testing…' : 'Test connection'}
            </Button>
          </SaveRow>
        </>
      )}
    </Group>
  )
}
