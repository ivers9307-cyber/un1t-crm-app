// EVENTFORM.APP — the event form's calls. The website's own routes, plus the
// two photo steps the phone needs (a photo goes straight to storage: a
// multipart body does not leave the phone, see upload-slots.js).
import { api } from './api'
import { readPickedFiles, resolvePhotoMime, uploadToSlots } from './upload-slots'
import { eventSetup } from './event-form'

const url = (id, rest = '') => `/api/events/${encodeURIComponent(id)}${rest}`

/** One event, without its entries: `eventSetup` keeps only how many there are. */
export async function getEventSetup(id, { locationId } = {}) {
  const res = await api(url(id), { locationId })
  if (res.success !== true) return res
  const data = eventSetup(res.data)
  return data ? { success: true, data } : { success: false, error: 'The event could not be read.' }
}

export function createEvent(body, { locationId } = {}) {
  return api('/api/events', { method: 'POST', body, locationId })
}

export function updateEvent(id, body, { locationId } = {}) {
  return api(url(id), { method: 'PUT', body, locationId })
}

/** Never throws: every failure is an envelope (upload-slots.js says why). */
export async function uploadEventPhoto(id, picked, { locationId } = {}) {
  try {
    const read = await readPickedFiles([picked], { resolveMime: resolvePhotoMime, label: 'photo' })
    if (!read.ok) return { success: false, error: read.error }
    const sent = await uploadToSlots({ signUrl: url(id, '/hero/upload-sign'), bucket: 'event-photo-uploads', files: read.files, locationId })
    if (!sent.ok) return { success: false, error: sent.error }
    const stored = await api(url(id, '/hero'), { method: 'POST', body: { path: sent.uploaded[0].path }, locationId })
    if (stored?.success !== true) return stored
    return await updateEvent(id, { hero_image_url: stored.url }, { locationId })
  } catch (err) {
    return { success: false, error: String(err?.message || err) }
  }
}

/** The event stops pointing at the photo first, then the file goes. */
export async function removeEventPhoto(id, { locationId } = {}) {
  const res = await updateEvent(id, { hero_image_url: null }, { locationId })
  if (res.success !== true) return res
  await api(url(id, '/hero'), { method: 'DELETE', locationId })
  return { success: true }
}
