'use client'

// Master-only matrix view: locations × per-location feature gates,
// grouped by organization. Mirrors LocationFeatures.jsx in semantics
// (same toggle pattern, same WEB/MOBILE separation, same notification-
// keys-excluded rule via isFeatureGatedByLocation), but renders a
// grid instead of one location at a time.
//
// Each cell write is independent — clicking a toggle updates that one
// (location, feature) pair via the browser Supabase client. Optimistic
// update with revert-on-failure. Per-cell busy state so multiple
// simultaneous toggles don't lock each other out.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { SMALL } from '@/components/admin/parts'
import { NOT_KNOWN } from '@/components/money/answers'
import { WEB_PERMISSIONS, MOBILE_PERMISSIONS, isFeatureGatedByLocation, isFeatureEnabledAtLocation } from '@shared/permissions'
import { BUNDLE_KEYS, BUNDLE_LABELS } from '@shared/permission-bundles'
import { nextRawFeatureValue, isBundleDenied, bundleDenialNote } from '@/lib/feature-toggle-ui'

// BUNDLES.5 — was a hand-rolled mirror of isFeatureEnabledAtLocation's
// polarity; now calls the real helper (same reasoning as
// LocationFeatures.jsx) so the matrix can't drift from the resolver,
// and correctly reflects bundle denial for bundle-owned keys too. This
// is the DISPLAY value only — what a click WRITES is a separate
// question, see nextRawFeatureValue below (final-review fix 2).
function isOn(features, key) {
  return isFeatureEnabledAtLocation({ features }, key)
}

// The 8 bundle "features" as {key, label} entries — shaped like a
// WEB_PERMISSIONS/MOBILE_PERMISSIONS entry so FeatureSection can
// render them with no special-casing.
const BUNDLE_FEATURES = BUNDLE_KEYS.map((key) => ({ key, label: BUNDLE_LABELS[key] }))

function ToggleCell({ on, busy, onClick, disabled, deniedNote, locationName, label }) {
  const isDisabled = busy || disabled
  const title = deniedNote
    ? `${deniedNote} — flip the bundle to change this`
    : (on ? 'Enabled — click to disable' : 'Disabled — click to enable')
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isDisabled}
      className="flex min-h-[44px] items-center gap-2 rounded-lg px-1 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px]"
      aria-pressed={on}
      aria-label={`${locationName} — ${label} toggle`}
      title={title}
    >
      <span className={`block h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors ${on ? 'bg-un1t-accent' : 'bg-un1t-muted'}`}>
        <span className={`block h-4 w-4 rounded-full bg-un1t-bg transition-transform ${on ? 'translate-x-4' : ''}`} />
      </span>
      <span className={on ? 'font-semibold text-un1t-text' : 'text-un1t-subtle'}>{on ? 'On' : 'Off'}</span>
    </button>
  )
}

export default function AdminFeatureMatrix({ organizations, locationsByOrg }) {
  const router = useRouter()

  // Local copy of every location's features map, keyed by location.id.
  // Seeded from the server-rendered locations on mount.
  const initialFeatures = {}
  for (const orgId of Object.keys(locationsByOrg)) {
    for (const loc of locationsByOrg[orgId]) {
      initialFeatures[loc.id] = loc.features || {}
    }
  }
  const [featuresByLoc, setFeaturesByLoc] = useState(initialFeatures)
  const [busyCell, setBusyCell] = useState(null)        // `${locationId}::${featureKey}`
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)
  // BUNDLES.5 Task 3 — the matrix defaults to a bundles-only view (8
  // columns, one per hub/module) rather than the full ~35-key
  // fine-grained grid; a master flips this to audit/adjust individual
  // keys when the 8 bundle toggles aren't enough.
  const [showAdvanced, setShowAdvanced] = useState(false)

  // Filter to location-gated features only — notification preferences
  // are personal and don't belong on a location-scoped matrix.
  const webFeatures = WEB_PERMISSIONS.filter(p => isFeatureGatedByLocation(p.key))
  const mobileFeatures = MOBILE_PERMISSIONS.filter(p => isFeatureGatedByLocation(p.key))

  const nameOf = (id) => Object.values(locationsByOrg).flat().find((l) => l.id === id)?.name || 'This location'

  async function toggle(locationId, featureKey) {
    const cellKey = `${locationId}::${featureKey}`
    setBusyCell(cellKey)
    setError(null)

    const current = featuresByLoc[locationId] || {}
    // BUNDLES.5 final-review fix 2 — write the RAW flip, never the
    // bundle-aware composite (`isOn`) — see LocationFeatures.jsx's
    // toggle() for the full reasoning (same bug, same fix, shared
    // helper). Bundle-denied cells are also rendered disabled below, so
    // this path isn't normally reachable for them — belt and braces.
    const next = { ...current, [featureKey]: nextRawFeatureValue(current, featureKey) }

    // Optimistic update — revert on failure. Save goes through the
    // master-only endpoint so the policy is enforced server-side
    // even though /admin/* itself is master-gated.
    setFeaturesByLoc({ ...featuresByLoc, [locationId]: next })
    try {
      const r = await fetch(`/api/locations/${locationId}/features`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ features: next }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(`${nameOf(locationId)}: ${j.error || `Save failed (${r.status})`}`)
        setFeaturesByLoc({ ...featuresByLoc, [locationId]: current })
        return
      }
      setSavedAt(new Date())
      router.refresh()
    } catch {
      setError(`${nameOf(locationId)}: ${NOT_KNOWN}`)
      setFeaturesByLoc({ ...featuresByLoc, [locationId]: current })
    } finally {
      setBusyCell(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-[1_1_280px] text-sm text-un1t-subtle">
          {showAdvanced
            ? 'Every feature, in its group and on its own.'
            : 'The 8 groups. Turning one off hides everything in it.'}
        </p>
        <Button type="button" variant="secondary" size="sm" className={SMALL} onClick={() => setShowAdvanced((v) => !v)}>
          {showAdvanced ? 'Show bundles only' : 'Show all feature keys'}
        </Button>
      </div>

      {error && <NoteStrip>{error}</NoteStrip>}
      {savedAt && !error && <p role="status" className="text-sm text-tone-mint-ink">Saved at {savedAt.toLocaleTimeString()}</p>}

      <FeatureSection
        title="Bundles"
        features={BUNDLE_FEATURES}
        organizations={organizations}
        locationsByOrg={locationsByOrg}
        featuresByLoc={featuresByLoc}
        busyCell={busyCell}
        onToggle={toggle}
      />

      {showAdvanced && (
        <>
          <FeatureSection
            title="Web features"
            features={webFeatures}
            organizations={organizations}
            locationsByOrg={locationsByOrg}
            featuresByLoc={featuresByLoc}
            busyCell={busyCell}
            onToggle={toggle}
          />

          <FeatureSection
            title="Mobile features"
            features={mobileFeatures}
            organizations={organizations}
            locationsByOrg={locationsByOrg}
            featuresByLoc={featuresByLoc}
            busyCell={busyCell}
            onToggle={toggle}
          />
        </>
      )}
    </div>
  )
}

function FeatureSection({
  title,
  features,
  organizations,
  locationsByOrg,
  featuresByLoc,
  busyCell,
  onToggle,
}) {
  if (features.length === 0) return null

  return (
    <section>
      <h3 className="mb-2 font-semibold text-un1t-text">{title}</h3>
      <div className="relative overflow-x-auto border-y border-un1t-border">
        <table className="border-collapse text-sm">
          <thead>
            <tr className="border-b border-un1t-border text-left text-un1t-subtle">
              <th scope="col" className={`${STICKY} min-w-[120px] py-2 pr-3 font-medium md:min-w-[180px]`}>Location</th>
              {features.map((f) => (
                <th key={f.key} scope="col" className="min-w-[96px] px-2 py-2 align-bottom font-medium" title={f.hint || ''}>{f.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {organizations.map((org) => {
              const locs = locationsByOrg[org.id] || []
              if (locs.length === 0) return null
              return (
                <FeatureOrgRows
                  key={org.id}
                  org={org}
                  locations={locs}
                  features={features}
                  featuresByLoc={featuresByLoc}
                  busyCell={busyCell}
                  onToggle={onToggle}
                />
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const STICKY = 'sticky left-0 z-10 bg-un1t-bg'

function FeatureOrgRows({ org, locations, features, featuresByLoc, busyCell, onToggle }) {
  return (
    <>
      <tr>
        <th scope="rowgroup" colSpan={features.length + 1} className="pt-3 text-left text-sm font-semibold text-un1t-text">
          <span className="sticky left-0">{org.name}</span>
        </th>
      </tr>
      {locations.map((loc) => (
        <tr key={loc.id} className="border-b border-un1t-border last:border-0">
          <th scope="row" className={`${STICKY} py-1 pr-3 text-left font-medium text-un1t-text`}>{loc.name}</th>
          {features.map((f) => {
            const locFeatures = featuresByLoc[loc.id]
            const denied = isBundleDenied(locFeatures, f.key)
            return (
              <td key={f.key} className="px-2 py-1">
                <ToggleCell
                  on={isOn(locFeatures, f.key)}
                  busy={busyCell === `${loc.id}::${f.key}`}
                  onClick={() => onToggle(loc.id, f.key)}
                  disabled={denied}
                  deniedNote={denied ? bundleDenialNote(f.key) : null}
                  locationName={loc.name}
                  label={f.label}
                />
              </td>
            )
          })}
        </tr>
      ))}
    </>
  )
}
