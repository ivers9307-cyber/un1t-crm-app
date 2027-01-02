// MCPPHOTO.1 — a picture an AGENT puts in the studio's email image library
// while it builds an email. MCP carries text only, so the bytes never pass
// through a tool call:
//   1. start_email_image_upload   mints a slot in the PRIVATE photo bucket of
//                                 event-hero-upload.js (photos only, 10 MB)
//   2. the agent PUTs the file to that address itself
//   3. finish_email_image_upload  reads it back, draws it again and stores the
//                                 result in the library (branding bucket,
//                                 landing-page/<studio>/)
// Nothing is public until step 3 has proved it is a picture. Drawing it again
// also drops what a camera hides in a photo, such as where it was taken.
//
// A slot's folder names the studio AND the person, so a slot can be finished
// only by whoever started it, at that studio. The caller has already judged
// who may add a picture (canUploadEmailImagesAt).

import { HERO_UPLOAD_BUCKET, HERO_MAX_BYTES, HERO_TYPES, HERO_TYPE_ERROR, HERO_SIZE_ERROR, isHeroSlotPath } from '@/lib/event-hero-upload'
import { logWarn } from '@/lib/log'

export const EMAIL_PHOTO_MAX_WIDTH = 1600
/** Under this a full-width picture looks soft on a sharp screen. */
export const EMAIL_PHOTO_GOOD_WIDTH = 1200
const MAX_PIXELS = 50_000_000
/** Storage's own life for a signed upload address. */
const SLOT_LIFE_MS = 2 * 60 * 60 * 1000

const folderFor = (studioId, profileId) => `email-${studioId}-${profileId}`
const refuse = (message) => ({ ok: false, message })

/** Best effort: this person's uploads here that were never finished. */
async function sweepOldSlots(db, folder, nowMs) {
  try {
    const { data, error } = await db.storage.from(HERO_UPLOAD_BUCKET).list(folder)
    if (error) throw error
    const old = (data || []).filter((f) => Date.parse(f.created_at) < nowMs - SLOT_LIFE_MS).map((f) => `${folder}/${f.name}`)
    if (!old.length) return
    const { error: removeError } = await db.storage.from(HERO_UPLOAD_BUCKET).remove(old)
    if (removeError) throw removeError
  } catch (err) {
    logWarn('email-photo', 'old uploads were not swept', { err: err?.message })
  }
}

/** @returns {Promise<{ uploadId: string, url: string }>} */
export async function startEmailPhoto(db, { studioId, profileId, mime, nowMs = Date.now() }) {
  const folder = folderFor(studioId, profileId)
  await sweepOldSlots(db, folder, nowMs)
  const uploadId = `${crypto.randomUUID()}.${HERO_TYPES[mime]}`
  const { data, error } = await db.storage.from(HERO_UPLOAD_BUCKET).createSignedUploadUrl(`${folder}/${uploadId}`)
  if (error || !data?.signedUrl) throw new Error(`The upload could not be started: ${error?.message || 'no address came back'}`)
  return { uploadId, url: data.signedUrl }
}

/**
 * The picture as an email should carry it: upright, at most 1600px wide, no
 * hidden camera data. JPEG, or PNG when it has see-through parts; never WebP,
 * which Outlook on Windows does not show. Null when it is not a picture.
 */
export async function drawEmailPhoto(bytes) {
  try {
    const sharp = (await import('sharp')).default
    const { format } = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).metadata()
    if (!['jpeg', 'png', 'webp'].includes(format)) return null
    const { isOpaque } = await sharp(bytes, { limitInputPixels: MAX_PIXELS }).stats()
    const upright = sharp(bytes, { limitInputPixels: MAX_PIXELS }).rotate()
      .resize({ width: EMAIL_PHOTO_MAX_WIDTH, withoutEnlargement: true })
    const drawn = isOpaque ? upright.jpeg({ quality: 84, chromaSubsampling: '4:4:4' }) : upright.png({ compressionLevel: 9 })
    const { data, info } = await drawn.toBuffer({ resolveWithObject: true })
    return { bytes: data, width: info.width, height: info.height, type: isOpaque ? 'image/jpeg' : 'image/png', ext: isOpaque ? 'jpg' : 'png' }
  } catch {
    return null
  }
}

/**
 * @returns {Promise<{ ok: true, url: string, width: number, height: number, bytes: number } | { ok: false, message: string }>}
 * A failed store throws: the upload stays, so the same id can be finished again.
 */
export async function finishEmailPhoto(db, { studioId, profileId, uploadId }) {
  const folder = folderFor(studioId, profileId)
  const slot = `${folder}/${uploadId}`
  if (!isHeroSlotPath(slot, folder)) return refuse('That upload_id is not one start_email_image_upload gave.')

  const { data: blob, error } = await db.storage.from(HERO_UPLOAD_BUCKET).download(slot)
  if (error || !blob) {
    return refuse('No file has arrived for that upload_id at this studio. If it was finished already, the picture is in '
      + 'list_email_images. If not, send the file, or start again.')
  }
  const raw = Buffer.from(await blob.arrayBuffer())
  const tooBig = raw.length > HERO_MAX_BYTES
  const drawn = tooBig ? null : await drawEmailPhoto(raw)
  if (!drawn) {
    await dropSlot(db, slot)
    return refuse(tooBig ? HERO_SIZE_ERROR : HERO_TYPE_ERROR)
  }

  const path = `landing-page/${studioId}/${crypto.randomUUID()}.${drawn.ext}`
  const { error: storeError } = await db.storage.from('branding').upload(path, drawn.bytes, { contentType: drawn.type, upsert: false })
  if (storeError) throw new Error(`The picture could not be stored: ${storeError.message}`)
  await dropSlot(db, slot)
  const { data } = db.storage.from('branding').getPublicUrl(path)
  return { ok: true, url: data.publicUrl, width: drawn.width, height: drawn.height, bytes: drawn.bytes.length }
}

/** Best effort: a leftover is private, and the next start sweeps it. */
async function dropSlot(db, slot) {
  try {
    const { error } = await db.storage.from(HERO_UPLOAD_BUCKET).remove([slot])
    if (error) throw error
  } catch (err) {
    logWarn('email-photo', 'a finished upload was not removed', { err: err?.message })
  }
}
