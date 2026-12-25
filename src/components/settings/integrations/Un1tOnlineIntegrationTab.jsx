'use client'

// un1t.online integration tab (UN1TSYNC.7) — Hatch Street's gym platform.
//
// Talks only to /api/locations/[id]/un1t-online (GET status, PUT connect,
// DELETE disconnect) and .../sync (POST, "Sync now"). All three are
// owner/master at this studio, service-role, and masked: the token is typed
// into a write-only password field, posted, and cleared; no response carries
// it back, so nothing here can render it.
//
// The sync only READS from un1t.online. Writes (booking, cancelling, the
// trial, accounts) are off until a master switches them on in the Writes
// section (UN1TWRITE.12, masters only: the GET carries `write` only for them).
// While writes are off, a token that can change data is flagged, because a
// read-only one is safer; with writes on, the token needs those permissions.

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { PlugZap, RefreshCw, Unplug } from 'lucide-react'
import { Button, Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { SwitchRow } from '../../staff-form/parts'
import { DEFAULT_APP_SECTION_COPY } from '@/lib/un1t-online-app-links'
import ClassCoachSyncCard from './ClassCoachSyncCard'
import { Box, ErrorNote, Group, HINT, SavedNote, TOUCH } from './parts'

const DAY_MS = 24 * 60 * 60 * 1000
const EXPIRY_WARN_DAYS = 30

const UNKNOWN_CHIP = { label: 'Unknown', tone: 'neutral' }
const SOURCE_NOT_SET_NOTE = 'Connected, but this studio\'s membership source was not switched to un1t.online. Set it on the Membership source card.'

const STATUS_CHIP = {
  connected: { label: 'Connected', tone: 'mint' },
  action_needed: { label: 'Action needed', tone: 'apricot' },
  error: { label: 'Error', tone: 'rose' },
}

const RUN_TONE = { ok: 'mint', error: 'rose' }

// What is said when a request got no answer: the outcome is not known.
const LOST = {
  save: 'No answer came back, so this may not be saved. What you typed is still here. Check your connection and try again.',
  connect: 'No answer came back, so it is not known whether un1t.online was connected. The token you pasted is still here. Check your connection and try again.',
  sync: 'No answer came back, so it is not known whether the sync ran. Reload the page to see the last sync.',
  disconnect: 'No answer came back, so it is not known whether un1t.online was disconnected. Reload the page to check.',
}

const APP_LINK_FIELDS = [
  ['ios_url', 'App Store link', 'https://apps.apple.com/...', 'input'],
  ['android_url', 'Google Play link', 'https://play.google.com/...', 'input'],
  ['heading', 'App section heading', DEFAULT_APP_SECTION_COPY.heading, 'input'],
  ['body', 'App section text', DEFAULT_APP_SECTION_COPY.body, 'textarea'],
]

const PAYMENT_LINK_FIELDS = [
  ['template_name', 'WhatsApp template name', 'input'],
  ['whatsapp_text', 'WhatsApp message', 'textarea'],
  ['button_text', 'Button text', 'input'],
  ['page_title_new', 'Page title (new customer)', 'input'],
  ['page_title_existing', 'Page title (existing customer)', 'input'],
  ['paid_heading', 'Paid heading', 'input'],
  ['paid_text', 'Already paid text', 'textarea'],
  ['confirming_text', 'Confirming payment text', 'textarea'],
  ['set_password_text', 'Set password text', 'textarea'],
  ['continue_button', 'Continue button', 'input'],
  ['not_you_text', 'Not you text', 'input'],
  ['retry_later_text', 'Try again later text', 'input'],
  ['expired_text', 'Expired link text', 'textarea'],
  ['unavailable_text', 'Payment system unavailable text', 'textarea'],
  ['help_text', 'Account help text', 'textarea'],
  ['set_password_email_subject', 'Set password email subject ({studio} = studio name)', 'input'],
  ['set_password_email_body', 'Set password email text ({studio} = studio name)', 'textarea'],
]

const WELCOME_SWITCHES = [
  ['un1t_sends_welcome', 'un1t.online sends its own welcome email', 'Then the CRM does not send its account email.'],
  ['un1t_welcome_sets_login', 'That welcome email lets them set a password', 'Then the CRM does not ask un1t.online for a set-password code either.'],
  ['un1t_sends_booking_confirmation', 'un1t.online confirms bookings itself', 'Then the CRM does not send its booking confirmation.'],
]

function describePermissions(p) {
  if (p?.unreadable) return 'Write permissions could not be checked just now.'
  if (p?.not_connected) return 'Connect a token first.'
  if (p?.wrong_studio) return 'This token is for a different un1t.online studio.'
  if (p?.all_present) return 'Write permissions: all present'
  return `Write permissions missing: ${(p?.missing || []).join(', ')}`
}

// `zone` is the studio's own IANA zone when the page supplies it; otherwise the
// browser's, never a hard-coded one.
function formatWhen(iso, zone) {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString('en-IE', { timeZone: zone || undefined, dateStyle: 'medium', timeStyle: 'short' })
}

function describeExpiry(expiresAt, nowMs, zone) {
  if (!expiresAt) return { text: 'No expiry', expiring: false, expired: false }
  const ms = new Date(expiresAt).getTime()
  if (Number.isNaN(ms)) return { text: 'Expiry unknown', expiring: false, expired: false }
  const when = formatWhen(expiresAt, zone)
  const days = Math.ceil((ms - nowMs) / DAY_MS)
  if (days <= 0) return { text: `Expired ${when}`, expiring: true, expired: true }
  const left = days === 1 ? '1 day left' : `${days} days left`
  return { text: `Expires ${when} (${left})`, expiring: days <= EXPIRY_WARN_DAYS, expired: false }
}

function describeCounts(counts) {
  const pulled = counts?.pulled
  if (!pulled || typeof pulled !== 'object') return null
  const parts = Object.entries(pulled).map(([name, n]) => `${name} ${n}`)
  return parts.length ? parts.join(', ') : null
}

// Contact matching, from the run's counts: how many members became contacts
// and how many could not be matched (those need a human).
function describeContacts(counts) {
  const c = counts?.contacts
  if (!c || typeof c !== 'object') return null
  const n = (v) => (Number.isFinite(v) ? v : 0)
  return `${n(c.created)} created, ${n(c.attached_by_email)} attached, ${n(c.failed)} failed, ${n(c.conflict)} conflicts, ${n(c.ambiguous_email)} ambiguous emails`
}

export default function Un1tOnlineIntegrationTab({ location, canEdit }) {
  const router = useRouter()
  const [ask, askDialog] = useAsk()

  const [state, setState] = useState({ loading: true, data: null, error: null })
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(null) // 'connect' | 'sync' | 'disconnect'
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  // PUT said the connect saved but membership_source did not move to un1t_online.
  const [sourceNotSet, setSourceNotSet] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/locations/${location.id}/un1t-online`)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setState({ loading: false, data: null, error: json?.error || `Could not load (${res.status})` })
        return
      }
      setState({ loading: false, data: json.data, error: null })
    } catch (e) {
      setState({ loading: false, data: null, error: `Could not load the un1t.online connection just now: ${e?.message || 'network error'}. Reload the page to try again.` })
    }
  }, [location.id])

  useEffect(() => { load() }, [load])

  // `send` makes the request; each fetch below names its /api/locations/${id}
  // path literally (tests/location-settings-target.test.js scans for that).
  async function call(send, lost) {
    let res
    let json = null
    try {
      res = await send()
      json = await res.json().catch(() => null)
    } catch {
      return { ok: false, error: lost }
    }
    if (!res.ok || !json?.success) return { ok: false, error: json?.issues?.[0]?.message || json?.message || json?.error || `Request failed (${res.status})` }
    return { ok: true, json }
  }

  async function connect(e) {
    e.preventDefault()
    const value = token.trim()
    if (!value) { setError('Paste the API token from un1t.online first.'); return }
    setBusy('connect'); setError(null); setNotice(null)
    const r = await call(() => fetch(`/api/locations/${location.id}/un1t-online`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: value }),
    }), LOST.connect)
    setBusy(null)
    if (!r.ok) { setError(r.error); return }
    setToken('')
    setSourceNotSet(r.json.data?.membership_source_set === false)
    // The connect answer has no write block; keep what the tab already shows.
    setState((s) => ({ loading: false, data: { ...r.json.data, write: s.data?.write, writes_enabled: s.data?.writes_enabled }, error: null }))
    setNotice('Connected.')
    router.refresh()
  }

  async function syncNow() {
    setBusy('sync'); setError(null); setNotice(null)
    const r = await call(() => fetch(`/api/locations/${location.id}/un1t-online/sync`, { method: 'POST' }), LOST.sync)
    if (!r.ok) { setBusy(null); setError(r.error); return }
    const result = r.json.data || {}
    if (result.ok) setNotice('Sync finished.')
    else if (result.reason === 'in_progress') setNotice('A sync is already running for this studio. It will finish in a moment.')
    else setError(`Sync failed (${result.reason || 'unknown'}).`)
    await load()
    setBusy(null)
    router.refresh()
  }

  // Write-setting saves run one after another (each is a read-modify-write
  // of the studio's settings) and never disable the controls, so a click made
  // while an earlier save is in flight is queued, not lost.
  const saveChain = useRef(Promise.resolve())
  function saveWrite(patch) {
    saveChain.current = saveChain.current.then(() => doSaveWrite(patch)).catch(() => {})
    return saveChain.current
  }
  async function doSaveWrite(patch) {
    setError(null); setNotice(null)
    const r = await call(() => fetch(`/api/locations/${location.id}/un1t-online`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }), LOST.save)
    if (!r.ok) { setError(r.error); return }
    setState((s) => {
      const next = { ...(s.data?.write || {}), ...(r.json.data?.write || {}) }
      return { ...s, data: { ...s.data, write: next, writes_enabled: !!next.writes_enabled } }
    })
    setNotice('Saved.')
  }

  async function disconnect() {
    if (!(await ask({
      title: 'Disconnect un1t.online?',
      body: 'The token is deleted and the sync stops. Existing data stays.',
      confirmLabel: 'Disconnect un1t.online',
      danger: true,
    }))) return
    setBusy('disconnect'); setError(null); setNotice(null)
    const r = await call(() => fetch(`/api/locations/${location.id}/un1t-online`, { method: 'DELETE' }), LOST.disconnect)
    setBusy(null)
    if (!r.ok) { setError(r.error); return }
    setSourceNotSet(false)
    setState({ loading: false, data: { connected: false, status: 'not_connected', last_run: null }, error: null })
    router.refresh()
  }

  const { loading, data } = state
  if (loading) return <Loading inline size="sm" />

  const connected = !!data?.connected
  const chip = STATUS_CHIP[data?.status] || (data?.status ? { ...UNKNOWN_CHIP, label: data.status } : UNKNOWN_CHIP)
  const expiry = connected ? describeExpiry(data.expires_at, Date.now(), location.timezone) : null
  const run = data?.last_run || null
  const runCounts = describeCounts(run?.counts)
  const contactCounts = describeContacts(run?.counts)
  const shownError = error || state.error
  const write = data?.write && !data.write.unreadable ? data.write : null

  // A box saves when it is left, and only if it changed. What was typed stays
  // in it when the save fails; a saved value redraws it.
  const savedOnLeave = (group, key, props) => {
    const stored = write[group]?.[key] || ''
    return {
      key: `${key}:${stored}`,
      defaultValue: stored,
      onBlur: (e) => {
        const v = e.target.value.trim()
        if (v !== stored) saveWrite({ [group]: { [key]: v === '' ? null : v } })
      },
      ...props,
    }
  }

  return (
    <div className="space-y-5">
      <p className={`max-w-prose ${HINT}`}>
        Syncs members, subscriptions, payments and bookings from un1t.online every 15 minutes.
        Create an API token there (Settings, API tokens) with the Read-only preset and paste it below.
      </p>

      <ErrorNote>{shownError}</ErrorNote>
      {sourceNotSet && connected && <NoteStrip tone="apricot">{SOURCE_NOT_SET_NOTE}</NoteStrip>}
      {notice && !shownError && <SavedNote>{notice}</SavedNote>}

      {connected && (
        <Group title={data.studio_title} tag={<Tag tone={chip.tone}>{chip.label}</Tag>}>
          <div className="space-y-1 text-sm text-un1t-subtle">
            <p>Token: {data.token_name || 'unnamed'} · {data.permissions_count} {data.permissions_count === 1 ? 'permission' : 'permissions'}</p>
            <p
              data-testid="un1t-expiry"
              data-expiring={expiry.expiring ? 'true' : 'false'}
              className={expiry.expiring ? 'font-medium text-tone-apricot-ink' : undefined}
            >
              {expiry.text}
            </p>
            {data.last_error && <p className="text-un1t-danger">Last error: {data.last_error}</p>}
          </div>
          {data.has_write_permissions && !data.writes_enabled && !write?.writes_enabled && (
            <NoteStrip tone="apricot">
              This token can change data on un1t.online. The CRM only reads, so a read-only token is safer: create one with the Read-only preset and paste it here.
            </NoteStrip>
          )}
        </Group>
      )}

      {run && (
        <Group
          data-testid="un1t-last-run"
          title={`Last sync: ${formatWhen(run.started_at, location.timezone) || 'unknown time'}`}
          tag={<Tag tone={RUN_TONE[run.status] || 'apricot'}>{run.status}</Tag>}
        >
          <div className="space-y-1 break-words text-sm text-un1t-subtle">
            {runCounts && <p>Pulled: {runCounts}</p>}
            {contactCounts && <p data-testid="un1t-contact-counts">Contacts: {contactCounts}</p>}
            {run.first_error && <p className="text-un1t-danger">{run.first_error}</p>}
          </div>
        </Group>
      )}

      {canEdit ? (
        <form onSubmit={connect} className="space-y-3 border-t border-un1t-border pt-5">
          <Box
            id="un1t-online-token"
            label="API token"
            type="password"
            autoComplete="new-password"
            mono
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={connected ? 'Saved (hidden). Paste a new token to replace it.' : 'un1t_…'}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" icon={PlugZap} loading={busy === 'connect'} disabled={busy !== null} className={TOUCH}>
              {busy === 'connect' ? 'Connecting…' : 'Connect'}
            </Button>
            {connected && (
              <>
                <Button variant="secondary" icon={RefreshCw} loading={busy === 'sync'} disabled={busy !== null} onClick={syncNow} className={TOUCH}>
                  {busy === 'sync' ? 'Syncing…' : 'Sync now'}
                </Button>
                <Button variant="danger" icon={Unplug} loading={busy === 'disconnect'} disabled={busy !== null} onClick={disconnect} className={TOUCH}>
                  Disconnect
                </Button>
              </>
            )}
          </div>
        </form>
      ) : (
        // A failed read says so above; it is never "Not connected".
        !connected && !state.error && <p className={HINT}>Not connected. Only owners can connect un1t.online.</p>
      )}

      {write && (
        <div data-testid="un1t-writes" className="space-y-5">
          <Group title="Writes" hint="Each choice saves as you make it. A box saves when you leave it.">
            <SwitchRow
              label="Allow the CRM to write to un1t.online"
              checked={!!write.writes_enabled}
              onChange={(on) => saveWrite({ writes_enabled: on })}
            />
            <p className={write.permissions?.all_present ? 'text-sm text-tone-mint-ink' : 'text-sm text-tone-apricot-ink'}>
              {describePermissions(write.permissions)}
            </p>
            <SwitchRow
              label="Take new people through un1t.online"
              hint={write.writes_enabled
                ? 'The website class form and the WhatsApp booking flow create the account, give the free trial and book the class in un1t.online.'
                : 'Turn writes on first.'}
              checked={!!write.funnel_enabled}
              disabled={!write.writes_enabled}
              onChange={(on) => saveWrite({ funnel_enabled: on })}
            />
            <Box
              as="select"
              id="un1t-trial-product"
              label="Trial product"
              hint="Only active, free, one-time products are listed."
              value={write.trial_product_id || ''}
              onChange={(e) => saveWrite({ trial_product_id: e.target.value || null })}
            >
              <option value="">Not set</option>
              {(write.trial_products || []).map((p) => <option key={p.un1t_id} value={p.un1t_id}>{p.title}</option>)}
            </Box>
            <Box
              as="textarea"
              id="un1t-hidden-keywords"
              label="Classes to hide from new people"
              hint="Words separated by commas. A class whose name contains one is not offered to new people."
              rows={2}
              key={write.hidden_class_keywords || ''}
              defaultValue={write.hidden_class_keywords || ''}
              onBlur={(e) => { if (e.target.value !== (write.hidden_class_keywords || '')) saveWrite({ hidden_class_keywords: e.target.value }) }}
            />
          </Group>

          <Group title="Who sends what">
            {WELCOME_SWITCHES.map(([key, label, hint]) => (
              <SwitchRow
                key={key}
                label={label}
                hint={hint}
                checked={!!write[key]}
                disabled={key === 'un1t_welcome_sets_login' && !write.un1t_sends_welcome}
                onChange={(on) => saveWrite({ [key]: on })}
              />
            ))}
          </Group>

          <Group title="App download links in the emails" hint="Links must start with https://. With no link, the emails leave the app section out.">
            {APP_LINK_FIELDS.map(([key, label, placeholder, kind]) => {
              const { key: reactKey, ...box } = savedOnLeave('app_links', key, {
                id: `un1t-app-${key}`,
                label,
                placeholder,
                as: kind,
                ...(kind === 'textarea' ? { rows: 3 } : { type: key === 'heading' ? 'text' : 'url' }),
              })
              return <Box key={reactKey} {...box} />
            })}
          </Group>

          <Group
            title="Payment links"
            hint={(
              <>
                Send payment links from a contact&apos;s Hatch card. Outside WhatsApp&apos;s 24-hour window the message uses this approved UTILITY template; its button URL must be https://&lt;your customer site&gt;/buy/{'{{1}}'}.
                Leave a field blank to use the default shown in it. Use {'{first_name}'}, {'{studio}'} and {'{product}'} where the default does.
              </>
            )}
          >
            {PAYMENT_LINK_FIELDS.map(([key, label, kind]) => {
              const { key: reactKey, ...box } = savedOnLeave('payment_link', key, {
                id: `un1t-paylink-${key}`,
                label,
                placeholder: key === 'template_name' ? 'approved_template_name' : (write.payment_link_defaults?.[key] || ''),
                maxLength: key === 'template_name' ? 512 : 1000,
                as: kind,
                ...(kind === 'textarea' ? { rows: 2 } : {}),
              })
              return <Box key={reactKey} {...box} />
            })}
          </Group>
        </div>
      )}

      {write && connected && <ClassCoachSyncCard locationId={location.id} writesEnabled={!!write.writes_enabled} />}
      {askDialog}
    </div>
  )
}
