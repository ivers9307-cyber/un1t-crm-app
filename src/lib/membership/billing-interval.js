// Parse a Glofox billing interval ("6 months", "1 month", "1 year")
// into a month count, for normalising price to a monthly figure.
export function intervalMonths(interval) {
  if (typeof interval !== 'string') return null
  const m = /(\d+)\s*(day|week|month|year)/i.exec(interval)
  if (!m) return null
  const n = Number(m[1])
  if (!Number.isFinite(n) || n <= 0) return null
  const unit = m[2].toLowerCase()
  const factor = unit === 'year' ? 12 : unit === 'week' ? 12 / 52 : unit === 'day' ? 1 / 30 : 1
  return n * factor
}
