'use client'

// W1.M2 — the per-location "Membership source" card.
//
// Settings → Integrations → Membership source → Manage (the Integrations
// hub's drawer, INTEGONE.1; it sat above the retired per-location
// Integrations tab's strip before): which system is the source of truth
// for memberships at this studio
// (locations.membership_source, mig 717). The choices are every value the
// CHECK admits; one with no registered provider yet (un1t) is listed but
// DISABLED, and the route refuses it too (the registry decides, see
// src/lib/membership/source.js).
//
// The current STATE arrives as a prop, resolved server-side by the drawer's
// context route (membershipSourceState, src/lib/integrations-hub-location.js): a client component cannot ask the seam itself
// without dragging @/lib/glofox into the browser bundle. Saving goes
// through PUT /api/locations/[id]/membership-source (owner here or master;
// the same guard the drawer's `canEdit` mirrors), then router.refresh() so
// the hub's cards and every gated page re-read the row.
//
// Switching to "none" never deletes a credential: the route says
// `warning: 'glofox_credentials_kept'` and the card repeats it.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { Box, ErrorNote, Group, noAnswer, SavedNote, SaveRow } from './integrations/parts'
import { MEMBERSHIP_SOURCE_CHOICES, NOT_AVAILABLE_YET_LABEL, GLOFOX_CREDENTIALS_KEPT } from '@/lib/membership/choices'

const STATE_COPY = {
  none: { tone: 'neutral', label: 'No membership source' },
  configured: { tone: 'mint', label: 'Connected' },
  unconfigured: { tone: 'apricot', label: 'Credentials incomplete' },
  unknown: { tone: 'apricot', label: 'Could not load' },
}

function StateChip({ membershipSource }) {
  const state = membershipSource?.state || 'none'
  const copy = STATE_COPY[state] || STATE_COPY.none
  const choice = MEMBERSHIP_SOURCE_CHOICES.find((c) => c.key === membershipSource?.source)
  const label = state === 'none' || !choice ? copy.label : `${choice.label}: ${copy.label}`
  return <Tag tone={copy.tone}>{label}</Tag>
}

export default function MembershipSourceCard({ locationId, membershipSource, canEdit }) {
  const router = useRouter()
  // The row's value is the source of truth for the select; a failed read
  // (state 'unknown', source null) starts the select on 'none' but says so
  // in copy, never pretending the studio has no source.
  const current = membershipSource?.source || 'none'
  const [value, setValue] = useState(current)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [savedFlash, setSavedFlash] = useState(false)

  const dirty = value !== current
  const readFailed = membershipSource?.state === 'unknown'

  async function save() {
    if (!dirty || saving) return
    setSaving(true); setError(null); setNotice(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/membership-source`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ membership_source: value }),
      }).catch(noAnswer())
      const j = await res.json()
      if (!res.ok || !j.success) {
        setError(j.error || `HTTP ${res.status}`)
      } else {
        if (j.warning === GLOFOX_CREDENTIALS_KEPT) {
          setNotice('The Glofox credentials were kept. To remove them, use Disconnect on the Glofox tab or in the Integrations hub.')
        }
        setSavedFlash(true)
        setTimeout(() => setSavedFlash(false), 2000)
        router.refresh()
      }
    } catch (e) {
      setError(e?.message || 'Network error')
    } finally {
      setSaving(false)
    }
  }

  const hint = MEMBERSHIP_SOURCE_CHOICES.find((c) => c.key === value)?.hint
  const missing = membershipSource?.state === 'unconfigured' && Array.isArray(membershipSource.missing) ? membershipSource.missing : []

  return (
    <Group
      first
      title="Membership source"
      tag={<StateChip membershipSource={membershipSource} />}
      hint={(
        <>
          Where memberships, bookings and credits come from at this studio. Radars, the membership trend, class
          automations and Mia&apos;s booking tools follow it. A studio with no source is a lead CRM only.
        </>
      )}
    >
      {readFailed && (
        <NoteStrip tone="apricot">
          Could not load the membership source for this studio. Try again, and save only if you mean to change it.
        </NoteStrip>
      )}
      <Box
        as="select"
        id="membership-source"
        label="Membership source"
        hint={hint}
        className="max-w-sm"
        value={value}
        disabled={!canEdit}
        onChange={(e) => setValue(e.target.value)}
      >
        {MEMBERSHIP_SOURCE_CHOICES.map((c) => (
          <option key={c.key} value={c.key} disabled={!c.registered}>
            {c.registered ? c.label : `${c.label} (${NOT_AVAILABLE_YET_LABEL})`}
          </option>
        ))}
      </Box>
      {missing.length > 0 && <p className="text-sm text-tone-apricot-ink">Missing: {missing.join(', ')}.</p>}
      <ErrorNote>{error}</ErrorNote>
      {notice && <NoteStrip tone="apricot">{notice}</NoteStrip>}
      {canEdit && (
        <SaveRow onSave={save} saving={saving} disabled={!dirty} aria-label="Save membership source" saved={savedFlash && <SavedNote />} />
      )}
    </Group>
  )
}
