// The weekly hours of a booking type, as EventForm edits them.

export const DAYS = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
]

export const defaultAvailability = {
  mon: [{ start: '09:00', end: '18:00' }],
  tue: [{ start: '09:00', end: '18:00' }],
  wed: [{ start: '09:00', end: '18:00' }],
  thu: [{ start: '09:00', end: '18:00' }],
  fri: [{ start: '09:00', end: '18:00' }],
  sat: null,
  sun: null,
}

// BOOKINGWINDOWS.1 — the editor holds every open day as a list of windows.
// A row saved before then has one { start, end } per day; it is read as a
// one-window list here and saved back as a list.
export function editableAvailability(availability) {
  const src = availability && typeof availability === 'object' ? availability : {}
  const hhmm = (t) => (typeof t === 'string' ? t.slice(0, 5) : '')
  return Object.fromEntries(DAYS.map(({ key }) => {
    const day = src[key]
    const list = Array.isArray(day) ? day : day && typeof day === 'object' ? [day] : []
    const windows = list
      .filter((w) => w && (w.start || w.end))
      .map((w) => ({ start: hhmm(w.start), end: hhmm(w.end) }))
    return [key, windows.length ? windows : null]
  }))
}

// A new window starts an hour after the day's last one ends.
export function nextWindow(windows) {
  const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const lastEnd = windows[windows.length - 1]?.end
  const from = /^\d{2}:\d{2}$/.test(lastEnd || '') ? Math.min(toMin(lastEnd) + 60, 22 * 60) : 17 * 60
  return { start: fmt(from), end: fmt(Math.min(from + 60, 23 * 60 + 59)) }
}
