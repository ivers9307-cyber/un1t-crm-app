// ONBOARD.5 — a staff member's photo (profiles.avatar_url, the 'staff-photos'
// bucket, mig 939). The bytes are drawn again here, never stored as sent: that
// proves they are a picture and drops what a phone hides in one, such as where
// it was taken. The address is public but cannot be guessed.
//
// Somebody being set up needs a clear headshot before their doors can be turned
// on (staff_setups.photo_state). A person looks at it and says so; nothing here
// recognises a face.
import { checkedWrite } from '@/lib/checked-write'
import { logError, logWarn } from '@/lib/log'

export const STAFF_PHOTO_BUCKET = 'staff-photos'
/** What the browser may send. It shrinks the picture first (photo-shrink.js), so this is generous. */
export const PHOTO_MAX_BYTES = 4 * 1024 * 1024
/** The app's own uploads wait in the private bucket of event-hero-upload.js, in a folder no event id can name. */
export const phoneFolder = (profileId) => `staff-${profileId}`
const SIDE = 512
const MAX_PIXELS = 50_000_000

/** A square JPEG, or null when the bytes are not a picture we can read. */
export async function squarePhoto(bytes) {
  try {
    const sharp = (await import('sharp')).default
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS })
    const { format } = await image.metadata()
    if (!['jpeg', 'png', 'webp'].includes(format)) return null
    return await image.rotate().resize(SIDE, SIDE, { fit: 'cover' }).flatten({ background: '#ffffff' }).jpeg({ quality: 84 }).toBuffer()
  } catch {
    return null
  }
}

/** Remove their stored photos, except `keep`. Best effort: { ok }. */
export async function clearStaffPhotos(db, profileId, keep = null) {
  try {
    const bucket = db.storage.from(STAFF_PHOTO_BUCKET)
    const { data, error } = await bucket.list(profileId)
    if (error) throw error
    const old = (data || []).map((f) => `${profileId}/${f.name}`).filter((path) => path !== keep)
    if (old.length) {
      const { error: removeError } = await bucket.remove(old)
      if (removeError) throw removeError
    }
    return { ok: true }
  } catch (err) {
    logWarn('staff-photo', 'old photos were not removed', { profileId, err: err?.message })
    return { ok: false }
  }
}

const setUrl = (db, profileId, url) => checkedWrite('staff-photo', () => db.from('profiles')
  .update({ avatar_url: url }).eq('id', profileId).select('id'), { message: 'photo not saved on the profile', expectRows: 1, meta: { profileId } })

/**
 * Where the photo of somebody with a setup row stands, for the doors. Undefined:
 * none is asked for. Somebody who already works here owes one only once an
 * owner has asked them for it (ONEASK.1).
 */
export const photoStateOf = (setup) => (setup.here_before && !setup.photo_state && setup.asked_step !== 'photo' ? undefined : setup.photo_state ?? null)

/** Why their doors must wait for a photo, or null. `state` undefined: not being set up, so none is asked for. */
export function photoReason(state) {
  if (state === undefined || state === 'ok') return null
  if (state === 'waiting') return 'Their photo has not been checked yet.'
  return state === 'again' ? 'They have been asked for a clearer photo.' : 'They have not added a photo.'
}

/** Read it for the door switch. A read that fails is a reason to wait. */
export async function loadPhotoReason(db, profileId) {
  const { data, error } = await db.from('staff_setups').select('photo_state, here_before, asked_step').eq('profile_id', profileId).maybeSingle()
  if (error) {
    logError('staff-photo', 'could not check the photo before doors', { profileId, err: error.message })
    return 'We could not check their photo. Try again.'
  }
  return data ? photoReason(photoStateOf(data)) : null
}

/** Store a new photo, point the profile at it, and ask for it to be checked. */
export async function saveStaffPhoto(db, profileId, bytes, nowMs = Date.now()) {
  const jpeg = await squarePhoto(bytes)
  if (!jpeg) return { ok: false, status: 400, error: 'We could not read that picture. Use a JPEG or PNG photo.' }
  const path = `${profileId}/${crypto.randomUUID()}.jpg`
  const bucket = db.storage.from(STAFF_PHOTO_BUCKET)
  const { error } = await bucket.upload(path, jpeg, { contentType: 'image/jpeg', cacheControl: '31536000' })
  if (error) {
    logError('staff-photo', 'upload failed', { profileId, err: error.message })
    return { ok: false, status: 502, error: 'The photo was not saved. Try again.' }
  }
  const url = bucket.getPublicUrl(path).data.publicUrl
  // "Waiting" is written first: a new photo must never stand under an old yes.
  // Nobody here before setup has a row, and no check is asked of them.
  const { error: stateError } = await db.from('staff_setups')
    .update({ photo_state: 'waiting', photo_at: new Date(nowMs).toISOString(), photo_checked_by: null }).eq('profile_id', profileId)
  if (stateError) logError('staff-photo', 'photo not marked for checking', { profileId, err: stateError.message })
  if (stateError || !(await setUrl(db, profileId, url)).ok) {
    await bucket.remove([path]).catch(() => {})
    return { ok: false, status: 500, error: 'The photo was not saved. Try again.' }
  }
  await clearStaffPhotos(db, profileId, path)
  return { ok: true, url }
}
