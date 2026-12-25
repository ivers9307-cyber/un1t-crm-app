import { Tag } from '@/components/ui'
import { geofencePermissionChip } from '@/lib/geofence-permission-chips'

const TONES = { green: 'mint', amber: 'apricot', red: 'rose', neutral: 'neutral' }

/**
 * A device's background-location permission. Null means it has never reported,
 * which is drawn as a dash and NEVER as denied: no data is not a denial.
 */
export default function LocationPermissionTag({ value }) {
  const chip = geofencePermissionChip(value)
  if (!chip) return <span className="text-un1t-subtle" title="Location permission not reported">—</span>
  return <Tag tone={TONES[chip.tone]}>{chip.label}</Tag>
}
