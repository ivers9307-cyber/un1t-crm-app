'use client'

// TZ.2 — the location timezone picker. Searchable; the common zones first,
// then every zone the browser knows (D1 = A), each with its current UTC
// offset; and the D8 hint when the zone looks wrong for the country (a
// warning, never a block). The value is validated again on the server
// (canonicalZone in POST /api/locations) and in the DB (mig 719), so this is
// the convenience, not the fence.

import { useId, useMemo, useState, useSyncExternalStore } from 'react'
import { FULL } from '@/components/staff-form/parts'
import { COMMON_ZONES, allZones, countryZoneMismatch, filterZones, zoneOffsetLabel } from '@/lib/timezone-options'

// The full zone list comes from the RUNTIME's Intl, and Node's and the
// browser's can differ (Safari spells some links differently), so the server
// render and the hydrating render show only the common zones (+ the value);
// the full list appears once hydrated. No setState-in-effect needed.
const noop = () => () => {}
const useHydrated = () => useSyncExternalStore(noop, () => true, () => false)

const display = (z) => z.replace(/_/g, ' ')

/**
 * @param {{ value: string, onChange: (zone: string) => void, country?: string,
 *           label?: string, nowMs?: number }} props
 */
export default function TimezoneSelect({ value, onChange, country, label = 'Timezone', nowMs }) {
  const id = useId()
  const [query, setQuery] = useState('')
  const hydrated = useHydrated()
  const zones = hydrated ? allZones() : COMMON_ZONES
  // One offset label per zone, computed once per render clock (the picker opens
  // for seconds, so a stale offset across a DST instant is harmless).
  const at = nowMs ?? null
  const labels = useMemo(() => {
    const ms = at ?? Date.now()
    return new Map(zones.map((z) => [z, zoneOffsetLabel(z, ms)]))
  }, [zones, at])
  const optionLabel = (z) => {
    const off = labels.get(z) ?? zoneOffsetLabel(z, at ?? Date.now())
    return off ? `${display(z)} (${off})` : display(z)
  }

  const matches = filterZones(zones, query)
  const searching = matches !== zones
  // The current value stays in the list so the select never shows a value it
  // lacks (a search that filtered it out, or a zone outside COMMON_ZONES
  // before hydration).
  const keepValue = (list) => (value && !list.includes(value) ? [value, ...list] : list)
  const shown = searching ? keepValue(matches) : null
  const common = new Set(COMMON_ZONES)
  const rest = zones.filter((z) => !common.has(z))
  if (value && !common.has(value) && !rest.includes(value)) rest.unshift(value)
  const hint = countryZoneMismatch(country, value)

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-un1t-text green:mb-1.5 green:text-[15px] green:font-semibold">{label} *</label>
      <input
        type="search"
        aria-label="Search timezones"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search, e.g. New York"
        className={`${FULL} mb-2`}
      />
      <select
        id={id}
        required
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        className={FULL}
      >
        {searching ? (
          <>
            {shown.map((z) => <option key={z} value={z}>{optionLabel(z)}</option>)}
            {matches.length === 0 && <option value="" disabled>No timezone matches “{query.trim()}”</option>}
          </>
        ) : (
          <>
            <optgroup label="Common">
              {COMMON_ZONES.map((z) => <option key={z} value={z}>{optionLabel(z)}</option>)}
            </optgroup>
            {rest.length > 0 && (
              <optgroup label="All timezones">
                {rest.map((z) => <option key={z} value={z}>{optionLabel(z)}</option>)}
              </optgroup>
            )}
          </>
        )}
      </select>
      {hint && (
        <p role="status" className="mt-1 text-sm text-tone-apricot-ink">{hint}</p>
      )}
    </div>
  )
}
