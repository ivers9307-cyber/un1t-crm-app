// EVENTFORM.APP — the event form's calls. The website's own routes, plus the
// two photo steps the phone needs (a photo goes straight to storage: a
// multipart body does not leave the phone, see upload-slots.js).
//
// HOSTAPP.1 — `mine` is an event of the host this person is linked to: the host
// portal's routes, which take only that host's own events. An edit is a PATCH
// there: the server keeps whatever the phone did not send.
import { api } from './api'
import { readPickedFiles, resolvePhotoMime, uploadToSlots } from './upload-slots'
import { eventSetup, hostEventSetup } from './event-form'

const base = (mine) => (mine ? '/api/host/events' : '/api/events')
const url = (id, rest = '', mine = false) => `${base(mine)}/${encodeURIComponent(id)}${rest}`

/** "My events": { data: events[], studios: [{ id, name, address }] }. */
export function listMyEvents() {
  return api('/api/mobile/host-events')
}

/** One event, without its entries: `eventSetup` keeps only how many there are. */
export async function getEventSetup(id, { locationId, mine = false } = {}) {
  const res = await api(mine ? `/api/mobile/host-events/${encodeURIComponent(id)}` : url(id), { locationId })
  if (res.success !== true) return res
  const data = mine ? hostEventSetup(res.data) : eventSetup(res.data)
  return data ? { success: true, data } : { success: false, error: 'The event could not be read.' }
}

export function createEvent(body, { locationId, mine = false } = {}) {
  return api(base(mine), { method: 'POST', body, locationId })
}

export function updateEvent(id, body, { locationId, mine = false } = {}) {
  return api(url(id, '', mine), { method: mine ? 'PATCH' : 'PUT', body, locationId })
}

/** The host's own Publish, with its own checks. */
export function publishMyEvent(id) {
  return api(url(id, '/submit', true), { method: 'POST' })
}

/** Never throws: every failure is an envelope (upload-slots.js says why). */
export async function uploadEventPhoto(id, picked, { locationId, mine = false } = {}) {
  try {
    const read = await readPickedFiles([picked], { resolveMime: resolvePhotoMime, label: 'photo' })
    if (!read.ok) return { success: false, error: read.error }
    const sent = await uploadToSlots({ signUrl: url(id, '/hero/upload-sign', mine), bucket: 'event-photo-uploads', files: read.files, locationId })
    if (!sent.ok) return { success: false, error: sent.error }
    const stored = await api(url(id, '/hero', mine), { method: 'POST', body: { path: sent.uploaded[0].path }, locationId })
    if (stored?.success !== true) return stored
    return await updateEvent(id, { hero_image_url: stored.url }, { locationId, mine })
  } catch (err) {
    return { success: false, error: String(err?.message || err) }
  }
}

/** The event stops pointing at the photo first, then the file goes. */
export async function removeEventPhoto(id, { locationId, mine = false } = {}) {
  const res = await updateEvent(id, { hero_image_url: null }, { locationId, mine })
  if (res.success !== true) return res
  await api(url(id, '/hero', mine), { method: 'DELETE', locationId })
  return { success: true }
}
