// CARDLENS.2 — which studio a row on the contact page belongs to. `names` is
// studioNameMap() output: empty for a single-studio person, so nothing renders.
import { Tag } from '@/components/ui'

export default function StudioTag({ locationId, names }) {
  const name = locationId ? names?.[locationId] : null
  if (!name) return null
  return <Tag className="shrink-0 whitespace-nowrap">{name}</Tag>
}
