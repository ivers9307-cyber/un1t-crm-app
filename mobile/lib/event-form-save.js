// EVENTFORM.APP — saving the event form, in order: the event first (a photo
// needs a saved event to belong to), then its photo. A photo that fails never
// undoes the event: the answer says the event is saved and the photo is not.
// The calls are passed in, so the order is tested without a phone.
import { createBody, eventPatch, photoChange, saveErrorText } from './event-form'

export const PHOTO_FAILED = 'The event is saved, but the photo did not upload.'

/**
 * @param {object} args
 * @param {object} args.form
 * @param {object|null} args.original  the form as opened, or null for a new event
 * @param {string|null} args.id
 * @param {string} args.locationId
 * @param {{ create: Function, update: Function, uploadPhoto: Function, removePhoto: Function }} args.calls
 * @returns {Promise<{ ok: boolean, id: string|null, error?: string, photoError?: string }>}
 */
export async function saveEventForm({ form, original, id, locationId, calls }) {
  const creating = !id
  let eventId = id
  if (creating) {
    const res = await calls.create(createBody(form, locationId))
    if (res?.success !== true) return { ok: false, id: null, error: saveErrorText(res, { creating }) }
    eventId = res.data?.id || null
    if (!eventId) return { ok: false, id: null, error: saveErrorText({ transport: true }, { creating }) }
  } else {
    const patch = eventPatch(form, original)
    if (Object.keys(patch).length > 0) {
      const res = await calls.update(eventId, patch)
      if (res?.success !== true) return { ok: false, id: eventId, error: saveErrorText(res) }
    }
  }

  const change = photoChange(form, original)
  if (!change) return { ok: true, id: eventId }
  let photo
  try {
    photo = change === 'upload' ? await calls.uploadPhoto(eventId, form.photo.picked) : await calls.removePhoto(eventId)
  } catch {
    photo = null
  }
  if (photo?.success === true) return { ok: true, id: eventId }
  const lead = change === 'upload' ? PHOTO_FAILED : 'The event is saved, but the photo could not be removed.'
  return { ok: true, id: eventId, photoError: [lead, photo?.error].filter(Boolean).join(' ') }
}
