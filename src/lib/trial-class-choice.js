// STUCKTRIAL.1 — the class a trial buyer picked before paying, as one line for
// staff: "TETRA, Sun 27 Dec, 09:00" on the studio's clock. A stuck purchase is
// fulfilled by hand in Glofox, and the class is only booked automatically after
// an automatic grant, so whoever adds the plan has to book the class too.
import { formatClassTime } from '@/lib/agent/dublin-format'
import { zoneOfLocation } from '@/lib/location-time'

/**
 * @param {{ class_name?: string|null, class_starts_at?: string|null }} row trial_purchases row
 * @param {{ timezone?: string|null }|null} [location]
 * @returns {string|null} null when they picked no class
 */
export function chosenClassLabel(row, location) {
  const name = String(row?.class_name || '').replace(/\s+/g, ' ').trim()
  const startMs = Date.parse(row?.class_starts_at || '')
  if (!name && !Number.isFinite(startMs)) return null
  if (!Number.isFinite(startMs)) return name
  return `${name || 'A class'}, ${formatClassTime(Math.floor(startMs / 1000), zoneOfLocation(location))}`
}
