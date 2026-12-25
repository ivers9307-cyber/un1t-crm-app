// Shared by the host screens. Operators think in euros; the API and the
// database hold whole cents. Convert on the boundary in both directions.
export function centsToEuroInput(cents) {
  const n = Number(cents)
  if (!Number.isFinite(n) || n <= 0) return ''
  return (n / 100).toFixed(2)
}
export function euroInputToCents(euros) {
  const n = parseFloat(String(euros).replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.round(n * 100)
}

export function fmtEuro(cents, currency = 'EUR') {
  const n = Number(cents)
  const safe = Number.isFinite(n) ? n : 0
  try {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency: currency || 'EUR' }).format(safe / 100)
  } catch {
    return `€${(safe / 100).toFixed(2)}`
  }
}
