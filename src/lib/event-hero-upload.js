// EVENTFORM.APP — an event's photo, sent from the staff app.
//
// The phone cannot post a file to POST /api/events/[id]/hero (a multipart body
// does not leave the device, and Vercel stops one near 4.5 MB), so its bytes go
// straight to Storage against a slot made here:
//   1. hero/upload-sign  mints <event>/<uuid>.<ext> in a PRIVATE bucket that
//                        itself takes only these types, 10 MB at most (mig 933)
//   2. the phone uploads to it
//   3. POST …/hero       with { path } reads the stored bytes back, checks they
//                        ARE an image, and stores them as it stores the web's
//                        own upload
// So nothing a phone sent is public before it is checked. An upload that is
// never used changes nothing; the next one for the event sweeps it.
//
// A staff member's own photo waits here too (ONBOARD.6): the same three steps,
// with `staff-<profile id>` in place of the event id (staff-photo.js).

import { z } from 'zod'
import { logError, logWarn } from '@/lib/log'

export const HERO_UPLOAD_BUCKET = 'event-photo-uploads'
export const HERO_MAX_BYTES = 10 * 1024 * 1024
export const HERO_TYPES = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' })
export const HERO_TYPE_ERROR = 'Use a JPEG, PNG or WebP photo.'
export const HERO_SIZE_ERROR = 'That photo is too large. The limit is 10 MB.'

export function heroSlotPath(eventId, mime) {
  return `${eventId}/${crypto.randomUUID()}.${HERO_TYPES[mime]}`
}

/** What upload-sign is sent: the shared phone client's shape, one file. */
export const HeroSlotSchema = z.object({
  files: z.array(z.object({ size: z.number().int().positive(), mime: z.string().max(100) })).length(1),
})

/**
 * One upload slot in the event's own folder. The caller has already judged who
 * may change this event.
 * @returns {Promise<{ ok: true, slot: { path: string, token: string } } | { ok: false, error: string, status: number }>}
 */
export async function mintHeroSlot(db, eventId, { size, mime }) {
  if (!Object.hasOwn(HERO_TYPES, mime)) return { ok: false, error: HERO_TYPE_ERROR, status: 400 }
  if (size > HERO_MAX_BYTES) return { ok: false, error: HERO_SIZE_ERROR, status: 400 }
  const path = heroSlotPath(eventId, mime)
  const { data, error } = await db.storage.from(HERO_UPLOAD_BUCKET).createSignedUploadUrl(path)
  if (error || !data?.token) {
    logError('event-hero', 'upload slot failed', { err: error, eventId })
    return { ok: false, error: 'The upload could not be started. Try again.', status: 502 }
  }
  return { ok: true, slot: { path, token: data.token } }
}

/** Is this a slot minted for THIS event? */
export function isHeroSlotPath(path, eventId) {
  const lead = `${eventId}/`
  return typeof path === 'string' && path.startsWith(lead)
    && /^[0-9a-f-]{36}\.(png|jpg|webp)$/.test(path.slice(lead.length))
}

/** The image type the bytes themselves say, or null. */
export function sniffHeroType(bytes) {
  const b = Buffer.from(bytes)
  if (b.length < 12) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

const refuse = (error) => ({ ok: false, error })

/**
 * The checked bytes of an uploaded photo. The bucket's own 10 MB limit is what
 * bounds the read.
 * @returns {Promise<{ ok: true, bytes: Buffer, type: string } | { ok: false, error: string }>}
 */
export async function readUploadedHero(db, eventId, path) {
  if (!isHeroSlotPath(path, eventId)) return refuse('That photo was not uploaded here. Add it again.')
  const { data: blob, error } = await db.storage.from(HERO_UPLOAD_BUCKET).download(path)
  if (error || !blob) return refuse('The photo did not finish uploading. Add it again.')
  const bytes = Buffer.from(await blob.arrayBuffer())
  const type = sniffHeroType(bytes)
  if (type && bytes.length <= HERO_MAX_BYTES) return { ok: true, bytes, type }
  await clearUploadedHeroes(db, eventId)
  return refuse(type ? HERO_SIZE_ERROR : HERO_TYPE_ERROR)
}

/** Best effort: a leftover upload is private and is swept by the next one. */
export async function clearUploadedHeroes(db, eventId) {
  try {
    const { data, error } = await db.storage.from(HERO_UPLOAD_BUCKET).list(eventId)
    if (error) throw error
    if (!data?.length) return
    const { error: removeErr } = await db.storage.from(HERO_UPLOAD_BUCKET).remove(data.map((f) => `${eventId}/${f.name}`))
    if (removeErr) throw removeErr
  } catch (err) {
    logWarn('event-hero', 'upload sweep failed', { err, eventId })
  }
}
