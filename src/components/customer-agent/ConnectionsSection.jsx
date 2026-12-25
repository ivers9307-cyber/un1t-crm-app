'use client'

import { useState, useEffect, useCallback } from 'react'
import { Button, Loading, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { SwitchRow } from '@/components/staff-form/parts'
import ReadFailedNote from '@/components/settings/ReadFailedNote'
import { Box, ErrorNote, Group, HINT, NO_ANSWER, SavedNote, SaveRow, TOUCH } from '@/components/settings/integrations/parts'
import { hubManageHref, HUB_PATH } from '@/lib/integrations-hub-links'

// RADAR-AGENT.0b / IG-HOME.1 — per-location channel connections.
// Home is the Integrations hub's Instagram drawer (Settings → Integrations →
// Instagram → Manage, INTEGONE.1; the per-location Integrations tab strip
// before), rendered with `embedded` so only the Instagram card shows. The full standalone
// section (heading + WhatsApp pointer card) remains for any other
// callers. Secrets come back masked from the API and are only
// overwritten when re-typed; docs/instagram-setup.md is the runbook.

const IG_FIELDS = [
  { key: 'display_name', label: 'Instagram handle / name', placeholder: '@un1t_stillorgan', secret: false, full: true },
  { key: 'external_account_id', label: 'Instagram professional account ID', placeholder: '17841...', secret: false },
  { key: 'app_id', label: 'Instagram app ID', placeholder: '2691...', secret: false },
  { key: 'page_id', label: 'Facebook Page ID (not used by Instagram Login — leave blank)', placeholder: '', secret: false },
  { key: 'access_token', label: 'Instagram access token (from the app dashboard / business login)', placeholder: 'IG...', secret: true },
  { key: 'app_secret', label: 'Instagram app secret (also set as INSTAGRAM_APP_SECRET env)', placeholder: 'paste to set', secret: true },
]

// CHANNELREAD.1 — which Instagram row the card acts on. The GET lists rows
// newest-first by updated_at, and an INACTIVE row (the old POST's supersede
// left them behind) can be newer than the live one. Picking it was not
// cosmetic: Update PATCHes the picked row with is_active: true, and the PATCH
// route then deactivates every OTHER active row, i.e. the live connection.
//   active    the newest ACTIVE row: the only row Update/Disconnect touch.
//   previous  when no row is active, the newest inactive one. It is used
//             ONLY to prefill the non-secret fields for a reconnect; the
//             card still says Not connected and Save POSTs a new row, which
//             the server refuses (409) if a live connection appeared since
//             this read. Re-activating it by PATCH would instead deactivate
//             whatever went live meanwhile.
function pickInstagram(connections) {
  const ig = connections.filter(c => c.platform === 'instagram')
  const active = ig.find(c => c.is_active !== false) || null
  return { active, previous: active ? null : (ig[0] || null) }
}

function reconnectPrefill(row) {
  if (!row) return {}
  const out = {}
  for (const f of IG_FIELDS) if (!f.secret && row[f.key]) out[f.key] = row[f.key]
  return out
}

// `onChanged` (optional): fired after a successful Instagram connect/update
// or disconnect so a host surface (the Integrations hub drawer) can re-grade
// its own card. The component's own `load()` still refreshes the in-card
// state either way; onChanged is purely a notify-up hook.
export default function ConnectionsSection({ locationId, locationName, embedded = false, onChanged }) {
  // CHANNELREAD.1 — three states, never two:
  //   'loading'  the first read is in flight;
  //   'ready'    the read SUCCEEDED, so `connections` is the truth
  //              ([] really means nothing is connected);
  //   'unknown'  the read failed. It renders NO token form and NO
  //              Connect / Update / Disconnect. Save used to take the POST
  //              (create) branch whenever the list was empty, and after a
  //              failed read the list was empty over a LIVE connection.
  // A failed re-read (e.g. right after a save) also goes to 'unknown': the
  // last good list is exactly what a create just made stale.
  const [readState, setReadState] = useState('loading')
  const [connections, setConnections] = useState([])
  const [draft, setDraft] = useState({})
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(null)
  const [error, setError] = useState(null)
  // MIANITS — Mia's per-channel switch is owner-only (owner at this studio, or
  // master); the GET says whether this caller may flip it. Fails closed.
  const [canEditAgent, setCanEditAgent] = useState(false)

  // `keep` (optional): fields the operator typed, laid over the re-read row.
  // Used after a 409, where the card learns a connection exists and switches
  // to Update; losing the token they just pasted would make them paste again.
  const load = useCallback(async (keep = null) => {
    if (!locationId) return
    try {
      const res = await fetch(`/api/locations/${locationId}/channels`)
      const j = await res.json()
      if (!res.ok || j?.success !== true || !Array.isArray(j.connections)) {
        throw new Error(j?.error || `HTTP ${res.status}`)
      }
      setConnections(j.connections)
      setCanEditAgent(j.can_edit_agent === true)
      const { active, previous } = pickInstagram(j.connections)
      setDraft({ ...(active ? { ...active } : reconnectPrefill(previous)), ...(keep || {}) })
      setReadState('ready')
    } catch {
      setConnections([])
      setCanEditAgent(false)
      setDraft({})
      setReadState('unknown')
    }
  }, [locationId])

  useEffect(() => { load() }, [load])

  const igConn = pickInstagram(connections).active

  function setField(k, v) { setDraft(d => ({ ...d, [k]: v })) }

  // The form fields the operator actually filled in (a masked secret echoed
  // back by the API is not "typed"). Empty ones are dropped so they never
  // blank the re-read row's values.
  function typedFields(d) {
    const out = {}
    for (const f of IG_FIELDS) {
      const v = d[f.key]
      if (v === undefined || v === null || v === '') continue
      if (f.secret && String(v).startsWith('••')) continue
      out[f.key] = v
    }
    if (d.agent_enabled !== undefined) out.agent_enabled = d.agent_enabled
    return out
  }

  async function saveInstagram() {
    if (readState !== 'ready') return // never write over a state we could not read
    setSaving(true); setError(null)
    try {
      const payload = { platform: 'instagram', is_active: true }
      for (const f of IG_FIELDS) {
        const v = draft[f.key]
        if (f.secret) {
          if (v && !String(v).startsWith('••')) payload[f.key] = v
        } else if (v !== undefined) {
          payload[f.key] = v
        }
      }
      payload.agent_enabled = !!draft.agent_enabled
      const url = igConn
        ? `/api/locations/${locationId}/channels/${igConn.id}`
        : `/api/locations/${locationId}/channels`
      const method = igConn ? 'PATCH' : 'POST'
      const res = await fetch(url, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      const j = await res.json()
      if (j.success) { setSavedAt(Date.now()); await load(); onChanged?.() }
      else {
        setError(j.error || 'Failed to save')
        // 409 already_connected: a connection exists that this card did not
        // know about. Re-read so the card shows it and offers Update.
        if (res.status === 409) await load(typedFields(draft))
      }
    } catch { setError(NO_ANSWER) }
    finally { setSaving(false) }
  }

  async function disconnectInstagram() {
    if (!igConn) return
    setError(null); setSavedAt(null)
    let problem = null
    try {
      const res = await fetch(`/api/locations/${locationId}/channels/${igConn.id}`, { method: 'DELETE' })
      if (!res.ok) problem = (await res.json().catch(() => ({}))).error || 'Instagram was not disconnected. Try again.'
    } catch {
      problem = 'No answer came back, so it is not known whether Instagram was disconnected. What is shown here was read again just now.'
    }
    await load()
    setError(problem)
    onChanged?.()
  }

  if (readState === 'loading') return <Loading inline label="Loading connections…" />

  const igLive = !!(igConn && igConn.has_access_token)
  // A saved token is not proof it works: a problem on the row wins (IGQUIET.1).
  const igProblem = igLive && (igConn.status === 'error' || igConn.status === 'action_needed')
  const igChip = !igLive ? { text: 'Not connected', tone: 'neutral' }
    : igConn.status === 'error' ? { text: 'Error', tone: 'rose' }
      : igProblem ? { text: 'Action needed', tone: 'apricot' }
        : { text: 'Connected', tone: 'mint' }

  const unknownCard = (
    <Group first title="Instagram" tag={<Tag tone="apricot">Could not load</Tag>}>
      <ReadFailedNote what="the Instagram connection" onRetry={load} />
    </Group>
  )

  const connectedCard = (
    <Group
      first
      title="Instagram"
      tag={<Tag tone={igChip.tone}>{igChip.text}</Tag>}
      action={igConn && <Button variant="danger" size="sm" onClick={disconnectInstagram} className={TOUCH}>Disconnect</Button>}
      hint={(
        <>
          Connect this studio&apos;s Instagram via the Instagram Login API: add the account under the
          Instagram app&apos;s API setup page and paste its token here (docs/instagram-setup.md has the
          full runbook). Tokens refresh automatically each week. (A one-click business login can be
          added later — for now these are entered manually.)
        </>
      )}
    >
      {igProblem && igConn.last_error && <p className="break-words text-sm font-medium text-un1t-text">{igConn.last_error}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        {IG_FIELDS.map(f => (
          <Box
            key={f.key}
            label={f.label}
            className={f.full ? 'sm:col-span-2' : ''}
            type={f.secret ? 'password' : 'text'}
            value={draft[f.key] || ''}
            onChange={e => setField(f.key, e.target.value)}
            placeholder={f.placeholder}
            autoComplete="off"
          />
        ))}
      </div>

      <SwitchRow
        label="Mia auto-replies on Instagram"
        hint="Off by default. Inbound DMs still land in the inbox and notify staff — Mia only answers when this is on."
        checked={!!draft.agent_enabled}
        disabled={!canEditAgent}
        onChange={on => setField('agent_enabled', on)}
      />
      {!canEditAgent && <p className={HINT}>Only an owner can switch Mia on or off.</p>}

      <ErrorNote>{error}</ErrorNote>
      <SaveRow
        onSave={saveInstagram}
        saving={saving}
        label={igConn ? 'Update Instagram' : 'Connect Instagram'}
        saved={savedAt && !error && <SavedNote />}
      />
    </Group>
  )

  const instagramCard = readState === 'unknown' ? unknownCard : connectedCard

  if (embedded) return instagramCard

  return (
    <section className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-un1t-text">Connections</h2>
        <p className={HINT}>
          The channels this studio&apos;s agent answers on{locationName ? ` — ${locationName}` : ''}. Each location
          connects its own accounts.
        </p>
      </div>

      {/* WhatsApp — managed in the Integrations hub's WhatsApp drawer (INTEGONE.1) */}
      <div className="flex items-center justify-between gap-3 border-y border-un1t-border py-3 text-sm">
        <div>
          <p className="font-medium text-un1t-text">WhatsApp</p>
          <p className="text-un1t-subtle">Managed under Settings → Integrations → WhatsApp.</p>
        </div>
        <a href={locationId ? hubManageHref(locationId, 'whatsapp') : HUB_PATH} className={TEXT_LINK}>Manage</a>
      </div>

      {instagramCard}
    </section>
  )
}
