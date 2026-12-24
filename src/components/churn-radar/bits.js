// Small words and sums shared by the churn page's parts.

export function formatMoney(cents) {
  const n = Math.round((Number(cents) || 0) / 100)
  return `€${n.toLocaleString('en-IE')}`
}

export const days = (n) => `${n} day${n === 1 ? '' : 's'}`

export function timeAgo(iso) {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 86_400_000) return 'today'
  return `${days(Math.floor(ms / 86_400_000))} ago`
}
