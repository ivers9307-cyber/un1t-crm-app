'use client'

// QUALS.1 — Schedule › Qualifications. One page for everyone at the studio:
//   manager (owner or manager here, or master): every current member, one row
//     per active qualification type (+ any record of an archived type), a
//     status chip, and add / edit / delete. Owners also get the catalogue.
//   self (everyone else): their own rows, read-only.
// The server decides the audience (GET /api/qualifications); every button
// here is re-judged by its route. Statuses come from shared/qualifications.js
// against the server's Dublin `today`, so the browser's clock never decides.

import { useState, useEffect, useCallback, useMemo } from 'react'
import { Award, Plus, Pencil } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Modal, Tag } from '@/components/ui'
import { INPUT as INPUT_BASE } from './field-classes'
import { CARD_NOTE } from './approvals/card-styles'
import FormSection from './FormSection'
import { useAsk } from './use-ask'
import ScheduleErrorBanner from './schedule/ScheduleErrorBanner'
import { readJson } from './schedule/useScheduleData'
import {
  qualificationStatus, qualificationStatusLabel, personNeedsAttention, QUALIFICATION_EXPIRY_WINDOW_DAYS,
} from '@shared/qualifications'

const TONE = { valid: 'mint', expiring: 'apricot', expired: 'rose', missing: 'neutral', unknown: 'neutral' }
const WORD = { valid: 'Valid', expiring: 'Expiring', expired: 'Expired', missing: 'Not on record', unknown: 'Check' }
const JSON_HEADERS = { 'Content-Type': 'application/json' }
const INPUT = `w-full ${INPUT_BASE}`
const CHECK = 'flex min-h-[44px] items-center gap-2 text-sm text-un1t-text md:min-h-0'

// One row per active type, then any record of an archived type.
function rowsFor(person, types) {
  const byType = new Map((person.records || []).map((r) => [r.qualification_type_id, r]))
  const rows = types.filter((t) => t.active !== false).map((type) => ({ type, record: byType.get(type.id) || null }))
  for (const t of types) {
    if (t.active === false && byType.has(t.id)) rows.push({ type: t, record: byType.get(t.id) })
  }
  return rows
}

export default function QualificationsManager({ locationId }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [attentionOnly, setAttentionOnly] = useState(false)
  const [editing, setEditing] = useState(null) // { person, type, record | null }

  const load = useCallback(async () => {
    if (!locationId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const json = await readJson(`/api/qualifications?location_id=${encodeURIComponent(locationId)}`)
      setData(json?.data || null)
    } catch (e) {
      setError(e?.message || 'Could not load qualifications')
    } finally {
      setLoading(false)
    }
  }, [locationId])

  useEffect(() => { load() }, [load])

  const today = data?.today
  const types = useMemo(() => data?.types || [], [data])
  const isManager = data?.audience === 'manager'
  const people = useMemo(() => {
    const list = data?.people || []
    return attentionOnly ? list.filter((p) => personNeedsAttention(p.records, today)) : list
  }, [data, attentionOnly, today])

  const done = useCallback((message) => {
    setEditing(null)
    setNotice(message)
    load()
  }, [load])

  if (!locationId) return <p className="text-sm text-un1t-subtle">Choose a studio first.</p>
  if (loading && !data) return <Loading label="Loading qualifications…" />
  if (!data) return <ScheduleErrorBanner title="Could not load qualifications" message={error} onRetry={load} />

  return (
    <div className="space-y-4">
      {error && <ScheduleErrorBanner title="Something went wrong" message={error} onDismiss={() => setError(null)} />}
      {notice && <p role="status" className={CARD_NOTE.ok}>{notice}</p>}

      {isManager ? (
        <label className={CHECK}>
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-un1t-accent" checked={attentionOnly} onChange={(e) => setAttentionOnly(e.target.checked)} />
          Only people with something expired or expiring in the next {QUALIFICATION_EXPIRY_WINDOW_DAYS} days
        </label>
      ) : (
        <p className="text-sm text-un1t-subtle">Your manager records these. Tell them when you renew one.</p>
      )}

      {people.length === 0 && (
        <EmptyState icon={<Award size={24} />} title={attentionOnly ? 'Nothing expired or expiring.' : 'Nobody here yet.'} />
      )}

      {people.map((p) => (
        <section key={p.profile_id} aria-label={p.full_name || 'Unnamed'} className="pt-2">
          {isManager && <h2 className="mb-2 text-base font-semibold text-un1t-text">{p.full_name || 'Unnamed'}</h2>}
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {rowsFor(p, types).map(({ type, record }) => {
              const status = qualificationStatus(record, today) ?? 'unknown'
              return (
                <li key={type.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-un1t-text">{type.name}{type.active === false ? ' (archived)' : ''}</div>
                    <div className="break-words text-sm text-un1t-subtle">
                      {qualificationStatusLabel(record, today)}{record?.note ? ` · ${record.note}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Tag tone={TONE[status]}>{WORD[status]}</Tag>
                    {isManager && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon"
                        icon={record ? Pencil : Plus}
                        onClick={() => { setNotice(null); setEditing({ person: p, type, record }) }}
                        aria-label={`${record ? 'Edit' : 'Add'} ${type.name} for ${p.full_name || 'this person'}`}
                      />
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      {data.can_edit_types && (
        <TypesCatalogue types={types} locationId={locationId} onChanged={done} onError={setError} />
      )}
      {editing && <RecordModal {...editing} onClose={() => setEditing(null)} onDone={done} />}
    </div>
  )
}

function RecordModal({ person, type, record, onClose, onDone }) {
  const [issuedOn, setIssuedOn] = useState(record?.issued_on || '')
  const [expiresOn, setExpiresOn] = useState(record?.expires_on || '')
  const [noExpiry, setNoExpiry] = useState(!!record && !record.expires_on)
  const [note, setNote] = useState(record?.note || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()
  const who = person.full_name || 'this person'
  const canSave = !busy && (noExpiry || !!expiresOn)

  async function save() {
    setBusy(true)
    setError(null)
    const body = { issued_on: issuedOn || null, expires_on: noExpiry ? null : expiresOn, note: note.trim() || null }
    try {
      if (record) {
        await readJson(`/api/qualifications/${record.id}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) })
      } else {
        await readJson('/api/qualifications', {
          method: 'POST', headers: JSON_HEADERS,
          body: JSON.stringify({ ...body, profile_id: person.profile_id, qualification_type_id: type.id }),
        })
      }
      onDone(`${type.name} saved for ${who}.`)
    } catch (e) {
      setError(e?.message || 'Could not save')
      setBusy(false)
    }
  }

  async function remove() {
    if (!record) return
    if (!(await ask({ title: `Delete ${type.name} for ${who}?`, body: 'This cannot be undone.', confirmLabel: 'Delete it', cancelLabel: 'Keep it', danger: true }))) return
    setBusy(true)
    setError(null)
    try {
      await readJson(`/api/qualifications/${record.id}`, { method: 'DELETE' })
      onDone(`${type.name} deleted for ${who}.`)
    } catch (e) {
      setError(e?.message || 'Could not delete')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${type.name} · ${who}`}
      dismissOnBackdrop={false}
      footer={(
        <>
          {record && (
            <Button type="button" variant="danger" onClick={remove} disabled={busy} className="mr-auto">Delete</Button>
          )}
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={save} disabled={!canSave}>Save</Button>
        </>
      )}
    >
      <div className="space-y-3">
        {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
        <Field id="qualification-issued" label="Issued on (optional)">
          {(p) => <input {...p} type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} className={INPUT} />}
        </Field>
        <Field id="qualification-expires" label="Expires on">
          {(p) => <input {...p} type="date" value={expiresOn} disabled={noExpiry} onChange={(e) => setExpiresOn(e.target.value)} className={INPUT} />}
        </Field>
        <label className={CHECK}>
          <input type="checkbox" className="h-4 w-4 shrink-0 accent-un1t-accent" checked={noExpiry} onChange={(e) => setNoExpiry(e.target.checked)} />
          Does not expire
        </label>
        <Field id="qualification-note" label="Note (optional)">
          {(p) => (
            <textarea
              {...p}
              value={note}
              maxLength={300}
              rows={2}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. the certificate number or who issued it"
              className={INPUT}
            />
          )}
        </Field>
      </div>
      {askDialog}
    </Modal>
  )
}

function TypesCatalogue({ types, locationId, onChanged, onError }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  // { type, next, error } while a type is being renamed.
  const [renaming, setRenaming] = useState(null)

  async function run(work, message, onFail = onError) {
    setBusy(true)
    try {
      await work()
      onChanged(message)
    } catch (e) {
      onFail(e?.message || 'Could not change the list')
    } finally {
      setBusy(false)
    }
  }

  const patch = (t, body, message, onFail) => run(() => readJson(`/api/qualifications/types/${t.id}`, {
    method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body),
  }), message, onFail)

  function add() {
    const clean = name.trim()
    if (!clean) return
    run(async () => {
      await readJson('/api/qualifications/types', {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ location_id: locationId, name: clean }),
      })
      setName('')
    }, `${clean} added.`)
  }

  async function rename(e) {
    e.preventDefault()
    const { type, next } = renaming
    const clean = next.trim()
    if (!clean) return
    if (clean !== type.name) {
      let failed = null
      await patch(type, { name: clean }, `Renamed to ${clean}.`, (message) => { failed = message })
      if (failed) { setRenaming({ type, next, error: failed }); return }
    }
    setRenaming(null)
  }

  return (
    <div role="region" aria-label="Qualification types" className="pt-4">
      <FormSection
        title="Qualification types"
        hint="Shared by every studio in your organisation. Archiving a type hides it from new records, the weekly summary and the coach picker, and keeps what is already recorded."
      >
        <ul className="divide-y divide-un1t-border">
          {types.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>{t.name}{t.active === false ? ' (archived)' : ''}</span>
              <span className="flex shrink-0 gap-2">
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setRenaming({ type: t, next: t.name, error: null })}>Rename</Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => patch(t, { active: t.active === false }, t.active === false ? `${t.name} restored.` : `${t.name} archived.`)}
                >
                  {t.active === false ? 'Restore' : 'Archive'}
                </Button>
              </span>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <input
            aria-label="New qualification type"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Manual handling"
            className={`flex-1 ${INPUT_BASE}`}
          />
          <Button type="button" variant="secondary" disabled={busy || !name.trim()} onClick={add}>Add</Button>
        </div>
      </FormSection>
      <Modal
        open={Boolean(renaming)}
        onClose={() => setRenaming(null)}
        title="Rename this type"
        size="sm"
        footer={(
          <>
            <Button type="button" variant="secondary" onClick={() => setRenaming(null)}>Cancel</Button>
            <Button type="submit" form="rename-type" loading={busy} disabled={!renaming?.next.trim()}>Rename</Button>
          </>
        )}
      >
        <form id="rename-type" onSubmit={rename}>
          <Field id="qualification-type-name" label="New name" error={renaming?.error}>
            {(p) => (
              <input
                {...p}
                value={renaming?.next ?? ''}
                maxLength={60}
                autoFocus
                onChange={(e) => setRenaming((r) => ({ ...r, next: e.target.value }))}
                className={INPUT}
              />
            )}
          </Field>
        </form>
      </Modal>
    </div>
  )
}
