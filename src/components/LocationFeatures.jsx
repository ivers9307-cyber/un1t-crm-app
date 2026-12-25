'use client'

// Per-location feature gates (migration 032). MASTER-ONLY edit
// (audit Nov 2026 — was owner-or-master, RLS still let owners
// touch the column). Saves now go through PUT /api/locations/[id]/features
// which gates on canEditLocationFeatures().
//
// Toggling a feature OFF here disables it for every user at this
// location, regardless of their role default or per-user permission.
// Notification preferences (notify_*) are NOT location-gated — they
// stay user-controlled — and are filtered out below.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown } from 'lucide-react'
import { WEB_PERMISSIONS, MOBILE_PERMISSIONS, isFeatureGatedByLocation, isFeatureEnabledAtLocation } from '@shared/permissions'
import { BUNDLE_KEYS, BUNDLE_LABELS } from '@shared/permission-bundles'
import FormSection from './FormSection'
import NoteStrip from './NoteStrip'
import { FormGroup } from './staff-form/FormMenu'
import { HINT, SwitchRow } from './staff-form/parts'
import { nextRawFeatureValue, isBundleDenied, bundleDenialNote } from '@/lib/feature-toggle-ui'

// BUNDLES.5 — was a hand-rolled `isOn(features, key)` mirror of
// isFeatureEnabledAtLocation's polarity; now calls the REAL helper so
// this UI can never drift from the resolver it's previewing (it also
// now needs to account for the bundle layer, not just the individual
// key, and re-deriving that here would be exactly the kind of second
// implementation the bundle layer's own polarity tests exist to catch
// drift in). This is the DISPLAY value only — what a click WRITES is a
// separate question, see nextRawFeatureValue below (final-review fix 2).
function isOn(features, key) {
  return isFeatureEnabledAtLocation({ features }, key)
}

const LIST = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-x-8 [&>*]:border-t [&>*]:border-un1t-border'

export default function LocationFeatures({ location }) {
  const router = useRouter()
  const [features, setFeatures] = useState(location.features || {})
  const [busyKey, setBusyKey] = useState(null)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  // Filter out notification keys — those are personal preferences,
  // not something a location admin should override.
  const webFeatures = WEB_PERMISSIONS.filter(p => isFeatureGatedByLocation(p.key))
  const mobileFeatures = MOBILE_PERMISSIONS.filter(p => isFeatureGatedByLocation(p.key))

  async function toggle(key) {
    setBusyKey(key); setError(null)
    // BUNDLES.5 final-review fix 2 — write the RAW flip, never the
    // bundle-aware composite (`isOn`/isFeatureEnabledAtLocation). Using
    // the composite here used to silently promote a bundle-denied key's
    // unset/true raw value to an explicit `true` with zero visible
    // effect (the bundle still denies it) — a stray override nobody
    // remembers setting, waiting to surprise the next person who
    // re-enables the bundle. Bundle-denied rows are also rendered
    // disabled below (isBundleDenied), so in practice this path isn't
    // reachable for them anyway — this is the belt to that braces.
    const next = { ...features, [key]: nextRawFeatureValue(features, key) }
    // Optimistic update — revert on failure.
    setFeatures(next)
    try {
      const r = await fetch(`/api/locations/${location.id}/features`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ features: next }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Save failed (${r.status})`)
        setFeatures(features) // revert
        return
      }
      setSavedAt(new Date())
      // Refresh server components so the gate takes effect immediately
      // for the operator (their own activeLocation will pick up the
      // new features map on next render).
      router.refresh()
    } catch (e) {
      setError(e instanceof TypeError
        ? 'No answer came back, so this may or may not be saved. Check your connection and reload the page to see.'
        : e.message)
      setFeatures(features)
    } finally {
      setBusyKey(null)
    }
  }

  function row(kind, f) {
    const denied = isBundleDenied(features, f.key)
    return (
      <SwitchRow
        key={`${kind}-${f.key}`}
        label={f.label}
        name={`${f.label} toggle`}
        hint={f.hint}
        checked={isOn(features, f.key)}
        onChange={() => toggle(f.key)}
        disabled={busyKey === f.key || denied}
        title={denied ? bundleDenialNote(f.key) : undefined}
        warning={denied ? `${bundleDenialNote(f.key)}. Turn the bundle on to change this.` : null}
      />
    )
  }

  // Bundles render FIRST (BUNDLES.5 Task 3): the few switches most masters
  // want. The single features are a closed list below them, because people come
  // to flip one thing, not to browse.
  return (
    <div className="space-y-6">
      <div className="sticky top-0 z-20 space-y-3 bg-un1t-bg empty:hidden">
        {error && <NoteStrip>{error}</NoteStrip>}
        {savedAt && !error && (
          <p role="status" className="py-1 text-sm font-medium text-tone-mint-ink">Saved at {savedAt.toLocaleTimeString()}</p>
        )}
      </div>

      <FormGroup id="feature-bundles" label="Bundles">
        <FormSection
          title="Bundles"
          hint="Each bundle switches a whole area on or off for every user at this studio, straight away. Turning one off hides everything in it, including the single features below that belong to it. What each person may do is still decided by their role and their own permissions."
        >
          <div className={LIST}>
            {BUNDLE_KEYS.map((key) => (
              <SwitchRow
                key={`bundle-${key}`}
                label={BUNDLE_LABELS[key]}
                name={`${BUNDLE_LABELS[key]} toggle`}
                checked={isOn(features, key)}
                onChange={() => toggle(key)}
                disabled={busyKey === key}
              />
            ))}
          </div>
        </FormSection>
      </FormGroup>

      <FormGroup id="feature-single" label="Single features">
        <details className="group rounded-xl border border-un1t-border bg-un1t-surface green:rounded-[16px] green:border-0">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 rounded-xl p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent sm:p-5 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">
              <span className="block text-base font-semibold text-un1t-text green:text-lg green:font-bold">Single features</span>
              <span className={`mt-0.5 block ${HINT}`}>{webFeatures.length + mobileFeatures.length} switches, for turning off one thing on its own.</span>
            </span>
            <ChevronDown size={16} className="shrink-0 text-un1t-subtle transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-6 px-4 pb-4 sm:px-5 sm:pb-5">
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-un1t-text green:text-base">Web features</h3>
              <div className={LIST}>{webFeatures.map((f) => row('web', f))}</div>
            </section>
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-un1t-text green:text-base">Mobile features</h3>
              <p className={HINT}>Each person&apos;s own notification choices are not listed here.</p>
              <div className={LIST}>{mobileFeatures.map((f) => row('mobile', f))}</div>
            </section>
          </div>
        </details>
      </FormGroup>
    </div>
  )
}
