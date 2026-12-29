// EVENTFORM.APP — an event's photo, sent from the staff app.
//
// The phone cannot post a file to POST /api/events/[id]/hero (a multipart body
// does not leave the device, and Vercel stops one near 4.5 MB), so its bytes go
// straight to Storage against a slot made here:
//   1. hero/upload-sign  mints race-hero/<event>/upload-<uuid>.<ext>
//   2. the phone uploads to it
//   3. hero/finish       reads the stored bytes, checks they ARE an image, puts
//                        them at race-hero/<event>/hero.<ext> (where the web's
//                        own upload and the duplicate tool look) and points the
//                        event at it.
// A slot is only ever a new name in the event's own folder, so an upload that
// is never finished changes nothing anyone sees; the next finish sweeps it.
import { logWarn } from '@/lib/log'

export const HERO_BUCKET = 'branding'
export const HERO_MAX_BYTES = 10 * 1024 * 1024
export const HERO_TYPES = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' })
export const HERO_TYPE_ERROR = 'Use a JPEG, PNG or WebP photo.'
export const HERO_SIZE_ERROR = 'That photo is too large. The limit is 10 MB.'

const folder = (eventId) => `race-hero/${eventId}`

export function heroSlotPath(eventId, mime) {
  return `${folder(eventId)}/upload-${crypto.randomUUID()}.${HERO_TYPES[mime]}`
}

/** Is this a slot minted for THIS event? */
export function isHeroSlotPath(path, eventId) {
  const lead = `${folder(eventId)}/upload-`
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

const refuse = (status, error) => ({ ok: false, status, error })

/**
 * Step 3. `path` has passed isHeroSlotPath.
 * @returns {Promise<{ ok: true, url: string } | { ok: false, status: number, error: string }>}
 */
export async function finishHeroUpload(db, { eventId, path, now = Date.now() }) {
  const store = db.storage.from(HERO_BUCKET)
  const drop = (paths) => store.remove(paths).then(() => {}, () => {})

  const { data: blob, error: readErr } = await store.download(path)
  if (readErr || !blob) return refuse(400, 'The photo did not finish uploading. Add it again.')
  const bytes = Buffer.from(await blob.arrayBuffer())
  const type = sniffHeroType(bytes)
  if (!type || bytes.length > HERO_MAX_BYTES) {
    await drop([path])
    return refuse(400, type ? HERO_SIZE_ERROR : HERO_TYPE_ERROR)
  }

  const name = `hero.${HERO_TYPES[type]}`
  const target = `${folder(eventId)}/${name}`
  const { error: upErr } = await store.upload(target, bytes, { contentType: type, upsert: true })
  if (upErr) {
    logWarn('event-hero', 'photo store failed', { err: upErr, eventId })
    return refuse(502, 'The photo could not be stored. Try again.')
  }
  // The query string makes a replaced photo show at once, past the CDN's copy.
  const url = `${store.getPublicUrl(target).data.publicUrl}?t=${now}`
  const { error: rowErr } = await db.from('race_events').update({ hero_image_url: url }).eq('id', eventId)
  if (rowErr) {
    logWarn('event-hero', 'photo url write failed', { err: rowErr, eventId })
    return refuse(500, 'The photo could not be added to the event. Try again.')
  }

  // Sweep: this slot, unfinished slots, and a hero of another type.
  const { data: files } = await store.list(folder(eventId))
  const stale = (files || []).map((f) => f.name).filter((n) => n !== name && /^(hero\.|upload-)/.test(n))
  if (stale.length) await drop(stale.map((n) => `${folder(eventId)}/${n}`))
  return { ok: true, url }
}
