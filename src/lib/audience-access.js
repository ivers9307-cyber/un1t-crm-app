// Who may ask a studio's audience routes (POST /api/communications/
// audience-preview and /audience-count).
//
// Both list or count a studio's contacts on the service role, and their filter
// can test contact fields, so membership of the studio is not the gate. The
// gate is the permission of the screen that owns the audience, judged at the
// studio in the request (never the active one):
//
//   channel 'whatsapp'  the WhatsApp broadcast editor and the send composer
//                       (`whatsapp`)
//   channel 'email'     an email audience (`email`)
//   no channel          the sequence builder's continuing match, which opens
//                       on Email or WhatsApp (canBuildSequencesAt)
//
// The MCP audience tools do not come through here: they carry their own gates.

import { hasPermissionForLocation } from '@/lib/permissions'
import { canBuildSequencesAt } from '@/lib/sequence-access'

/**
 * @param {object|null} user  a getCurrentUser() result
 * @param {string|null} locationId  the studio in the request
 * @param {'whatsapp'|'email'|null} [channel]
 * @returns {boolean}
 */
export function canReadAudienceAt(user, locationId, channel = null) {
  if (!user || !locationId) return false
  if (channel === 'whatsapp' || channel === 'email') return hasPermissionForLocation(user, locationId, channel)
  return canBuildSequencesAt(user, locationId)
}
