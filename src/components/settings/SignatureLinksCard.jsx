'use client'

// MAIL-SIG.2 — the STUDIO half of the email signature, portal-editable
// (Richard, 2 Sep: the Book-a-class / Membership links must be changeable
// here, and they differ per studio — a send from a Hatch account carries
// Hatch's links, from Stillorgan Stillorgan's, whoever the sender is).
//
// What lives here: the studio phone + up to five labelled links. What does
// NOT: names and photos (the person's own, on /account). Saved through the
// existing branding PUT (owner/master + location access — the same gate as
// the rest of this page), merged key-wise so it can't clobber the logo.

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import { FULL, ON_CARD } from '../staff-form/parts'
import { Problem, SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useStored } from '../location-settings/save'

const MAX_LINKS = 5

const emptyRow = () => ({ label: '', url: '' })

function rowError(row) {
  const label = row.label.trim()
  const url = row.url.trim()
  if (!label && !url) return null // empty rows are dropped silently at save
  if (!url) return 'Add the link address'
  if (!/^https?:\/\/\S+$/i.test(url)) return 'Links must start with http:// or https://'
  return null
}

export default function SignatureLinksCard({ locationId }) {
  const [phone, setPhone] = useState('')
  const [rows, setRows] = useState([emptyRow()])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)

  // Nothing can be saved until this loads: a save writes the whole signature.
  const [state, reload, reason] = useStored(`/api/settings/branding?location_id=${encodeURIComponent(locationId)}`, (d) => {
    const sig = d?.email_signature || null
    setPhone(sig?.phone || '')
    setRows(Array.isArray(sig?.links) && sig.links.length ? sig.links.map(l => ({ label: l.label || '', url: l.url || '' })) : [emptyRow()])
  })

  const errors = rows.map(rowError)
  const hasError = errors.some(Boolean)

  async function save() {
    if (hasError || saving) return
    setSaving(true)
    setError(null)
    setSaved(false)
    const links = rows
      .map(r => ({ label: r.label.trim(), url: r.url.trim() }))
      .filter(r => r.url)
      .slice(0, MAX_LINKS)
    const payload = (phone.trim() || links.length)
      ? { phone: phone.trim(), links }
      : null // nothing set = clear back to personal fallbacks
    const { error: problem } = await sendSave(
      '/api/settings/branding', { location_id: locationId, email_signature: payload }, { failed: 'Save failed, try again' },
    )
    setSaving(false)
    if (problem) { setError(problem); return }
    setSaved(true)
  }

  const setRow = (i, patch) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  return (
    <SettingSection
      title="Email signature: studio details"
      hint={<>Every email sent from this studio&rsquo;s accounts carries these in the sender&rsquo;s signature, whoever sends it. Names and photos come from each person&rsquo;s own account page.</>}
      state={state} what="the studio’s signature details" onRetry={reload} reason={reason}
    >
      <Field id="signature-phone" label="Studio phone" className="max-w-sm">
        {(control) => (
          <input
            {...control} value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={60}
            placeholder="+353 1 555 0100" className={FULL}
          />
        )}
      </Field>

      <fieldset className="space-y-3">
        <legend className="mb-1.5 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Links (up to {MAX_LINKS})</legend>
        {rows.map((row, i) => (
          <div key={i} className="flex items-start gap-2">
            <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
              <input
                value={row.label}
                onChange={(e) => setRow(i, { label: e.target.value })}
                maxLength={40}
                placeholder="Book a class"
                aria-label={`Link ${i + 1} label`}
                className={FULL}
              />
              <div className="min-w-0 space-y-1">
                <input
                  value={row.url}
                  onChange={(e) => setRow(i, { url: e.target.value })}
                  maxLength={300}
                  placeholder="https://…"
                  aria-label={`Link ${i + 1} address`}
                  className={FULL}
                />
                {errors[i] && <Problem>{errors[i]}</Problem>}
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setRows(rs => (rs.length === 1 ? [emptyRow()] : rs.filter((_, j) => j !== i)))}
              aria-label={`Remove link ${i + 1}`}
              className="h-11 w-11 shrink-0 !px-0"
            >
              <Trash2 size={16} aria-hidden="true" />
            </Button>
          </div>
        ))}
        {rows.length < MAX_LINKS && (
          <Button type="button" variant="secondary" size="sm" className={ON_CARD} onClick={() => setRows(rs => [...rs, emptyRow()])}>
            <Plus size={16} aria-hidden="true" /> Add link
          </Button>
        )}
      </fieldset>

      <SaveRow
        label="Save signature details" error={error} saving={saving} saved={saved}
        savedText="Saved. Every email sent from this studio carries these from now on." disabled={hasError} onSave={save}
      />
    </SettingSection>
  )
}
