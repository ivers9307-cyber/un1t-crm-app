// TPLLOCK.1 — a library photo cut to the shape its template needs. Email apps
// cannot crop, so the picture that is sent is already the right shape. The
// copy is kept beside the library, not in it, so the library still lists only
// what people uploaded.

import { createHash } from 'node:crypto'

export const PHOTO_SHAPES = Object.freeze({ '16:9': [1200, 675], '4:3': [1200, 900] })

const PUBLIC = '/storage/v1/object/public/branding/'
const MAX_PIXELS = 50_000_000
const refuse = (message) => ({ ok: false, message })

/** The picture at exactly width x height: null when it is not one, 'small' when it would look soft. */
async function draw(raw, [width, height], focus) {
  try {
    const sharp = (await import('sharp')).default
    const options = { limitInputPixels: MAX_PIXELS }
    const meta = await sharp(raw, options).metadata()
    if (!['jpeg', 'png', 'webp'].includes(meta.format)) return null
    const [w, h] = meta.orientation >= 5 ? [meta.height, meta.width] : [meta.width, meta.height]
    if (w < width || h < height) return 'small'
    const bytes = await sharp(raw, options).rotate()
      .resize({ width, height, fit: 'cover', position: focus })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 84, chromaSubsampling: '4:4:4' })
      .toBuffer()
    return { bytes }
  } catch {
    return null
  }
}

/**
 * @param {{ studioId: string, url: string, allowed: Set<string>, shape: '16:9' | '4:3', focus: 'top' | 'centre' | 'bottom' }} input
 *   allowed: the pictures this studio may use (allowedImageUrls). Nothing else is read.
 * @returns {Promise<{ ok: true, url: string } | { ok: false, message: string }>} a failed store throws.
 */
export async function cropEmailPhoto(db, { studioId, url, allowed, shape, focus }) {
  const at = url.indexOf(PUBLIC)
  if (!allowed.has(url) || at < 0) {
    return refuse('That photo is not in this studio’s library. Choose one from list_email_images, or add it with start_email_image_upload.')
  }
  const size = PHOTO_SHAPES[shape]
  const source = decodeURIComponent(url.slice(at + PUBLIC.length).split('?')[0])
  const { data: blob, error } = await db.storage.from('branding').download(source)
  if (error || !blob) return refuse('That photo could not be opened. Choose another from list_email_images.')
  const drawn = await draw(Buffer.from(await blob.arrayBuffer()), size, focus)
  if (drawn === 'small') return refuse(`That photo is too small and would look blurred. It needs to be at least ${size.join(' x ')} pixels.`)
  if (!drawn) return refuse('That file is not a photo this email can use. It needs to be a JPEG, PNG or WebP picture.')

  // One address for one photo, shape and focus: filling the template again reuses it.
  const name = createHash('sha256').update([url, shape, focus].join('|')).digest('hex')
  const path = `email-photos/${studioId}/${name}.jpg`
  const { error: storeError } = await db.storage.from('branding').upload(path, drawn.bytes, { contentType: 'image/jpeg', upsert: false })
  const there = storeError && (String(storeError.statusCode) === '409' || /already exists/i.test(storeError.message || ''))
  if (storeError && !there) throw new Error(`The cropped photo could not be stored: ${storeError.message}`)
  const { data } = db.storage.from('branding').getPublicUrl(path)
  return { ok: true, url: data.publicUrl }
}
