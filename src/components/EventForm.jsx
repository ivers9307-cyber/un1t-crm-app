'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { windowsIssue } from '@/lib/booking-windows'
import { DAYS, defaultAvailability, editableAvailability, nextWindow } from './event-form/availability'
import AvailabilitySection from './event-form/AvailabilitySection'
import { Button } from '@/components/ui'
import BasicInfoSection from './event-form/BasicInfoSection'
import ConfirmationSection from './event-form/ConfirmationSection'
import CustomFieldsSection from './event-form/CustomFieldsSection'
import GlofoxSection from './event-form/GlofoxSection'
import RemindersSection from './event-form/RemindersSection'
import WebhookSection from './event-form/WebhookSection'

// EVENTTYPERLS.1 — a refusal from the save route, in words the operator can
// act on. 401/403/404 are the routes' access refusals (canManageEventType);
// a 400 carries validateBody's issues.
function saveError(status, json) {
  if (status === 401) return 'Your session has ended. Sign in again, then save.'
  if (status === 403 || status === 404) {
    return "You can't create or edit booking types at this studio."
  }
  const issue = Array.isArray(json?.issues) ? json.issues[0] : null
  if (issue) return `Could not save: ${issue.path ? `${issue.path}: ` : ''}${issue.message}`
  return json?.error || 'Could not save the booking type. Try again.'
}

export default function EventForm({ event, locationId }) {
  const router = useRouter()
  const isEditing = !!event

  const [name, setName] = useState(event?.name || '')
  const [description, setDescription] = useState(event?.description || '')
  // Stored as raw STRING so the operator can clear the field while
  // they retype. The previous "parseInt(e.target.value) || default"
  // pattern snapped the state back to the default the instant the
  // field went empty (which it must, briefly, between backspace and
  // the first new digit) — React then re-rendered the field with the
  // default, reset the cursor, and ate subsequent keystrokes.
  // Operators reported only being able to use the spinner arrows.
  // We coerce + clamp on submit instead. Initial value coerces to
  // string so React doesn't get a number/string flip-flop.
  const [duration, setDuration] = useState(String(event?.duration_minutes ?? 30))
  const [buffer,   setBuffer]   = useState(String(event?.buffer_minutes ?? 0))
  const [maxDays,  setMaxDays]  = useState(String(event?.max_advance_days ?? 30))
  // Mig 125: how many staff are needed to keep this booking type
  // bookable. Drives the studio overview demand classifier on
  // /schedule. 0 = covered by another role already on shift.
  const [staffRequired, setStaffRequired] = useState(
    event?.staff_required != null ? String(event.staff_required) : '1'
  )
  const [color, setColor] = useState(event?.color || '#3B82F6')
  const [webhookUrl, setWebhookUrl] = useState(event?.webhook_url || '')
  // GLOFOX3.2 (mig 144). When on, public bookings on this event_type
  // push the booking customer to Glofox: search-by-email first
  // (search-and-link if found), otherwise create + attach the per-
  // location trial membership + tag for the welcome sequence.
  // Default off — operator opts in per booking type.
  const [createInGlofox, setCreateInGlofox] = useState(!!event?.create_in_glofox)
  const [availability, setAvailability] = useState(() => (event?.availability ? editableAvailability(event.availability) : defaultAvailability))
  const [customFields, setCustomFields] = useState(event?.custom_fields || [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  // Set once a create has POSTed: if the reminder sync then fails, a retry
  // PUTs to this row instead of POSTing a second booking type.
  const [createdId, setCreatedId] = useState(null)

  // (mig 081 race-tracking state removed in mig 082 — races are
  // now standalone race_events with their own /races admin UI.)

  // Confirmation config (mig 077 — booking confirmation flow).
  // One-shot message sent at booking creation time. Stored as columns
  // on event_types since confirmations are singular per event_type.
  // Channels: email and/or WhatsApp (EVENTCONFIRM-WA.1, mig 666 — an
  // approved template picked below). SMS was retired with Twilio
  // (TWILIO-RETIRE.1): a legacy 'sms' entry is dropped on load, so it
  // falls away on the next save.
  const [confirmationEnabled, setConfirmationEnabled] = useState(!!event?.confirmation_enabled)
  const [confirmationChannels, setConfirmationChannels] = useState(() => {
    const kept = (Array.isArray(event?.confirmation_channels) ? event.confirmation_channels : [])
      .filter(c => c === 'email' || c === 'whatsapp')
    return kept.length > 0 ? kept : ['email']
  })
  const [confirmationEmailTemplateId, setConfirmationEmailTemplateId] = useState(event?.confirmation_email_template_id || '')
  const [confirmationEmailSubject, setConfirmationEmailSubject] = useState(event?.confirmation_email_subject || '')
  const [confirmationWaTemplateId, setConfirmationWaTemplateId] = useState(event?.confirmation_whatsapp_template_id || '')
  const confirmEmail = confirmationChannels.includes('email')
  const confirmWhatsapp = confirmationChannels.includes('whatsapp')

  function toggleConfirmationChannel(channel) {
    setConfirmationChannels(prev => prev.includes(channel)
      ? prev.filter(c => c !== channel)
      : [...prev, channel])
  }

  // Reminders config (mig 076 — multi-reminder).
  // Each reminder is { _localId|id, hours_before, email_*, active } — email
  // only, same reason as the confirmation above.
  // _localId is a client-only stable key for new rows that
  // haven't been persisted yet. The PUT endpoint mints a real
  // id once the row lands.
  const [reminders, setReminders] = useState([])
  const [remindersLoaded, setRemindersLoaded] = useState(!isEditing)

  // Email template list for the picker(s). One fetch shared
  // across all reminder rows.
  const [emailTemplates, setEmailTemplates] = useState(null)

  // Load existing reminders on edit. New events start empty
  // (operator clicks "Add reminder" to create the first one).
  useEffect(() => {
    if (!isEditing || !event?.id) return
    let cancelled = false
    fetch(`/api/bookings/event-types/${event.id}/reminders`)
      .then(r => r.json())
      .then(j => {
        if (cancelled) return
        if (j.success && Array.isArray(j.data)) {
          setReminders(j.data.map(r => ({
            id: r.id,
            hours_before: Math.round((r.minutes_before || 0) / 60 * 10) / 10,
            email_template_id: r.email_template_id || '',
            email_subject: r.email_subject || '',
            active: r.active !== false,
          })))
        }
        setRemindersLoaded(true)
      })
      .catch(() => setRemindersLoaded(true))
    return () => { cancelled = true }
  }, [isEditing, event?.id])

  // Email templates loaded lazily — only when there is at least one
  // reminder OR the confirmation sends email.
  const anyEmail = reminders.length > 0 || (confirmationEnabled && confirmEmail)
  useEffect(() => {
    if (!anyEmail || !locationId) return
    if (emailTemplates === null) {
      fetch(`/api/templates?location_id=${encodeURIComponent(locationId)}`)
        .then(r => r.json())
        .then(j => setEmailTemplates(j.success ? (j.templates || []) : []))
        .catch(() => setEmailTemplates([]))
    }
  }, [anyEmail, locationId, emailTemplates])

  // EVENTCONFIRM-WA.1 — approved UTILITY WhatsApp templates at this studio,
  // loaded only once the WhatsApp channel is picked. A booking arrives from a
  // web form (no 24h window), and Meta refuses MARKETING templates on a
  // transactional send, so only UTILITY ones are offered.
  const [waTemplates, setWaTemplates] = useState(null)
  useEffect(() => {
    if (!(confirmationEnabled && confirmWhatsapp) || !locationId || waTemplates !== null) return
    fetch(`/api/whatsapp/templates?location_id=${encodeURIComponent(locationId)}&status=APPROVED`)
      .then(r => r.json())
      .then(j => setWaTemplates(j.success ? (j.templates || []).filter(t => t.category === 'UTILITY') : []))
      .catch(() => setWaTemplates([]))
  }, [confirmationEnabled, confirmWhatsapp, locationId, waTemplates])

  function addReminder() {
    setReminders(prev => [...prev, {
      _localId: typeof crypto !== 'undefined' ? crypto.randomUUID() : `tmp-${Date.now()}-${prev.length}`,
      hours_before: 24,
      email_template_id: '',
      email_subject: '',
      active: true,
    }])
  }

  function updateReminder(idx, patch) {
    setReminders(prev => prev.map((r, i) => i === idx ? { ...r, ...patch } : r))
  }

  function removeReminder(idx) {
    setReminders(prev => prev.filter((_, i) => i !== idx))
  }

  function toggleDay(day) {
    setAvailability(prev => ({
      ...prev,
      [day]: prev[day] ? null : [{ start: '09:00', end: '18:00' }],
    }))
  }

  function updateWindow(day, idx, field, value) {
    setAvailability(prev => ({
      ...prev,
      [day]: prev[day].map((w, i) => (i === idx ? { ...w, [field]: value } : w)),
    }))
  }

  function addWindow(day) {
    setAvailability(prev => ({ ...prev, [day]: [...prev[day], nextWindow(prev[day])] }))
  }

  // Removing a day's last window turns the day off.
  function removeWindow(day, idx) {
    setAvailability(prev => {
      const rest = prev[day].filter((_, i) => i !== idx)
      return { ...prev, [day]: rest.length ? rest : null }
    })
  }

  const dayIssues = Object.fromEntries(
    DAYS.map(({ key }) => [key, availability[key] ? windowsIssue(availability[key]) : null]),
  )

  function addCustomField() {
    setCustomFields(prev => [...prev, {
      id: crypto.randomUUID(),
      label: '',
      type: 'text',
      options: [],
      required: false,
    }])
  }

  function updateField(index, key, value) {
    setCustomFields(prev => prev.map((f, i) => i === index ? { ...f, [key]: value } : f))
  }

  function removeField(index) {
    setCustomFields(prev => prev.filter((_, i) => i !== index))
  }

  function updateFieldOptions(index, optionsStr) {
    const options = optionsStr.split(',').map(o => o.trim()).filter(Boolean)
    updateField(index, 'options', options)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    // The save route refuses these too; say so before anything is sent.
    const badDay = DAYS.find(({ key }) => dayIssues[key])
    if (badDay) {
      setError(`Could not save: ${badDay.label}: ${dayIssues[badDay.key]}`)
      return
    }
    setSaving(true)
    setError(null)

    // mig 076 — reminder config moved to event_type_reminders.
    // event_types.reminder_* columns were dropped (mig 241).
    //
    // mig 077 — confirmation lives directly on event_types
    // (singular per booking, doesn't need its own table).
    const confirmationActive = confirmationEnabled && confirmationChannels.length > 0
    // Coerce + clamp the string-state numeric fields on submit. The
    // raw strings allow the operator to clear+retype mid-edit; the
    // payload still gets sane numbers within the API/DB ranges.
    const clampInt = (raw, fallback, min, max) => {
      const n = parseInt(raw, 10)
      if (!Number.isFinite(n)) return fallback
      return Math.max(min, Math.min(max, n))
    }
    // No slug: both routes derive it from the name (eventTypeSlug), exactly
    // as this form used to.
    const payload = {
      name,
      description: description || null,
      duration_minutes: clampInt(duration, 30, 1, 1440),
      buffer_minutes:   clampInt(buffer,    0, 0, 1440),
      max_advance_days: clampInt(maxDays,  30, 0, 3650),
      color,
      availability,
      custom_fields: customFields.filter(f => f.label.trim()),
      webhook_url: webhookUrl || null,
      // Mig 125: clamp to 0-50 (matches DB CHECK + API schema). NaN /
      // non-int falls back to the column DEFAULT of 1 so a malformed
      // value doesn't reject the save.
      staff_required: (() => {
        const n = Number(staffRequired)
        if (!Number.isFinite(n) || !Number.isInteger(n)) return 1
        return Math.max(0, Math.min(50, n))
      })(),
      active: true,
      confirmation_enabled: confirmationActive,
      confirmation_channels: confirmationActive ? confirmationChannels : null,
      // Channel-specific fields are nulled when their channel is off, so an
      // old value never leaks through after a toggle.
      confirmation_email_template_id: confirmationActive && confirmEmail ? (confirmationEmailTemplateId || null) : null,
      confirmation_email_subject: confirmationActive && confirmEmail ? (confirmationEmailSubject || null) : null,
      confirmation_whatsapp_template_id: confirmationActive && confirmWhatsapp ? (confirmationWaTemplateId || null) : null,
      // GLOFOX3.2 — explicit boolean so toggling off persists.
      create_in_glofox: createInGlofox === true,
      ...(locationId && !isEditing && !createdId ? { location_id: locationId } : {}),
    }

    // EVENTTYPERLS.1 — save through the guarded routes, never the browser
    // Supabase client (RLS let any member of the studio write event_types
    // that way; mig 650 takes the browser write away). The routes judge
    // canManageEventType's rule: a master, or MANAGER_ROLES at the studio.
    const rowId = event?.id || createdId
    let saved
    try {
      const resp = await fetch(
        rowId ? `/api/bookings/event-types/${rowId}` : '/api/bookings/event-types',
        {
          method: rowId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      )
      const json = await resp.json().catch(() => null)
      if (!resp.ok || !json?.success) {
        setError(saveError(resp.status, json))
        setSaving(false)
        return
      }
      saved = json.data
      if (!rowId && saved?.id) setCreatedId(saved.id)
    } catch (err) {
      setError(`Could not save the booking type: ${err.message}`)
      setSaving(false)
      return
    }

    // Sync reminders via PUT /api/bookings/event-types/[id]/reminders. The
    // endpoint takes the full set; server diffs against existing
    // rows. New rows on the form (no id, just _localId) get
    // server-issued ids back.
    const eventId = saved?.id || rowId
    if (eventId) {
      try {
        const reminderPayload = reminders.map(r => ({
          id: r.id,           // omitted for new rows; server treats as insert
          hours_before: Number(r.hours_before) || 0,
          channels: ['email'],
          email_template_id: r.email_template_id || null,
          email_subject: r.email_subject || null,
          active: r.active !== false,
        }))
        const resp = await fetch(`/api/bookings/event-types/${eventId}/reminders`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reminders: reminderPayload }),
        })
        const json = await resp.json()
        if (!json.success) {
          setError(`Saved event but reminder sync failed: ${json.error || 'unknown'}`)
          setSaving(false)
          return
        }
      } catch (e) {
        setError(`Saved event but reminder sync failed: ${e.message}`)
        setSaving(false)
        return
      }
    }

    router.push('/bookings/event-types')
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {error && (
        <div role="alert" className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          {error}
        </div>
      )}

      <BasicInfoSection
        name={name} setName={setName}
        description={description} setDescription={setDescription}
        duration={duration} setDuration={setDuration}
        buffer={buffer} setBuffer={setBuffer}
        maxDays={maxDays} setMaxDays={setMaxDays}
        staffRequired={staffRequired} setStaffRequired={setStaffRequired}
        color={color} setColor={setColor}
      />
      <AvailabilitySection
        availability={availability} dayIssues={dayIssues}
        toggleDay={toggleDay} updateWindow={updateWindow}
        addWindow={addWindow} removeWindow={removeWindow}
      />
      <CustomFieldsSection
        customFields={customFields} addCustomField={addCustomField}
        updateField={updateField} updateFieldOptions={updateFieldOptions}
        removeField={removeField}
      />
      <ConfirmationSection
        confirmationEnabled={confirmationEnabled} setConfirmationEnabled={setConfirmationEnabled}
        confirmationChannels={confirmationChannels} toggleConfirmationChannel={toggleConfirmationChannel}
        confirmEmail={confirmEmail} confirmWhatsapp={confirmWhatsapp}
        confirmationEmailTemplateId={confirmationEmailTemplateId} setConfirmationEmailTemplateId={setConfirmationEmailTemplateId}
        confirmationEmailSubject={confirmationEmailSubject} setConfirmationEmailSubject={setConfirmationEmailSubject}
        confirmationWaTemplateId={confirmationWaTemplateId} setConfirmationWaTemplateId={setConfirmationWaTemplateId}
        emailTemplates={emailTemplates} waTemplates={waTemplates}
      />
      <RemindersSection
        reminders={reminders} remindersLoaded={remindersLoaded}
        addReminder={addReminder} updateReminder={updateReminder}
        removeReminder={removeReminder} emailTemplates={emailTemplates}
      />
      <GlofoxSection
        createInGlofox={createInGlofox} setCreateInGlofox={setCreateInGlofox}
      />
      <WebhookSection
        webhookUrl={webhookUrl} setWebhookUrl={setWebhookUrl}
      />

      {/* Submit */}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="lg" loading={saving} disabled={!name.trim()}>
          {saving ? 'Saving...' : isEditing ? 'Save Changes' : 'Create event type'}
        </Button>
        <Button variant="ghost" size="lg" onClick={() => router.push('/bookings/event-types')}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
