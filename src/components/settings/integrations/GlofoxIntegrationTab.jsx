'use client'

// Glofox integration tab. Extracted from the monolithic LocationForm
// as part of SETTINGS.1. SECFIX.3b — saves through the masked,
// service-role PUT /api/locations/[id]/integrations/glofox (write-only
// secrets: a blank field keeps the stored value; the registry re-syncs
// in-handler). It never reads or writes locations from the browser.
// Existing helper
// /api/locations/[id]/glofox-memberships keeps powering the trial-
// membership dropdown.
//
// Auth: master + owner. Field semantics unchanged from LocationForm
// (GLOFOX1.6 + PIPELINE5.10 + GLOFOX3.1 — see comments below).

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { buildTrialOptions } from '@/lib/glofox-trial-options'
import { parseTrainerNames, formatTrainerNames } from '@/lib/glofox-trainer-names'
import { Tag } from '@/components/ui'
import { Box, CODE, ErrorNote, Group, HINT, NO_ANSWER, SavedNote, SaveRow, SecretField } from './parts'

export default function GlofoxIntegrationTab({ location, canEdit }) {
  const router = useRouter()
  const initial = location.settings?.glofox || {}

  const [branchId, setBranchId] = useState(initial.branch_id || '')
  // SECFIX.3b — the page hands this tab masked credentials (toClientLocation):
  // presence survives, the value does not. Inputs start blank and carry only
  // what the operator types.
  const [saved, setSaved] = useState({
    api_key: !!initial.api_key, api_token: !!initial.api_token, webhook_secret: !!initial.webhook_secret,
  })
  const [apiKey, setApiKey] = useState('')
  const [apiToken, setApiToken] = useState('')
  const [webhookSecret, setWebhookSecret] = useState('')
  const hasKey = !!apiKey.trim() || saved.api_key
  const [namespace, setNamespace] = useState(initial.namespace || '')
  const [trialKey, setTrialKey] = useState(
    initial.trial_membership_id && initial.trial_plan_code
      ? `${initial.trial_membership_id}:${initial.trial_plan_code}`
      : ''
  )
  const [hiddenClasses, setHiddenClasses] = useState(
    Array.isArray(initial.hidden_class_keywords)
      ? initial.hidden_class_keywords.join(', ')
      : (initial.hidden_class_keywords || '')
  )
  // STUDIO-KPI.4 — trainer-id → name overrides, edited as "id = Name"
  // lines. Backs the scorecard's per-coach floor table when the Glofox
  // API can't resolve a trainer id itself.
  const [trainerNames, setTrainerNames] = useState(formatTrainerNames(initial.trainer_names))
  const [seenTrainers, setSeenTrainers] = useState([])

  const [memberships, setMemberships] = useState([])
  const [membershipsLoading, setMembershipsLoading] = useState(false)
  const [membershipsFailed, setMembershipsFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  // Load trial-membership options when credentials are present.
  useEffect(() => {
    if (!branchId || !hasKey) { setMemberships([]); return }
    let cancelled = false
    async function load() {
      setMembershipsLoading(true)
      setMembershipsFailed(false)
      try {
        const r = await fetch(`/api/locations/${location.id}/glofox-memberships`, { cache: 'no-store' })
        const j = await r.json()
        if (cancelled) return
        // The route returns the catalogue under `memberships` (legacy
        // top-level key). Reading `j.data` (the wrong key) was the bug
        // that left the picker permanently empty.
        if (r.ok && j.success !== false) setMemberships(j.memberships || j.data || [])
        else setMembershipsFailed(true)
      } catch {
        // The picker still shows what we have stored.
        if (!cancelled) setMembershipsFailed(true)
      } finally {
        if (!cancelled) setMembershipsLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [location.id, branchId, hasKey])

  // Reference list: the trainer ids Glofox actually sent in the last 28
  // days + how each currently resolves. Without it the override field
  // is un-fillable — the opaque ids appear nowhere else in the UI.
  useEffect(() => {
    if (!branchId || !hasKey) { setSeenTrainers([]); return }
    let cancelled = false
    async function loadTrainers() {
      try {
        const r = await fetch(`/api/locations/${location.id}/glofox-trainers`, { cache: 'no-store' })
        const j = await r.json()
        if (!cancelled && r.ok && j.success) setSeenTrainers(j.data?.trainers || [])
      } catch {
        // Silently ignore — the textarea still works without the list.
      }
    }
    loadTrainers()
    return () => { cancelled = true }
  }, [location.id, branchId, hasKey])

  async function save() {
    setSaving(true); setError(null); setSavedAt(null)
    const [trialMembershipId, trialPlanCode] = trialKey ? trialKey.split(':') : ['', '']
    const hiddenList = hiddenClasses.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
    const body = {
      branch_id: branchId,
      namespace,
      trial_membership_id: trialMembershipId || '',
      trial_plan_code: trialPlanCode || '',
      hidden_class_keywords: hiddenList.length ? hiddenList : null,
      trainer_names: parseTrainerNames(trainerNames),
      ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
      ...(apiToken.trim() ? { api_token: apiToken.trim() } : {}),
      ...(webhookSecret.trim() ? { webhook_secret: webhookSecret.trim() } : {}),
    }
    let res
    let json = null
    try {
      res = await fetch(`/api/locations/${location.id}/integrations/glofox`, {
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
    setSaved({
      api_key: !!json.data?.has_api_key,
      api_token: !!json.data?.has_api_token,
      webhook_secret: !!json.data?.has_webhook_secret,
    })
    setApiKey(''); setApiToken(''); setWebhookSecret('')
    setSavedAt(new Date())
    router.refresh()
  }

  if (!canEdit) return <p className={HINT}>Only owners and masters can edit Glofox credentials.</p>

  return (
    <div className="space-y-5">
      <Group
        first
        title="Credentials"
        hint={(
          <>
            Glofox is where this studio&apos;s members and bookings come from. It needs all three of Branch ID, API Key
            and API Token. The webhook secret checks that messages really come from Glofox. The namespace is the value
            Glofox sends in <code className={CODE}>/Analytics/report</code> answers: without it, that report comes back empty.
          </>
        )}
      >
        <Box id="glofox-branch" label="Branch ID" mono value={branchId} onChange={(e) => setBranchId(e.target.value)} />
        <SecretField id="glofox-api-key" label="API Key" isSet={saved.api_key} value={apiKey} onChange={setApiKey} />
        <SecretField id="glofox-api-token" label="API Token" isSet={saved.api_token} value={apiToken} onChange={setApiToken} />
        <SecretField id="glofox-webhook-secret" label="Webhook Secret" isSet={saved.webhook_secret} value={webhookSecret} onChange={setWebhookSecret} />
        <p className={HINT}>Saved credentials are never shown. To disconnect Glofox, use Disconnect in the Integrations hub.</p>
        <Box
          id="glofox-namespace"
          label="Namespace"
          hint="Needed for /Analytics/report. Glofox provides it on request."
          mono
          value={namespace}
          onChange={(e) => setNamespace(e.target.value)}
        />
      </Group>

      <Group title="Classes and trials">
        <div>
          <Box
            as="select"
            id="glofox-trial"
            label="Trial membership"
            hint="Added when the CRM creates a Glofox account for a new contact, from a booking or an event sign-up."
            value={trialKey}
            onChange={(e) => setTrialKey(e.target.value)}
          >
            <option value="">None</option>
            {buildTrialOptions(memberships, trialKey).map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </Box>
          {membershipsLoading && <p role="status" className={`mt-1 ${HINT}`}>Loading membership list…</p>}
          {membershipsFailed && (
            <p role="status" className="mt-1 text-sm text-tone-apricot-ink">Could not load the membership list just now, so only the saved choice is listed.</p>
          )}
        </div>
        <Box
          as="textarea"
          id="glofox-hidden"
          label="Hide classes from public booking"
          hint="Words from class names, separated by commas or on their own lines. A class whose name contains one is not shown on the public /start page and can't be booked there (for example EL1TES, OPEN GYM). Capitals don't matter. Leave blank to show every class."
          rows={2}
          placeholder="EL1TES, OPEN GYM"
          value={hiddenClasses}
          onChange={(e) => setHiddenClasses(e.target.value)}
        />
        <div>
          <Box
            as="textarea"
            id="glofox-trainers"
            label="Trainer names"
            hint="One per line: trainerId = Name. Glofox sends only an id for each class's trainer. This list turns the ids into the coach names on the Studio scorecard, and a name here wins over the one Glofox gives."
            mono
            rows={3}
            placeholder="<24-character trainer id> = Coach name"
            value={trainerNames}
            onChange={(e) => setTrainerNames(e.target.value)}
          />
          {seenTrainers.length > 0 && (
            <div className="mt-3">
              <p className="text-sm font-medium text-un1t-text">Seen in the timetable (last 28 days)</p>
              <ul className="mt-1 divide-y divide-un1t-border">
                {seenTrainers.map((tr) => (
                  <li key={tr.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                    <span className="min-w-0 break-all font-mono text-un1t-subtle">{tr.id}</span>
                    {tr.name
                      ? <span className="text-un1t-text">{tr.name} <span className="text-un1t-subtle">({tr.source === 'override' ? 'mapped here' : 'from Glofox'}, {tr.classes} classes)</span></span>
                      : <span className="flex flex-wrap items-center gap-2 text-un1t-subtle"><Tag tone="apricot">No name yet</Tag> add a line above ({tr.classes} classes)</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Group>

      <ErrorNote>{error}</ErrorNote>
      <SaveRow onSave={save} saving={saving} saved={savedAt && !error && <SavedNote>Saved at {savedAt.toLocaleTimeString()}</SavedNote>} />
    </div>
  )
}
