// ONBOARD.2 — the job someone does at a studio (profile_locations.position,
// mig 935). A position is a label with sensible defaults: picking one fills in
// the app access, and every part can still be changed. It never decides access
// by itself: the role and the permissions on the link do. Pure.

export const JOB_POSITIONS = Object.freeze([
  { key: 'coach', label: 'Coach', role: 'staff' },
  { key: 'head_coach', label: 'Head coach', role: 'head_coach' },
  { key: 'reception', label: 'Reception', role: 'reception' },
  { key: 'studio_manager', label: 'Studio manager', role: 'manager' },
  { key: 'cleaner', label: 'Cleaner', role: 'staff', reduced: true },
  { key: 'owner', label: 'Owner', role: 'owner' },
].map(Object.freeze))

export const JOB_POSITION_KEYS = Object.freeze(JOB_POSITIONS.map((p) => p.key))

export const positionOf = (key) => JOB_POSITIONS.find((p) => p.key === key) || null

/** The words a contract and a list use, or null. */
export const jobTitleOf = (key) => positionOf(key)?.label || null

// What a cleaner keeps: their own shifts, leave, pay claims and contract. No
// customers, classes or studio screens.
const REDUCED_WEB = new Set(['dashboard_personal', 'schedule'])
const REDUCED_MOBILE = new Set([
  'schedule', 'time_off', 'tasks', 'invoices', 'expenses', 'issues', 'contracts', 'policies', 'push_notifications',
])
const PERSONAL_NOTICES = new Set([
  'notify_time_off', 'notify_schedule', 'notify_swap', 'notify_invoice_approved', 'notify_invoice_declined',
  'notify_expense_approved', 'notify_expense_declined', 'notify_shift_adjusted', 'notify_shift_reminder',
  'notify_contract_issued', 'notify_tasks', 'notify_issue_resolved',
])

const keepOnly = (blob, keep) => Object.fromEntries(
  Object.entries(blob).map(([k, v]) => [k, typeof v === 'boolean' ? v && keep(k) : v]),
)

/**
 * The switches a new link starts with: the studio's own defaults for the role,
 * and for a cleaner only the part of them they need. Never turns on a switch
 * the studio has off. A cleaner given a bigger role by hand gets that role.
 * @param {string|null} position
 * @param {string} role
 * @param {object} base  the role's hydrated defaults ({ ...web, mobile })
 */
export function positionPermissions(position, role, base) {
  const p = positionOf(position)
  if (!p?.reduced || role !== p.role) return base
  const { mobile, ...web } = base
  return {
    ...keepOnly(web, (k) => REDUCED_WEB.has(k)),
    mobile: keepOnly(mobile || {}, (k) => REDUCED_MOBILE.has(k) || PERSONAL_NOTICES.has(k)),
  }
}
