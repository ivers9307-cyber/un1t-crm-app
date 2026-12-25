'use client'

// WAORGNUMBER.1 (Task 5, R8) — the organisation's WhatsApp numbers.
//
// A number belongs to the ORGANISATION and is switched on per studio. This is
// where an organisation admin (or a master) adds, edits and removes them,
// chooses a number's HOME studio (where new-enquiry threads and coexistence
// history land) and runs Embedded Signup. It holds what the studio's
// integrations tab used to: the add form, the edit form and the Embedded
// Signup card (the card stays its own module, imported by this page).
//
// Tokens are NEVER returned in plain by the API, and the stored token is
// never shown (the API returns a fixed mask; N8NECHO.1). Editing the token
// requires pasting the new full value; the field starts empty and is only
// sent on the wire when non-empty.
//
// Routes: /api/organizations/[id]/whatsapp/numbers (+ [numberId], and
// embedded-signup in the card). A new number is switched on at its home
// studio by the database; every other studio switches it on from its own
// integrations tab.

import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { Button, Loading, Tag } from '@/components/ui'
import { useAsk } from '@/components/use-ask'
import { TEXT_LINK } from '@/components/field-classes'
import { effectiveHistorySyncStatus } from '@/lib/whatsapp-coexistence'
import { ACTIVE_CHECKBOX_LABEL, removeNumberConfirm, deactivateNumberConfirm } from '@/lib/whatsapp-number-copy'
import { ConnectWhatsAppCard } from '@/components/settings/integrations/ConnectWhatsAppCard'
import { Row } from '@/components/settings/integrations/WhatsAppFieldRow'
import ReadFailedNote from '@/components/settings/ReadFailedNote'
import { SwitchRow, NOTE_BOX } from '../../staff-form/parts'
import { CODE, ErrorNote, FULL as INPUT, HINT, noAnswer, SavedNote, TOUCH } from '../integrations/parts'

const REMOVE_NOT_KNOWN = 'No answer came back, so it is not known whether the number was removed. Reload the page to check.'
// The first question of a warning is the dialog's title, the rest its body.
const split = (text) => { const i = text.indexOf('? ') + 1; return { title: text.slice(0, i), body: text.slice(i + 1) } }

const HISTORY_SYNC_NOTES = {
  pending: 'History: importing recent chats…',
  importing: 'History: importing recent chats…',
  imported: 'History imported',
  complete: 'History imported',
  declined: 'History sharing was declined',
  expired: 'History import window expired',
  request_failed: 'History import request failed — connect the number again within 24 hours to retry',
}

export const FIELD_HELP = {
  phone_number_id: 'Meta\'s PHONE_NUMBER_ID for this number. Find it under Meta Business → WhatsApp → API Setup.',
  business_account_id: 'WhatsApp Business Account ID (WABA). Required for template management.',
  app_id: 'Meta App ID. Required for the template media-upload flow.',
  access_token: 'Permanent system-user access token. Generated via Meta Business Manager → Users → System Users.',
  // ORGCONTACTS.0 (spec §3.2): the home studio named for what it decides.
  home_location_id: 'Unknown senders, Meta-made templates and chat-opener edits belong to this studio.',
}

export default function OrgWhatsAppNumbers({ organizationId, organizationName, locations }) {
  // CHANNELREAD.1 — `numbers` is null until a read SUCCEEDS, and a failed read
  // puts it back to null: no "No numbers", no Add, no Connect card over a list
  // we could not read. `error` stays for the row actions, which report through it.
  const [numbers, setNumbers] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [adding, setAdding] = useState(false)
  const [expandedId, setExpandedId] = useState(null)

  const base = `/api/organizations/${organizationId}/whatsapp`

  // silent: refresh in place without the loading flip — the Connect card lives
  // inside the `loading ?` conditional, so a non-silent reload would unmount it
  // and its success chip mid-celebration.
  async function load({ silent = false } = {}) {
    if (!silent) setLoading(true)
    setError(null)
    try {
      const res = await fetch(`${base}/numbers`)
      const j = await res.json()
      if (!res.ok || !j.success || !Array.isArray(j.numbers)) throw new Error(j.error || 'Failed to load numbers')
      setNumbers(j.numbers)
    } catch {
      setNumbers(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <div>
        <p className={`max-w-prose ${HINT}`}>
          These numbers belong to {organizationName || 'the organisation'}. Each one is switched on at its home
          studio when you add it, and each studio switches numbers on or off, and chooses its default, from its own
          Integrations tab.
        </p>
        <p className={`mt-2 max-w-prose ${HINT}`}>
          Coexistence (linking an existing WhatsApp Business mobile number) requires Meta-side
          approval on our Tech Provider account.{' '}
          <a
            href="https://developers.facebook.com/docs/whatsapp/embedded-signup/custom-flows/onboarding-business-app-users/"
            target="_blank"
            rel="noopener noreferrer"
            className={TEXT_LINK}
          >
            Meta docs
          </a>{' '}
          — set <code className={CODE}>source = coexistence</code> on the row once the mobile number is registered.
        </p>
      </div>

      <ErrorNote>{error}</ErrorNote>

      {loading ? (
        <Loading inline />
      ) : numbers === null ? (
        <ReadFailedNote what="this organisation's WhatsApp numbers" onRetry={() => load({ silent: true })} />
      ) : (
        <>
          <div>
            {numbers.length === 0 && (
              <div className={NOTE_BOX}>
                No numbers yet. A studio will not send or receive WhatsApp until a number is switched on there.
                Add a number below to connect one.
              </div>
            )}
            {numbers.length > 0 && (
              <ul className="divide-y divide-un1t-border border-y border-un1t-border">
                {numbers.map((n) => (
                  <OrgNumberRow
                    key={n.id}
                    base={base}
                    number={n}
                    locations={locations}
                    expanded={expandedId === n.id}
                    onExpand={() => setExpandedId(expandedId === n.id ? null : n.id)}
                    onReload={() => load({ silent: true })}
                    onError={setError}
                  />
                ))}
              </ul>
            )}
          </div>

          {adding ? (
            <AddNumberForm
              base={base}
              locations={locations}
              onCancel={() => setAdding(false)}
              onSaved={() => { setAdding(false); load({ silent: true }) }}
            />
          ) : (
            <Button variant="secondary" icon={Plus} onClick={() => setAdding(true)} className={TOUCH}>Add WhatsApp number</Button>
          )}

          <ConnectWhatsAppCard
            organizationId={organizationId}
            locations={locations}
            canEdit
            onConnected={() => load({ silent: true })}
          />
        </>
      )}
    </div>
  )
}

function HomeStudioSelect({ value, onChange, locations, disabled }) {
  return (
    <select
      disabled={disabled}
      className={INPUT}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Choose a studio…</option>
      {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
    </select>
  )
}

function OrgNumberRow({ base, number, locations, expanded, onExpand, onReload, onError }) {
  const [busy, setBusy] = useState(false)
  const [ask, askDialog] = useAsk()
  const isCoexistence = number.source === 'coexistence'
  const effectiveHistoryStatus = isCoexistence
    ? effectiveHistorySyncStatus(number.history_sync_status, number.history_sync_started_at, Date.now())
    : null
  const historySyncNote = effectiveHistoryStatus ? HISTORY_SYNC_NOTES[effectiveHistoryStatus] : null
  const homeName = locations.find((l) => l.id === number.location_id)?.name || 'Unknown studio'

  async function remove() {
    if (!(await ask({ ...split(removeNumberConfirm(number)), confirmLabel: 'Remove', danger: true }))) return
    setBusy(true)
    onError(null)
    try {
      const res = await fetch(`${base}/numbers/${number.id}`, { method: 'DELETE' }).catch(noAnswer(REMOVE_NOT_KNOWN))
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'Failed to remove')
      onReload()
    } catch (e) { onError(e.message) } finally { setBusy(false) }
  }

  return (
    <li className="py-1">
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onExpand}
          aria-expanded={expanded}
          className="flex min-h-[44px] min-w-0 flex-1 items-start gap-2 rounded-lg py-2 text-left text-sm hover:bg-un1t-surface"
        >
          {expanded
            ? <ChevronDown size={16} className="mt-0.5 shrink-0 text-un1t-subtle" aria-hidden="true" />
            : <ChevronRight size={16} className="mt-0.5 shrink-0 text-un1t-subtle" aria-hidden="true" />}
          <span className="min-w-0 flex-1 space-y-0.5 break-words text-un1t-subtle">
            <span className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 break-words font-medium text-un1t-text">{number.label}</span>
              {!number.is_active && <Tag>Inactive</Tag>}
              <Tag tone="plum">{isCoexistence ? 'Coexistence' : 'Cloud API'}</Tag>
            </span>
            <span className="block">
              {number.display_phone || number.phone_number_id} · Phone number ID: {number.phone_number_id}
            </span>
            <span className="block">Home studio: {homeName}</span>
            {isCoexistence && historySyncNote && <span className="block">{historySyncNote}</span>}
            {isCoexistence && (
              <span className="block">
                Coexistence numbers send at up to 5 messages/second, and WhatsApp hides the display name unless the business is Meta-Verified.
              </span>
            )}
          </span>
        </button>
        <Button
          variant="ghost"
          size="icon"
          icon={Trash2}
          loading={busy}
          onClick={remove}
          title="Remove this number"
          aria-label="Remove this number"
          className="mt-1 max-md:h-11 max-md:w-11"
        />
      </div>
      {askDialog}
      {expanded && (
        <EditNumberForm
          base={base}
          number={number}
          locations={locations}
          onSaved={onReload}
        />
      )}
    </li>
  )
}

export function AddNumberForm({ base, locations, onCancel, onSaved }) {
  const [form, setForm] = useState({
    label: '', phone_number_id: '', access_token: '',
    business_account_id: '', app_id: '', display_phone: '',
    source: 'cloud_api',
    home_location_id: locations.length === 1 ? locations[0].id : '',
  })
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState(null)

  async function save() {
    setSaving(true)
    setProblem(null)
    try {
      const body = { ...form }
      // Strip empty optional strings — schema rejects empty for some.
      for (const k of ['business_account_id', 'app_id', 'display_phone']) {
        if (!body[k]) delete body[k]
      }
      const res = await fetch(`${base}/numbers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(noAnswer())
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'Failed to add number')
      onSaved()
    } catch (e) {
      setProblem(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-un1t-border p-4">
      <h4 className="text-base font-semibold text-un1t-text">Add WhatsApp number</h4>
      <Row label="Label" hint="A short name for the operator UI (e.g. 'Stillorgan mobile')">
        <input className={INPUT} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
      </Row>
      <Row label="Home studio" hint={FIELD_HELP.home_location_id}>
        <HomeStudioSelect value={form.home_location_id} locations={locations} onChange={(v) => setForm({ ...form, home_location_id: v })} />
      </Row>
      <Row label="Phone Number ID" hint={FIELD_HELP.phone_number_id}>
        <input className={`${INPUT} font-mono`} value={form.phone_number_id} onChange={(e) => setForm({ ...form, phone_number_id: e.target.value.trim() })} />
      </Row>
      <Row label="Display phone" hint="Friendly format for the UI, e.g. +353 1 234 5678">
        <input className={INPUT} value={form.display_phone} onChange={(e) => setForm({ ...form, display_phone: e.target.value })} />
      </Row>
      <Row label="Access token" hint={FIELD_HELP.access_token}>
        <textarea rows={2} className={`${INPUT} font-mono`} value={form.access_token} onChange={(e) => setForm({ ...form, access_token: e.target.value })} />
      </Row>
      <Row label="WABA ID" hint={FIELD_HELP.business_account_id}>
        <input className={`${INPUT} font-mono`} value={form.business_account_id} onChange={(e) => setForm({ ...form, business_account_id: e.target.value.trim() })} />
      </Row>
      <Row label="App ID" hint={FIELD_HELP.app_id}>
        <input className={`${INPUT} font-mono`} value={form.app_id} onChange={(e) => setForm({ ...form, app_id: e.target.value.trim() })} />
      </Row>
      <Row label="Source">
        <select className={INPUT} value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
          <option value="cloud_api">Cloud API</option>
          <option value="coexistence">Coexistence (mobile + API)</option>
        </select>
      </Row>
      <ErrorNote>{problem}</ErrorNote>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={save}
          loading={saving}
          disabled={!form.label.trim() || !form.phone_number_id.trim() || !form.access_token.trim() || !form.home_location_id}
          className={TOUCH}
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="ghost" onClick={onCancel} className={TOUCH}>Cancel</Button>
      </div>
    </div>
  )
}

export function EditNumberForm({ base, number, locations, onSaved }) {
  const [form, setForm] = useState({
    label: number.label || '',
    display_phone: number.display_phone || '',
    business_account_id: number.business_account_id || '',
    app_id: number.app_id || '',
    is_active: number.is_active,
    home_location_id: number.location_id || '',
    new_access_token: '', // empty by default — only sent on save if non-empty
  })
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState(null)
  const [saved, setSaved] = useState(false)
  const [ask, askDialog] = useAsk()

  async function save() {
    // WACONFIGFALLBACK.1 / WAORGNUMBER.1 — deactivating a number turns it off at
    // every studio that has it switched on: ask first.
    if (number.is_active && !form.is_active) {
      if (!(await ask({ ...split(deactivateNumberConfirm(number)), confirmLabel: 'Deactivate', danger: true }))) return
    }
    setSaving(true)
    setProblem(null)
    setSaved(false)
    try {
      const updates = {
        label: form.label.trim() || undefined,
        display_phone: form.display_phone || null,
        business_account_id: form.business_account_id || null,
        app_id: form.app_id || null,
        is_active: form.is_active,
        home_location_id: form.home_location_id || undefined,
      }
      if (form.new_access_token.trim()) {
        updates.access_token = form.new_access_token.trim()
      }
      const res = await fetch(`${base}/numbers/${number.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      }).catch(noAnswer())
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'Failed to save')
      setForm((f) => ({ ...f, new_access_token: '' }))
      setSaved(true)
      onSaved()
    } catch (e) {
      setProblem(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mb-3 space-y-3 border-l-2 border-un1t-border py-2 pl-4">
      <Row label="Label">
        <input className={INPUT} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
      </Row>
      <Row label="Home studio" hint={FIELD_HELP.home_location_id}>
        <HomeStudioSelect value={form.home_location_id} locations={locations} onChange={(v) => setForm({ ...form, home_location_id: v })} />
      </Row>
      <Row label="Display phone">
        <input className={INPUT} value={form.display_phone} onChange={(e) => setForm({ ...form, display_phone: e.target.value })} />
      </Row>
      <Row label="WABA ID">
        <input className={`${INPUT} font-mono`} value={form.business_account_id} onChange={(e) => setForm({ ...form, business_account_id: e.target.value.trim() })} />
      </Row>
      <Row label="App ID">
        <input className={`${INPUT} font-mono`} value={form.app_id} onChange={(e) => setForm({ ...form, app_id: e.target.value.trim() })} />
      </Row>
      <Row
        label="Current token"
        hint={number.access_token_redacted
          ? 'A token is stored and never shown. To change it, paste a new token below.'
          : 'No token is saved yet. Paste one below to connect this number.'}
      >
        <span className="block text-sm text-un1t-text">
          {number.access_token_redacted ? 'Saved (hidden)' : 'Not set'}
        </span>
      </Row>
      <Row label="New access token (leave blank to keep current)">
        <textarea rows={2} className={`${INPUT} font-mono`} value={form.new_access_token} onChange={(e) => setForm({ ...form, new_access_token: e.target.value })} />
      </Row>
      <SwitchRow label={ACTIVE_CHECKBOX_LABEL} checked={form.is_active} onChange={(on) => setForm({ ...form, is_active: on })} />
      <ErrorNote>{problem}</ErrorNote>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} loading={saving} className={TOUCH}>{saving ? 'Saving…' : 'Save'}</Button>
        {saved && <SavedNote />}
      </div>
      {askDialog}
    </div>
  )
}
