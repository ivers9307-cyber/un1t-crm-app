// INTEG-D2 — tiny display formatters shared by the /admin/tenants
// console components (TenantsConsole + TenantDetailView). Pure,
// presentation-only; money maths stays in cents everywhere else.

/** EUR cents → "€1,234.56"; null/undefined → "—". Sign preserved. */
export function euro(cents) {
  if (cents == null || Number.isNaN(Number(cents))) return '—'
  const n = Number(cents) / 100
  const abs = Math.abs(n).toLocaleString('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${n < 0 ? '-' : ''}€${abs}`
}

/** Signed EUR cents for ledger rows: "+€10.00" / "-€2.50". */
export function euroSigned(cents) {
  if (cents == null || Number.isNaN(Number(cents))) return '—'
  return `${Number(cents) > 0 ? '+' : ''}${euro(cents)}`
}

/** Compact integer: 12841 → "12,841"; null → "0". */
export function num(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n.toLocaleString('en-IE') : '0'
}

/** ISO timestamp/date → "12 Jul 2026"; falsy → "—". */
export function shortDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** ISO timestamp → "12 Jul, 14:03"; falsy → "—". */
export function shortDateTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

// Ledger kind → label + tag tone.
export const LEDGER_KINDS = {
  topup: { label: 'Top-up', tone: 'mint' },
  draw: { label: 'Draw', tone: 'neutral' },
  adjustment: { label: 'Adjustment', tone: 'plum' },
  expiry_reset: { label: 'Expiry reset', tone: 'neutral' },
}

// Integrations hub status → tag tone (mirrors the hub's status
// model: connected | action_needed | error | not_connected, + unknown
// for a row whose read failed, HUBREAD.1).
export const STATUS_TONES = {
  connected: 'mint',
  action_needed: 'apricot',
  error: 'rose',
  not_connected: 'neutral',
  unknown: 'apricot',
}

/**
 * HUBREAD.1 — the roster's health cell. A null (or missing) count means the
 * read behind it FAILED: it is "unknown", never folded into OK. Pure.
 */
export function healthCellState(health) {
  const attentionCount = health?.attentionCount ?? null
  const staleHeartbeatCount = health?.staleHeartbeatCount ?? null
  const unknown = []
  if (attentionCount == null) unknown.push('integrations')
  if (staleHeartbeatCount == null) unknown.push('heartbeats')
  const ok = unknown.length === 0 && !attentionCount && !staleHeartbeatCount
  return { ok, unknown, attentionCount, staleHeartbeatCount }
}
