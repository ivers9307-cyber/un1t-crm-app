// Right-sized pictures for the public landing pages.
//
// An operator's upload is stored once, up to 2560px on its long side
// (landing-media-upload.js), and a video's poster at the video's own size. A
// pillar photo drawn 72px wide on a phone was downloading a 1440x2560 file.
// These helpers point an <img> (or a CSS background) at the platform's image
// optimiser (`/_next/image`) instead, which resizes, re-encodes (WebP where
// the browser takes it) and caches each width.
//
// Only a raster file in this project's own `branding` bucket is rewritten:
// that is the one place next.config.js lets the optimiser fetch from
// (`images.remotePatterns`), and the optimiser refuses an SVG. Anything else
// (another host, a GIF, an SVG, a missing address) is returned as it is, so a
// picture never breaks because of this module.

import { ownStorageUrl } from './own-storage-url'

// Every width requested must be one the optimiser allows: Next's default
// `deviceSizes` and `imageSizes` (tests/landing-image-config.test.js holds
// this list and next.config.js to that).
export const LANDING_IMAGE_WIDTHS = [64, 96, 128, 256, 384, 640, 828, 1080, 1920]
export const LANDING_IMAGE_QUALITY = 75
export const BRANDING_PUBLIC_PREFIX = '/storage/v1/object/public/branding/'

const RASTER = /\.(jpe?g|png|webp)$/i

/** May the optimiser serve this address? */
export function optimisable(url) {
  if (!ownStorageUrl(url)) return false
  try {
    const { pathname } = new URL(url)
    return pathname.startsWith(BRANDING_PUBLIC_PREFIX) && RASTER.test(pathname)
  } catch {
    return false
  }
}

function optimised(url, width) {
  return `/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=${LANDING_IMAGE_QUALITY}`
}

/**
 * One address at one width: for a CSS background, or a picture that is always
 * the same small size. `width` must be in LANDING_IMAGE_WIDTHS.
 */
export function landingImageUrl(url, width) {
  if (!optimisable(url) || !LANDING_IMAGE_WIDTHS.includes(width)) return url
  return optimised(url, width)
}

/**
 * `src`, `srcSet` and `sizes` for an <img>: spread them onto the element.
 * `sizes` says how wide the picture is drawn (CSS px or vw), `maxWidth` is the
 * largest file worth offering. An address the optimiser may not serve comes
 * back as `{ src }` alone.
 *
 * @param {string} url
 * @param {{ sizes: string, maxWidth?: number, minWidth?: number }} opts
 */
export function landingImageProps(url, { sizes, maxWidth = 1920, minWidth = 64 } = {}) {
  if (!sizes || !optimisable(url)) return { src: url }
  const widths = LANDING_IMAGE_WIDTHS.filter((w) => w >= minWidth && w <= maxWidth)
  if (!widths.length) return { src: url }
  return {
    src: optimised(url, widths[widths.length - 1]),
    srcSet: widths.map((w) => `${optimised(url, w)} ${w}w`).join(', '),
    sizes,
  }
}
