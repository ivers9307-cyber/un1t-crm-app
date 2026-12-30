// ONBOARD.6 — the calls behind a new person's setup. All theirs alone; the
// server refuses anybody viewing as them.
import { api } from './api'
import { readPickedFiles, resolvePhotoMime, uploadToSlots } from './upload-slots'

export const getMySetup = () => api('/api/me/setup')
export const saveMyDetails = (full_name) => api('/api/me/setup', { method: 'POST', body: { full_name } })
export const agreeToPolicy = (slug, version_id) => api(`/api/policies/${encodeURIComponent(slug)}/agree`, { method: 'POST', body: { version_id } })

/**
 * Their photo: to the private bucket first, then the server checks it, draws
 * it again and stores it. A file cannot be posted to a route from the phone
 * (upload-slots.js). Never throws.
 * @param {{ uri: string, name?: string, mimeType?: string }} picked
 */
export async function sendMyPhoto(picked) {
  try {
    const read = await readPickedFiles([picked], { resolveMime: resolvePhotoMime, label: 'photo' })
    if (!read.ok) return { success: false, error: read.error }
    const sent = await uploadToSlots({ signUrl: '/api/me/photo/upload-sign', bucket: 'event-photo-uploads', files: read.files })
    if (!sent.ok) return { success: false, error: sent.error }
    return await api('/api/me/photo', { method: 'POST', body: { path: sent.uploaded[0].path } })
  } catch {
    return { success: false, error: 'The photo did not upload. Check your connection and try again.' }
  }
}
