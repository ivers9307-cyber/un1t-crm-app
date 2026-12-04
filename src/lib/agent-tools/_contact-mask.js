// MCPPHONEMASK.1 — what an agent may see of a contact's phone number.
//
// No tool returns a whole phone number: a phone becomes `•••• 4567`, the same
// mask the inbox tools and the email audience sample use (maskPhone). A
// contact made from a WhatsApp message with no profile name is NAMED by its
// number, so a name that is mostly digits is masked the same way, wherever a
// tool returns a contact's name.
//
// The mask is in the tool bodies, so both doors (MCP's runTool and the in-app
// assistant's tool-bridge) return the same thing. Searching by part of a
// number still works; the number is never read back.

import { maskPhone } from '@/lib/audience-preview'

const PHONE_KEYS = ['phone', 'wa_phone']
const NAME_KEYS = ['name', 'first_name', 'last_name', 'full_name']

// Seven digits or more is a phone number someone typed as a name.
const looksLikeNumber = (s) => String(s).replace(/\D/g, '').length >= 7

/** A contact's name for an agent: a name that is really a number is masked. */
export function agentContactName(name) {
  if (name === null || name === undefined) return null
  return looksLikeNumber(name) ? maskPhone(name) : name
}

/** A phone number for an agent: the last four digits only, or null. */
export function agentPhone(phone) {
  return maskPhone(phone)
}

/**
 * A copy of a contact-shaped object with its phone columns masked and any
 * name that is a number masked. Only keys the object already has are touched;
 * null and non-objects pass through.
 */
export function maskContactForAgent(contact) {
  if (!contact || typeof contact !== 'object') return contact ?? null
  const out = { ...contact }
  for (const key of PHONE_KEYS) if (key in out) out[key] = agentPhone(out[key])
  for (const key of NAME_KEYS) if (key in out) out[key] = agentContactName(out[key])
  return out
}
