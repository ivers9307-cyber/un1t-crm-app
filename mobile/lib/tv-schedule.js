// TVDATE.1 — the phone TV screen's pure rules for dated images, kept out of
// the components so they can be tested. Dates are 'YYYY-MM-DD' strings and
// are built and read in UTC from their own numbers, so the phone's zone can
// never move a day. (Kept local to mobile rather than in shared/: a shared/
// file carries champ-app mirroring obligations, docs/rules/champ-app-sync.md.)

/** 'YYYY-MM-DD' -> "Tue 1 Dec". Mirrors the web's formatScheduleDate. */
export function formatScheduleDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number)
  const parts = new Intl.DateTimeFormat('en-IE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .formatToParts(new Date(Date.UTC(y, m - 1, d)))
  const get = (t) => parts.find((p) => p.type === t)?.value
  return `${get('weekday')} ${get('day')} ${get('month')}`
}

/** ymd plus n whole days. */
export function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** The days a person may pick: the studio's today up to 366 days later. */
export function scheduleDateRange(today) {
  if (!today) return null
  return { min: today, max: addDays(today, 366) }
}

/**
 * What a TV card's "On now" line says. A dated image for today (not replaced:
 * the server nulls scheduled_today once a push or clear takes over) wins over
 * the pushed content; otherwise the pushed content; otherwise idle.
 */
export function onNowState(tv) {
  const scheduled = tv?.scheduled_today
  if (scheduled) {
    return { kind: 'scheduled', text: scheduled.label ? `Scheduled for today · ${scheduled.label}` : 'Scheduled for today', live: true }
  }
  const content = tv?.content
  if (content) return { kind: 'pushed', text: content.label || `Showing ${content.source_type}`, live: true }
  return { kind: 'idle', text: 'Idle screen', live: false }
}

/** Which "when" choices a push tab offers: a photo can be dated, a link is Now only. */
export function whenChoicesFor(mode) {
  return mode === 'photo' ? ['now', 'date'] : ['now']
}

/** One Coming up row's words; `replaced` only ever marks today's row. */
export function comingUpRow(entry, today) {
  const isToday = entry.show_on === today
  return {
    dayLabel: isToday ? 'Today' : formatScheduleDate(entry.show_on),
    replaced: isToday && !!entry.overridden_at,
  }
}

/**
 * What the modal's "On a date" area shows: the spinner while the schedule read
 * is in flight (or has not started), a message with a retry when it failed, the
 * calendar once the studio's today is known.
 */
export function datePickerState({ loading, error, today }) {
  if (loading) return 'loading'
  if (today) return 'ready'
  return error ? 'error' : 'loading'
}
