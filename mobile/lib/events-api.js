// Mobile events browse client (EVENT-CHECKIN.E). The list goes through
// api() so Bearer + x-active-location + x-impersonate-target are built
// once and can't drift (see the impersonation-header lesson). The event
// DETAIL + roster reuse getCheckinRoster from event-checkin-api.js — the
// check-in GET already returns the event metadata + live counts.

import { api } from './api'
import { eventKindTone } from 'shared/events'

/** GET /api/events?location_id= → { success, data: events[] } */
export function listEvents({ locationId } = {}) {
  const qs = locationId ? `?location_id=${encodeURIComponent(locationId)}` : ''
  return api(`/api/events${qs}`, { locationId })
}

// NativeWind bg + text classes for an event-kind badge pill, keyed off the
// shared semantic tone. Mirrors the web TONE_CLS map in src/app/events/page.js.
// Returned as separate bg/text so a <View> gets the bg and its <Text> the text
// class (RN <View> can't render a text colour) — no fragile string-splitting.
const KIND_BADGE_CLS = {
  emerald: { bg: 'bg-tone-mint', text: 'text-tone-mint-ink' },
  sky:     { bg: 'bg-un1t-selected',     text: 'text-un1t-accent-hover' },
  indigo:  { bg: 'bg-tone-plum',  text: 'text-tone-plum-ink' },
  amber:   { bg: 'bg-tone-apricot',   text: 'text-tone-apricot-ink' },
  pink:    { bg: 'bg-tone-plum',    text: 'text-tone-plum-ink' },
  teal:    { bg: 'bg-tone-mint',    text: 'text-tone-mint-ink' },
}

/** { bg, text } NativeWind classes for an event kind's badge pill. */
export function eventKindBadgeClasses(kind) {
  return KIND_BADGE_CLS[eventKindTone(kind)] || KIND_BADGE_CLS.emerald
}

/** Short date label for a YYYY-MM-DD event date, e.g. "Tue, 16 Jun 2026". */
export function eventDateLabel(iso) {
  if (!iso) return ''
  try {
    return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    })
  } catch {
    return iso
  }
}
