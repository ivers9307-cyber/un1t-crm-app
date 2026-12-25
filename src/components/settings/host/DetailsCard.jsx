'use client'

// The host's name, email and the two fees. `loaded` is the last row a load, a
// save or a Stripe check brought: a new one refills the boxes. A quiet re-read
// (the saved card was removed) does not, so nothing half typed is lost.
import { useState } from 'react'
import { Save } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { centsToEuroInput, euroInputToCents } from './values'
import { send, problem } from './requests'
import { ACTIONS, Done, FULL } from './parts'

const boxes = (h) => ({
  name: h.name || '',
  email: h.email || '',
  feeEuros: centsToEuroInput(h.platform_fee_cents),
  hireFeeEuros: centsToEuroInput(h.venue_hire_fee_cents),
})

export default function DetailsCard({ hostId, loaded, applyHost }) {
  const [seen, setSeen] = useState(loaded)
  const [typed, setTyped] = useState(() => boxes(loaded))
  if (seen !== loaded) {
    setSeen(loaded)
    setTyped(boxes(loaded))
  }
  const { name, email, feeEuros, hireFeeEuros } = typed
  const set = (patch) => setTyped((t) => ({ ...t, ...patch }))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState(null)

  async function save(e) {
    e.preventDefault()
    if (!name.trim() || saving) return
    setSaving(true)
    setSaved(false)
    setSaveError(null)
    try {
      applyHost(await send(`/api/hosts/${hostId}`, {
        method: 'PATCH',
        body: {
          name: name.trim(),
          email: email.trim() || null,
          platform_fee_cents: euroInputToCents(feeEuros),
          venue_hire_fee_cents: euroInputToCents(hireFeeEuros),
        },
      }))
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setSaveError(problem(err, 'What you typed is still here. Open this host in another tab to see what is saved, or save again.'))
    } finally {
      setSaving(false)
    }
  }

  const money = { type: 'number', min: '0', step: '0.01', inputMode: 'decimal', placeholder: '0.00', className: FULL }
  return (
    <FormSection title="Host details">
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="edit-host-name" label="Name" required>
            {(p) => <input {...p} value={name} onChange={(e) => set({ name: e.target.value })} className={FULL} />}
          </Field>
          <Field id="edit-host-email" label="Email" hint="Where Stripe sends onboarding and payout notices.">
            {(p) => (
              <input {...p} type="email" value={email} onChange={(e) => set({ email: e.target.value })} placeholder="organiser@example.com" className={FULL} />
            )}
          </Field>
          <Field
            id="edit-host-fee"
            label="Booking fee per ticket (€)"
            hint={`${PLATFORM_NAME} keeps this on every ticket the host sells. Leave blank for no fee.`}
          >
            {(p) => <input {...p} {...money} value={feeEuros} onChange={(e) => set({ feeEuros: e.target.value })} />}
          </Field>
          {/* HIREFEE.1 — charged to the host's saved card two days before each
              event they hold at a studio. A fee already being charged or paid
              keeps its amount. */}
          <Field
            id="edit-host-hire-fee"
            label="Venue hire fee per event (€)"
            hint="Charged to the host's saved card two days before each event at a studio. Leave blank for no fee."
          >
            {(p) => <input {...p} {...money} max="10000" value={hireFeeEuros} onChange={(e) => set({ hireFeeEuros: e.target.value })} />}
          </Field>
        </div>
        {saveError && <NoteStrip>{saveError}</NoteStrip>}
        <div className={ACTIONS}>
          <Button type="submit" icon={Save} loading={saving} disabled={!name.trim()}>Save changes</Button>
          {saved && <Done>Saved.</Done>}
        </div>
      </form>
    </FormSection>
  )
}
