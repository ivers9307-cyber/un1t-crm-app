import { formatRecordTime } from '@/lib/record-time'

// TZ.16 (D3 = A) — the approval day in the studio's zone (the viewer's active
// studio, `user.activeLocation.timezone`), abbreviation only when the browser
// is elsewhere.
export function formatDay(iso, zone, viewerZone = null) {
  if (!iso) return 'an unknown date'
  return formatRecordTime(new Date(iso), zone, { dateStyle: 'medium' }, 'en-IE', viewerZone)
}

export function timeAgo(iso) {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  const min = Math.floor(ms / 60_000)
  if (min < 60) return `${min}m ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return `${d}d ago`
}
