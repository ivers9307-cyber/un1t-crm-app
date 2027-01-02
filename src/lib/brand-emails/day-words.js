// A calendar day as words. The day is already the studio's own, so it is read
// in UTC and never moved.
const part = (options) => (day) => new Intl.DateTimeFormat('en-IE', { timeZone: 'UTC', ...options }).format(new Date(`${day}T00:00:00Z`))
export const weekdayShort = part({ weekday: 'short' })
export const weekdayLong = part({ weekday: 'long' })
export const monthShort = part({ month: 'short' })
export const dayNumber = (day) => String(Number(day.slice(8, 10)))
