// MCPWRITES.2 — who may add a picture to a studio's email image library from
// the upload page an agent links to (request_email_image_upload), and where
// that page lives. One rule for the tool, the page and nothing else: the
// upload itself goes through the CRM's existing landing-media route, which
// applies its own gate, type list and size cap.
//
// The library an email may use IS the studio's landing-page media folder
// (listLandingMediaForUser), which only someone with the Landing Page
// permission can read. So adding to it from here needs Email AND Landing Page
// at the studio: never wider than today's library.

import { hasPermissionForLocation } from '@/lib/permissions'

export const EMAIL_IMAGE_UPLOAD_PATH = '/communications/email-images/upload'
export const EMAIL_IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp'])

export function canUploadEmailImagesAt(user, locationId) {
  return hasPermissionForLocation(user, locationId, 'email') && hasPermissionForLocation(user, locationId, 'landing_page')
}

/** The page's address for one studio, relative to the app's origin. */
export function emailImageUploadHref(locationId) {
  return `${EMAIL_IMAGE_UPLOAD_PATH}?studio=${encodeURIComponent(locationId)}`
}
