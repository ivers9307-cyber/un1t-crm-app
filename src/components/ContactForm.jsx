'use client'

// ContactForm — shared create / edit form for /contacts.
//
// Manager+ only. Used by /contacts/new (no `contact` prop) and from
// the Edit drawer on the contact profile (`contact` prop populated).
// The same component drives both flows so adding a new field only
// touches one place.
//
// Backed by /api/contacts (POST + PUT) which now accepts cookie auth
// for manager+ in addition to the per-org API key path.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Save, AlertCircle } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import FormSection from './FormSection'
import { INPUT, TEXT_LINK } from './field-classes'
import { DEFAULT_LEAD_SOURCES, leadSourceLabel } from '@/lib/lead-source-vocabulary'

// CLASSIFY.2 — the lead_status picker is gone. Pipeline stage is now
// auto-derived from the contact's open deal (trigger from mig 155),
// so operators move stage by moving the deal on the kanban, not by
// flipping a select on the contact form.

// WAYSIN.5 — the lead-source picker offers the studio's vocabulary (the nine
// defaults, the owner's own list, values already on contacts there), fetched
// from /api/locations/[id]/lead-sources. Until it answers, or if it cannot
// (no Contacts at that studio, a failed read), it offers the nine. A contact's
// current value is always offered, so editing never blanks it.
const DEFAULT_OPTIONS = DEFAULT_LEAD_SOURCES.map((value) => ({ value, label: leadSourceLabel(value) }))

function useLeadSourceOptions(locationId) {
  const [options, setOptions] = useState(DEFAULT_OPTIONS)
  useEffect(() => {
    if (!locationId) return undefined
    let cancelled = false
    fetch(`/api/locations/${encodeURIComponent(locationId)}/lead-sources`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled || !j?.success || !Array.isArray(j.data?.sources)) return
        setOptions(j.data.sources.map((s) => ({ value: s.value, label: s.label })))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [locationId])
  return options
}

export default function ContactForm({ contact = null, onCancelHref = '/contacts', locationId = null }) {
  const router = useRouter()
  const isEditing = !!contact
  // The studio the contact lives at (edit) or is created at (new: the page
  // passes the active studio, which is where POST /api/contacts creates).
  const leadSourceOptions = useLeadSourceOptions(contact?.location_id || locationId)

  const [firstName, setFirstName] = useState(contact?.first_name || '')
  const [lastName, setLastName] = useState(contact?.last_name || '')
  const [email, setEmail] = useState(contact?.email || '')
  const [phone, setPhone] = useState(contact?.phone || '')
  const [leadSource, setLeadSource] = useState(contact?.lead_source || '')
  const [label, setLabel] = useState(contact?.label || '')
  const [glofoxId, setGlofoxId] = useState(contact?.glofox_member_id || '')
  // Tags rendered as a single comma-separated input — small enough
  // to not warrant the audience-builder-style pill chip UI for v1.
  const [tagsCsv, setTagsCsv] = useState(
    Array.isArray(contact?.tags) ? contact.tags.join(', ') : ''
  )
  // DECISION #1 — shown on the studio leaderboard by default (opt-out).
  // The toggle reads "Show on studio leaderboard" (checked = shown), so the
  // stored flag is the inverse.
  const [showOnLeaderboard, setShowOnLeaderboard] = useState(!contact?.hr_leaderboard_opt_out)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    if (!firstName.trim() && !lastName.trim()) {
      setError('First name or last name is required.')
      return
    }
    // PHONEONLY.1 — an email OR a phone number. A walk-in or a WhatsApp
    // lead often has no email. An email already on file cannot be cleared
    // here (the edit route keeps it), so say so rather than drop the change.
    if (!email.trim() && !phone.trim()) {
      setError('An email or a phone number is required.')
      return
    }
    if (isEditing && !email.trim() && contact?.email) {
      setError("An email on file can't be removed here.")
      return
    }

    setSaving(true)
    const trimmedFirst = firstName.trim()
    const trimmedLast = lastName.trim()
    const fullName = [trimmedFirst, trimmedLast].filter(Boolean).join(' ')

    const payload = {
      name: fullName || email.trim() || phone.trim(),
      // The create route refuses a null name part, so a blank one is left out;
      // on edit null is what clears it.
      first_name: trimmedFirst || (isEditing ? null : undefined),
      last_name: trimmedLast || (isEditing ? null : undefined),
      // Omitted when blank: the create route takes null, the edit route
      // takes no key (a phone-only contact keeps no email).
      ...(email.trim() ? { email: email.trim() } : isEditing ? {} : { email: null }),
      phone: phone.trim() || null,
      // Sent on create, and on edit only when changed: a legacy value the
      // slug rule would refuse never blocks saving the rest of the form.
      lead_source: (!isEditing || leadSource !== (contact?.lead_source || '')) ? (leadSource || undefined) : undefined,
      label: label.trim() || null,
      glofox_member_id: glofoxId.trim() || null,
    }
    // DECISION #1 — persist the leaderboard opt-out (edit only; the flag is the
    // inverse of the "Show on studio leaderboard" checkbox).
    if (isEditing) {
      payload.hr_leaderboard_opt_out = !showOnLeaderboard
    }
    // Tags only sent when provided so a blank input on edit doesn't
    // wipe existing tags. Edit-only — POST doesn't take tags today.
    if (isEditing && tagsCsv.trim()) {
      payload.tags = tagsCsv
        .split(',')
        .map(t => t.trim())
        .filter(Boolean)
    } else if (isEditing && !tagsCsv.trim() && Array.isArray(contact?.tags) && contact.tags.length > 0) {
      // Operator cleared the field — explicitly send empty array.
      payload.tags = []
    }

    try {
      const url = isEditing ? `/api/contacts/${contact.id}` : '/api/contacts'
      const method = isEditing ? 'PUT' : 'POST'
      const r = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Save failed (${r.status})`)
        setSaving(false)
        return
      }
      router.push(isEditing ? `/contacts/${contact.id}` : `/contacts/${j.data.id}`)
      router.refresh()
    } catch (err) {
      setError(err.message || 'Network error')
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <Link href={onCancelHref} className={`${TEXT_LINK} inline-flex min-h-[44px] items-center gap-1.5 text-sm md:min-h-0`}>
        <ArrowLeft size={16} aria-hidden="true" /> {isEditing ? 'Back to contact' : 'Back to contacts'}
      </Link>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {error}
        </div>
      )}

      <FormSection
        title="Who they are"
        hint="An email or a phone number is needed. Without an email the contact gets no email, and is not created in Glofox."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="contact-first-name" label="First name">
            {(p) => <input {...p} type="text" value={firstName} onChange={e => setFirstName(e.target.value)} maxLength={100} className={`${INPUT} w-full`} />}
          </Field>
          <Field id="contact-last-name" label="Last name">
            {(p) => <input {...p} type="text" value={lastName} onChange={e => setLastName(e.target.value)} maxLength={100} className={`${INPUT} w-full`} />}
          </Field>
          <Field id="contact-email" label="Email">
            {(p) => <input {...p} type="email" value={email} onChange={e => setEmail(e.target.value)} className={`${INPUT} w-full`} />}
          </Field>
          <Field id="contact-phone" label="Phone">
            {(p) => <input {...p} type="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+353 87 123 4567" className={`${INPUT} w-full`} />}
          </Field>
        </div>
      </FormSection>

      <FormSection title="Pipeline">
        <Field
          id="contact-lead-source"
          label="Lead source"
          hint="Pipeline stage is set automatically when you move the contact's deal on the kanban board."
        >
          {(p) => (
            <select {...p} value={leadSource} onChange={e => setLeadSource(e.target.value)} className={`${INPUT} w-full`}>
              <option value="">(none)</option>
              {leadSourceOptions.map(s => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
              {leadSource && !leadSourceOptions.some(s => s.value === leadSource) && (
                <option value={leadSource}>{leadSource}</option>
              )}
            </select>
          )}
        </Field>
      </FormSection>

      <FormSection title="Other details">
        <Field id="contact-label" label="Label">
          {(p) => (
            <input {...p} type="text" value={label} onChange={e => setLabel(e.target.value)} maxLength={100}
              placeholder="Free-form bucket, e.g. VIP, deposit-paid" className={`${INPUT} w-full`} />
          )}
        </Field>
        <Field id="contact-glofox-id" label="Glofox member ID">
          {(p) => <input {...p} type="text" value={glofoxId} onChange={e => setGlofoxId(e.target.value)} maxLength={100} placeholder="GFX-…" className={`${INPUT} w-full`} />}
        </Field>
        {isEditing && (
          <Field
            id="contact-tags"
            label="Tags (comma-separated)"
            hint={'Adding a tag here also fires any sequence with trigger="Tag Added".'}
          >
            {(p) => <input {...p} type="text" value={tagsCsv} onChange={e => setTagsCsv(e.target.value)} placeholder="vip, race_completed" className={`${INPUT} w-full`} />}
          </Field>
        )}
        {isEditing && (
          <div>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-un1t-text md:min-h-0">
              <input
                type="checkbox"
                checked={showOnLeaderboard}
                onChange={e => setShowOnLeaderboard(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-un1t-accent"
              />
              Show on studio leaderboard
            </label>
            <p className="mt-1 text-sm text-un1t-subtle">
              On by default. Uncheck to hide this member from the in-studio TV
              leaderboard and challenge boards. Their heart-rate data still
              records and still counts toward their own points.
            </p>
          </div>
        )}
      </FormSection>

      <Button type="submit" size="lg" icon={Save} loading={saving} className="w-full sm:w-auto">
        {saving ? 'Saving…' : isEditing ? 'Save changes' : 'Create contact'}
      </Button>
    </form>
  )
}
