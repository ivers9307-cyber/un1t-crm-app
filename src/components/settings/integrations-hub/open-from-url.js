/**
 * INTEGONE.1 — may the hub open `cardKey`'s drawer for `locationId` from the
 * URL? Only when that card (and, for per-row cards, that location's row) is on
 * screen for this viewer and readable: a drawer opened over an unread row is
 * an action on a state we could not read (HUBREAD.1). Anything else is
 * ignored, never an error. Pure.
 */
export function canOpenFromUrl(data, isMaster, cardKey, locationId) {
  if (!data || !cardKey || !locationId) return false
  if (!(data.locations || []).some((l) => l.id === locationId)) return false
  const rowOf = (arr) => (arr || []).find((r) => r.locationId === locationId) || null
  const readableRow = (arr) => {
    const r = rowOf(arr)
    return !!r && r.status !== 'unknown'
  }
  const readableCard = (arr) => !(arr || []).some((r) => r.status === 'unknown')
  switch (cardKey) {
    case 'membership-source': return readableRow(data.membershipSource)
    case 'payments': return readableRow(data.payments)
    case 'glofox': return readableRow(data.glofox)
    case 'whatsapp': return readableRow(data.whatsapp)
    case 'un1t-online': {
      const r = rowOf(data.un1t_online)
      return !!r && r.status !== 'unknown' && (r.status !== 'not_connected' || r.offerConnect === true)
    }
    case 'instagram': return readableCard(data.instagram)
    case 'xero': return readableCard(data.xero)
    case 'ads': return readableCard(data.ads)
    case 'unifi': return isMaster && readableRow(data.unifi)
    case 'climate': return isMaster && readableRow(data.climate)
    case 'bca': return isMaster && readableRow(data.bca)
    default: return false
  }
}

/**
 * INTEGONE.3 — the organisation `?manage=whatsapp-numbers[&org=<id>]` opens
 * the numbers drawer for: the named one when the viewer administers it, else
 * (no `org` given) their only managed organisation, or the first of several.
 * A named organisation they do not administer opens nothing. Pure.
 *
 * @param {Array<{id: string}>} managedOrgs
 * @param {string|null} orgId
 */
export function pickManagedOrg(managedOrgs, orgId) {
  const list = managedOrgs || []
  if (orgId) return list.find((o) => o.id === orgId) || null
  return list[0] || null
}
