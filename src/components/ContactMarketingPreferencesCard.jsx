'use client'

// CONSENT.1 — operator-facing marketing-channel toggles for the
// contact profile page.
//
// Lets master / owner-tier roles flip the three MARKETING channels
// (email_marketing, sms_marketing, whatsapp_marketing) for a contact.
// Transactional / administrative sends (booking confirmations,
// reminders, account updates) stay always-on and are not editable
// from this card — operators almost never want to disable those, and
// the customer's own preference centre at /preferences/[token]
// already covers that case.
//
// Lazy-loads on mount so the contact page doesn't pay a round-trip
// for it on initial render. Optimistic UI: the toggle flips
// immediately, then either stays put on success or rolls back if
// the API rejects.

import { useState, useEffect } from 'react'
import { Mail, MessageSquare, MessageCircle, Loader2, Lock, CheckCircle2 } from 'lucide-react'
import { Modal, Button, Card, Field, Loading, Tag } from '@/components/ui'
import { FIELD, Notice, SUBHEAD, TOUCH } from '@/components/contact/profile-ui'
import { STUDIO_CONSENT_REASONS, STUDIO_CONSENT_NOTE_MAX } from '@/lib/studio-consent-reasons'

// STAFFCONSENT.1 — the words staff pick from when switching one studio's
// marketing email. The keys are stored on consent_log.reason.
const REASON_LABELS = {
  in_person: 'They asked in person',
  phone: 'They asked by phone',
  email: 'They asked by email',
  signed_form: 'They signed a form',
  other: 'Other (say why below)',
}

const MARKETING_CHANNELS = [
  {
    key: 'email_marketing',
    label: 'Email',
    description: 'Promotions, class updates, newsletters',
    Icon: Mail,
  },
  {
    key: 'sms_marketing',
    label: 'SMS',
    description: 'Promotions and offers via text',
    Icon: MessageSquare,
  },
  {
    key: 'whatsapp_marketing',
    label: 'WhatsApp',
    description: 'Promotions and offers via WhatsApp',
    Icon: MessageCircle,
  },
]

const TRANSACTIONAL_CHANNELS = [
  { key: 'email_administrative',    label: 'Email',    Icon: Mail },
  { key: 'sms_administrative',      label: 'SMS',      Icon: MessageSquare },
  { key: 'whatsapp_administrative', label: 'WhatsApp', Icon: MessageCircle },
]

// The whole 44px square answers on a phone; the drawn switch stays small.
function Switch({ on, onClick, disabled = false, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      aria-label={label}
      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end rounded-lg disabled:opacity-50 md:min-h-[32px]"
    >
      <span className={`relative inline-flex h-6 w-10 items-center rounded-full transition-colors ${on ? 'bg-un1t-accent' : 'bg-un1t-muted'}`}>
        <span className={`inline-block h-5 w-5 rounded-full bg-un1t-bg shadow transition-transform ${on ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
      </span>
    </button>
  )
}

function ReadOnly() {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-un1t-subtle">
      <Lock size={12} aria-hidden="true" /> read-only
    </span>
  )
}

export default function ContactMarketingPreferencesCard({ contactId, canEdit, glofoxMembershipStatus }) {
  // CONSENT.2 — flag this card when the contact is a ClassPass user.
  // Mig 151's trigger blanket-disables every channel (marketing AND
  // administrative) on transition to classpass_payg, so any ClassPass
  // contact's panel will appear all-off. Show a banner so the
  // operator understands why and knows that re-enabling a channel
  // here will stick (the trigger only fires on STATUS transitions,
  // not on every contact write).
  const isClasspass = glofoxMembershipStatus === 'classpass_payg'
  const [prefs, setPrefs] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [savingKey, setSavingKey] = useState(null)
  const [savedKey, setSavedKey] = useState(null)
  // STAFFCONSENT.1 — per-studio lists and the reason dialog.
  const [studios, setStudios] = useState([])
  const [studiosError, setStudiosError] = useState(false)
  const [pending, setPending] = useState(null) // { location_id, name, next }
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [studioSaving, setStudioSaving] = useState(false)
  const [studioError, setStudioError] = useState(null)
  const [studioNotice, setStudioNotice] = useState(null)

  // The overall email switch fans an opt-out to every studio row (mig 489),
  // so after it changes the studio list is re-read rather than guessed.
  async function reloadStudios() {
    try {
      const r = await fetch(`/api/contacts/${contactId}/marketing-preferences`)
      const j = await r.json()
      if (j.success) {
        setStudios(Array.isArray(j.studios) ? j.studios : [])
        setStudiosError(Boolean(j.studios_error))
      }
    } catch {
      setStudiosError(true)
    }
  }

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const r = await fetch(`/api/contacts/${contactId}/marketing-preferences`)
        const j = await r.json()
        if (cancelled) return
        if (j.success) {
          setPrefs(j.preferences)
          setStudios(Array.isArray(j.studios) ? j.studios : [])
          setStudiosError(Boolean(j.studios_error))
        } else setError(j.error || 'Failed to load preferences')
      } catch (e) {
        if (!cancelled) setError(e?.message || 'Network error')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [contactId])

  async function toggle(key) {
    if (!canEdit || !prefs) return
    const before = prefs[key]
    const next = !before
    // Optimistic flip.
    setPrefs({ ...prefs, [key]: next })
    setSavingKey(key)
    setError(null)
    try {
      const r = await fetch(`/api/contacts/${contactId}/marketing-preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: next }),
      })
      const j = await r.json()
      if (!r.ok || !j.success) {
        // Roll back.
        setPrefs((p) => ({ ...p, [key]: before }))
        setError(j.error || `HTTP ${r.status}`)
      } else {
        setSavedKey(key)
        if (key === 'email_marketing') reloadStudios()
        setTimeout(() => setSavedKey((k) => (k === key ? null : k)), 1500)
      }
    } catch (e) {
      setPrefs((p) => ({ ...p, [key]: before }))
      setError(e?.message || 'Network error')
    } finally {
      setSavingKey(null)
    }
  }

  function openStudioSwitch(studio) {
    if (!studio.can_edit) return
    setPending({ location_id: studio.location_id, name: studio.name, next: !studio.email_marketing })
    setReason('')
    setNote('')
    setStudioError(null)
    setStudioNotice(null)
  }

  const noteTrimmed = note.trim()
  const canSaveStudio = Boolean(pending && reason && (reason !== 'other' || noteTrimmed.length > 0) && !studioSaving)

  async function saveStudioSwitch() {
    if (!canSaveStudio) return
    setStudioSaving(true)
    setStudioError(null)
    try {
      const r = await fetch(`/api/contacts/${contactId}/studio-consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: pending.location_id,
          email_marketing: pending.next,
          reason,
          ...(noteTrimmed ? { note: noteTrimmed } : {}),
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.success) {
        setStudioError(j.error || `Could not save (HTTP ${r.status})`)
        return
      }
      // Either way the studio now holds pending.next: a change, or it already did.
      setStudios((list) => list.map((s) => (s.location_id === pending.location_id ? { ...s, email_marketing: pending.next } : s)))
      const changed = Array.isArray(j.data?.changed) ? j.data.changed : []
      setStudioNotice(changed.length === 0
        ? `${pending.name} was already ${pending.next ? 'on' : 'off'}. Nothing changed and no reason was recorded.`
        : null)
      setPending(null)
    } catch (e) {
      setStudioError(e?.message || 'Network error')
    } finally {
      setStudioSaving(false)
    }
  }

  return (
    <Card title="Marketing preferences" actions={!canEdit && <ReadOnly />}>
      {loading && (
        <Loading size="sm" inline />
      )}

      {!loading && error && (
        <Notice className="mb-3">{error}</Notice>
      )}

      {!loading && isClasspass && (
        <Notice tone="apricot" className="mb-3">
          <div>
            <div className="font-semibold">Auto-unsubscribed (ClassPass policy)</div>
            <div className="mt-0.5">
              Every channel — marketing AND transactional — is disabled by default for
              ClassPass contacts to protect deliverability. You can re-enable individual
              channels below if you genuinely need to message this person; the trigger
              won&apos;t override your choice on subsequent contact updates.
            </div>
          </div>
        </Notice>
      )}

      {!loading && prefs && (
        <>
          <div className="divide-y divide-un1t-border">
            {MARKETING_CHANNELS.map(({ key, label, description, Icon }) => {
              const on = !!prefs[key]
              const saving = savingKey === key
              const saved  = savedKey === key
              return (
                <div key={key} className="flex items-center justify-between gap-2 py-1">
                  <div className="flex items-start gap-2 min-w-0">
                    <Icon size={16} className={`mt-0.5 shrink-0 ${on ? 'text-un1t-accent' : 'text-un1t-subtle'}`} aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-sm text-un1t-text">{label}</div>
                      <div className="text-xs text-un1t-subtle">{description}</div>
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {saving && <Loader2 size={16} className="animate-spin text-un1t-subtle" aria-label="Saving" />}
                    {!saving && saved && <CheckCircle2 size={16} className="text-tone-mint-ink" aria-label="Saved" />}
                    <Switch
                      on={on}
                      onClick={() => toggle(key)}
                      disabled={!canEdit || saving}
                      label={`${label} marketing`}
                    />
                  </span>
                </div>
              )
            })}
          </div>

          {/* STAFFCONSENT.1 — each studio's own marketing email list. A
              person can be on one studio's list and off another's; the
              overall switch above does not change these. */}
          {(studios.length > 0 || studiosError) && (
            <div className="mt-3 border-t border-un1t-border pt-3">
              <div className={`mb-1 ${SUBHEAD}`}>
                Studio lists (marketing email)
              </div>
              {studioNotice && (
                <Notice tone="apricot" className="mb-2">{studioNotice}</Notice>
              )}
              {studiosError && (
                <Notice className="mb-2">Could not load the studio lists. Reload to try again.</Notice>
              )}
              <div className="divide-y divide-un1t-border">
                {studios.map((studio) => {
                  const on = !!studio.email_marketing
                  return (
                    <div key={studio.location_id} className="flex items-center justify-between gap-2 py-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <Mail size={16} className={`shrink-0 ${on ? 'text-un1t-accent' : 'text-un1t-subtle'}`} aria-hidden="true" />
                        <span className="text-sm text-un1t-text truncate">{studio.name}</span>
                        <Tag tone={on ? 'mint' : 'neutral'}>{on ? 'On' : 'Off'}</Tag>
                      </div>
                      {studio.can_edit ? (
                        <Switch
                          on={on}
                          onClick={() => openStudioSwitch(studio)}
                          label={`${on ? 'Switch off' : 'Switch on'} marketing email at ${studio.name}`}
                        />
                      ) : (
                        <ReadOnly />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Transactional / utility — explicitly always-on per the
              CLAUDE.md "opting out of marketing should never block a
              booking reminder" convention. Shown for reassurance so
              the operator can see what WILL still go through. */}
          <div className="mt-3 border-t border-un1t-border pt-3">
            <div className="flex items-start gap-2 text-sm text-un1t-subtle">
              <Lock size={14} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-medium text-un1t-text">Transactional sends remain on</div>
                <div className="mt-1">
                  Booking confirmations, class reminders, schedule changes and account
                  updates always go through on{' '}
                  {TRANSACTIONAL_CHANNELS
                    .filter((c) => prefs[c.key] !== false)
                    .map((c) => c.label)
                    .join(' · ') || '—'}
                  . The customer can change this themselves via their preference
                  centre link.
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      <Modal
        open={Boolean(pending)}
        onClose={() => { if (!studioSaving) setPending(null) }}
        title={pending ? `${pending.next ? 'Switch on' : 'Switch off'} marketing email at ${pending.name}` : ''}
        size="sm"
        footer={(
          <>
            <Button type="button" variant="secondary" onClick={() => setPending(null)} disabled={studioSaving}>
              Cancel
            </Button>
            <Button type="button" onClick={saveStudioSwitch} disabled={!canSaveStudio} loading={studioSaving}>
              Save
            </Button>
          </>
        )}
      >
        {pending && (
          <div className="space-y-3">
            <p className="text-sm text-un1t-subtle">
              {pending.next
                ? `This person will get ${pending.name}'s marketing emails again. Only do this if they asked.`
                : `This person will stop getting ${pending.name}'s marketing emails. Other studios are not changed.`}
            </p>
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium text-un1t-text mb-1">Why?</legend>
              {STUDIO_CONSENT_REASONS.map((key) => (
                <label key={key} className={`flex items-center gap-2 text-sm text-un1t-text ${TOUCH}`}>
                  <input
                    type="radio"
                    name="studio-consent-reason"
                    value={key}
                    checked={reason === key}
                    onChange={() => setReason(key)}
                  />
                  {REASON_LABELS[key]}
                </label>
              ))}
            </fieldset>
            <Field
              id="studio-consent-note"
              label={reason === 'other' ? 'Note (required)' : 'Note (optional)'}
              hint={`At most ${STUDIO_CONSENT_NOTE_MAX} characters.`}
            >
              {(controlProps) => (
              <textarea
                {...controlProps}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={STUDIO_CONSENT_NOTE_MAX}
                rows={3}
                className={FIELD}
              />
              )}
            </Field>
            {studioError && (
              <Notice>{studioError}</Notice>
            )}
          </div>
        )}
      </Modal>
    </Card>
  )
}
