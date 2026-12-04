// Canonical resolver tests. Locks the contract that web's
// hasPermission() and mobile's canMobile() / canDashboard() all
// depend on. Anything that changes 3-tier semantics breaks here
// first, before subtle UI-visibility regressions ship.

import { describe, it, expect } from 'vitest'
import {
  resolvePermission,
  hydratePermissions,
  sanitizePermissionsBlob,
  diffPermissionsBlob,
  mergeTemplates,
  permissionOfferedToRole,
  MOBILE_PERMISSIONS,
  isFeatureGatedByLocation,
  WEB_PERMISSIONS,
  WEB_PERMISSION_KEYS,
  MOBILE_PERMISSION_KEYS,
  DEFAULT_WEB_PERMISSIONS_BY_ROLE,
  DEFAULT_MOBILE_PERMISSIONS_BY_ROLE,
} from './permissions.js'

// Derived, never hardcoded — see the note in
// src/lib/shared-permissions.test.js. The completeness check below used
// to name `reception` alone, which left `master` (and any future role)
// with no coverage at all.
const ROLES = Object.keys(DEFAULT_WEB_PERMISSIONS_BY_ROLE)

// A few keys we know exist in the defaults maps. Values inferred
// from the file rather than hard-coded so the test stays in sync
// when the defaults evolve.
const STAFF_DEFAULT_PIPELINE = !!DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff?.pipeline
const STAFF_DEFAULT_SCHEDULE = !!DEFAULT_MOBILE_PERMISSIONS_BY_ROLE.staff?.schedule

describe('resolvePermission — tier 1 (location gate)', () => {
  it('returns false when the location explicitly disables the feature, even for master', () => {
    expect(resolvePermission({
      role: 'master',
      location: { features: { pipeline: false } },
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(false)
  })

  it('lets the resolver continue when location.features omits the key', () => {
    // Omitted key → not denied at tier 1. Master then bypasses 2+3 → true.
    expect(resolvePermission({
      role: 'master',
      location: { features: {} },
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(true)
  })

  it('does NOT location-gate notification keys (notify_*)', () => {
    // notify_* are exempt — per-user comms toggles are personal.
    // Even if the location says off, the resolver moves on to
    // tier 2/3 instead of returning false at tier 1.
    expect(resolvePermission({
      role: 'staff',
      location: { features: { notify_swap: false } },
      permissions: { notify_swap: true },
      defaults: DEFAULT_MOBILE_PERMISSIONS_BY_ROLE,
      key: 'notify_swap',
    })).toBe(true)
  })

  it('handles a null/undefined location object gracefully', () => {
    // Defensive default — no location info means "don't block at
    // tier 1". Master bypasses 2+3 → true.
    expect(resolvePermission({
      role: 'master',
      location: null,
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(true)
  })
})

describe('resolvePermission — tier 1 (bundle layer, BUNDLES.5)', () => {
  it('returns false when the owning bundle is explicitly disabled, even for master', () => {
    // Tier 1 applies to every role including master — same as the
    // existing individual-key location gate above.
    expect(resolvePermission({
      role: 'master',
      location: { features: { bundle_sales: false } },
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(false)
  })

  it('a bundle-off location still lets master through for a CORE key (settings)', () => {
    expect(resolvePermission({
      role: 'master',
      location: { features: { bundle_sales: false, bundle_team: false, bundle_money: false } },
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'settings',
    })).toBe(true)
  })

  it('does NOT bundle-gate notification keys (notify_*) — exempt at tier 1 same as the individual-key gate', () => {
    expect(resolvePermission({
      role: 'staff',
      location: { features: { bundle_team: false } },
      permissions: { notify_swap: true },
      defaults: DEFAULT_MOBILE_PERMISSIONS_BY_ROLE,
      key: 'notify_swap',
    })).toBe(true)
  })
})

describe('resolvePermission — tier 2 (per-user override)', () => {
  it('explicit true in the bag wins over the role default', () => {
    expect(resolvePermission({
      role: 'staff',
      location: { features: { pipeline: true } },
      permissions: { pipeline: true },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(true)
  })

  it('explicit false in the bag wins over the role default', () => {
    // owner has many keys true by default; an explicit false on
    // a single key for this user denies them.
    expect(resolvePermission({
      role: 'owner',
      location: { features: {} },
      permissions: { pipeline: false },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(false)
  })

  it('a missing key in a non-empty bag falls through to tier 3', () => {
    // Only `whatsapp` is in the bag; the `pipeline` answer comes
    // from the role default (whatever staff's default is).
    expect(resolvePermission({
      role: 'staff',
      location: { features: {} },
      permissions: { whatsapp: true },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(STAFF_DEFAULT_PIPELINE)
  })

  it('master bypasses tier 2 (does not even look at the override bag)', () => {
    // A master with permissions: { pipeline: false } still gets
    // pipeline because tier 1 passed and master short-circuits.
    expect(resolvePermission({
      role: 'master',
      location: { features: {} },
      permissions: { pipeline: false },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(true)
  })
})

describe('resolvePermission — tier 3 (role default)', () => {
  it('returns the role default when there is no location override and no user override', () => {
    expect(resolvePermission({
      role: 'staff',
      location: { features: {} },
      permissions: null,
      defaults: DEFAULT_MOBILE_PERMISSIONS_BY_ROLE,
      key: 'schedule',
    })).toBe(STAFF_DEFAULT_SCHEDULE)
  })

  it('returns false for an unknown role', () => {
    expect(resolvePermission({
      role: 'visitor',
      location: { features: {} },
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(false)
  })

  it('returns false for an unknown key', () => {
    expect(resolvePermission({
      role: 'staff',
      location: { features: {} },
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'imaginary_feature',
    })).toBe(false)
  })

  it('handles a null defaults map without throwing', () => {
    expect(resolvePermission({
      role: 'staff',
      location: { features: {} },
      permissions: null,
      defaults: null,
      key: 'pipeline',
    })).toBe(false)
  })
})

describe('resolvePermission — order of resolution', () => {
  it('tier 1 (deny) wins over tier 2 (allow)', () => {
    expect(resolvePermission({
      role: 'staff',
      location: { features: { pipeline: false } },
      permissions: { pipeline: true },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(false)
  })

  it('tier 2 (deny) wins over tier 3 (allow)', () => {
    expect(resolvePermission({
      role: 'owner',
      location: { features: {} },
      permissions: { pipeline: false },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'pipeline',
    })).toBe(false)
  })

  it('tier 2 (allow) wins over tier 3 (deny)', () => {
    // staff's mobile default for pipeline is undefined / false;
    // an explicit override flips it to true.
    expect(resolvePermission({
      role: 'staff',
      location: { features: {} },
      permissions: { schedule: true },
      defaults: DEFAULT_MOBILE_PERMISSIONS_BY_ROLE,
      key: 'schedule',
    })).toBe(true)
  })
})

// PR #754 Q1 — editor hydration. Both permission editors (web
// StaffForm.jsx + mobile staff/permissions/[id].jsx) hydrate stored
// blobs through this helper: role defaults merge UNDER stored values
// so a key added after the blob was saved renders at its effective
// (role-default) state instead of a phantom OFF. The hydrated blob is
// what saves write back, so these semantics ARE the save semantics.
describe('hydratePermissions — role defaults merged under the stored blob', () => {
  it('empty / null / undefined blob → the role full web+mobile default blob', () => {
    const expected = {
      ...DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff,
      mobile: { ...DEFAULT_MOBILE_PERMISSIONS_BY_ROLE.staff },
    }
    expect(hydratePermissions({}, 'staff')).toEqual(expected)
    expect(hydratePermissions(null, 'staff')).toEqual(expected)
    expect(hydratePermissions(undefined, 'staff')).toEqual(expected)
  })

  it('missing keys hydrate to the role default; stored explicit values (true AND false) win', () => {
    const out = hydratePermissions(
      { email: true, pipeline: false, mobile: { notify_lead: true, schedule: false } },
      'staff'
    )
    expect(out.email).toBe(true)                 // explicit true beats staff default false
    expect(out.pipeline).toBe(false)             // explicit false beats staff default true
    expect(out.mobile.notify_lead).toBe(true)    // explicit true beats staff default false
    expect(out.mobile.schedule).toBe(false)      // explicit false beats staff default true
    expect(out.contacts).toBe(DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.contacts)
    expect(out.mobile.notify_time_off).toBe(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE.staff.notify_time_off)
  })

  it('role-default OFF + missing key hydrates to OFF', () => {
    expect(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE.staff.notify_checklist_compliance).toBe(false) // guard the premise
    const out = hydratePermissions({ mobile: { schedule: true } }, 'staff')
    expect(out.mobile.notify_checklist_compliance).toBe(false)
  })

  it('uses the role passed in, so the CURRENT role drives the defaults', () => {
    const owner = hydratePermissions({ mobile: {} }, 'owner')
    const staff = hydratePermissions({ mobile: {} }, 'staff')
    expect(owner.mobile.notify_issue_submitted).toBe(true)
    expect(staff.mobile.notify_issue_submitted).toBe(false)
  })

  it('never mutates the stored blob (fresh objects for blob + .mobile)', () => {
    const raw = { pipeline: false, mobile: { schedule: false } }
    const out = hydratePermissions(raw, 'staff')
    out.pipeline = true
    out.mobile.schedule = true
    expect(raw).toEqual({ pipeline: false, mobile: { schedule: false } })
  })
})

// PERM-AUDIT.1 — the save-path whitelist. Both staff-save routes run
// incoming blobs through this (via permissionsSchema.transform), so
// junk keys can no longer land in profile_locations.permissions and
// stale keys self-heal on the next save.
describe('sanitizePermissionsBlob — save-path whitelist', () => {
  it('keeps known web + mobile boolean keys and drops unknown keys', () => {
    const out = sanitizePermissionsBlob({
      pipeline: true,
      dashboard: true,            // stale pre-split key seen in prod
      typo_feature: false,
      mobile: { schedule: false, bad_key: true },
    })
    expect(out).toEqual({ pipeline: true, mobile: { schedule: false } })
  })

  it('drops non-boolean values for permission keys', () => {
    const out = sanitizePermissionsBlob({ pipeline: 'yes', mobile: { schedule: 1 } })
    expect(out).toEqual({ mobile: {} })
  })

  it('preserves the named non-boolean mobile extras (layout, lead_time_overrides)', () => {
    const layout = { bar: ['schedule'], allowed: ['schedule', 'studio'] }
    const overrides = { tasks: 120 }
    const out = sanitizePermissionsBlob({
      mobile: { schedule: true, layout, lead_time_overrides: overrides, rogue_extra: {} },
    })
    expect(out.mobile.layout).toEqual(layout)
    expect(out.mobile.lead_time_overrides).toEqual(overrides)
    expect(out.mobile.rogue_extra).toBeUndefined()
  })

  it('non-object / null / array input → empty blob', () => {
    expect(sanitizePermissionsBlob(null)).toEqual({})
    expect(sanitizePermissionsBlob(undefined)).toEqual({})
    expect(sanitizePermissionsBlob('junk')).toEqual({})
    expect(sanitizePermissionsBlob([1, 2])).toEqual({})
  })

  it('round-trips a full hydrated blob unchanged (editor save path)', () => {
    const full = hydratePermissions(null, 'manager')
    expect(sanitizePermissionsBlob(full)).toEqual(full)
  })
})

// PERM-AUDIT.2 — tier 2.5: operator-edited role templates (mig 364).
describe('resolvePermission — tier 2.5 (role template)', () => {
  const base = {
    role: 'staff',
    location: { features: {} },
    defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
  }

  it('template explicit true beats a code default of false', () => {
    expect(DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.email).toBe(false) // guard the premise
    expect(resolvePermission({
      ...base, permissions: null, roleTemplate: { email: true }, key: 'email',
    })).toBe(true)
  })

  it('template explicit false beats a code default of true', () => {
    expect(DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.pipeline).toBe(true)
    expect(resolvePermission({
      ...base, permissions: null, roleTemplate: { pipeline: false }, key: 'pipeline',
    })).toBe(false)
  })

  it('per-user override (tier 2) still beats the template', () => {
    expect(resolvePermission({
      ...base, permissions: { email: false }, roleTemplate: { email: true }, key: 'email',
    })).toBe(false)
    expect(resolvePermission({
      ...base, permissions: { pipeline: true }, roleTemplate: { pipeline: false }, key: 'pipeline',
    })).toBe(true)
  })

  it('missing key in the template falls through to the code default', () => {
    expect(resolvePermission({
      ...base, permissions: null, roleTemplate: { email: true }, key: 'pipeline',
    })).toBe(true) // staff code default
  })

  it('location gate (tier 1) still beats the template', () => {
    expect(resolvePermission({
      ...base,
      location: { features: { email: false } },
      permissions: null, roleTemplate: { email: true }, key: 'email',
    })).toBe(false)
  })

  it('master ignores the template entirely', () => {
    expect(resolvePermission({
      role: 'master', location: { features: {} },
      permissions: null, roleTemplate: { pipeline: false },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE, key: 'pipeline',
    })).toBe(true)
  })
})

describe('hydratePermissions — with a role template', () => {
  it('merges template between code defaults and stored values', () => {
    const out = hydratePermissions(
      { pipeline: false },                                   // user override
      'staff',
      { pipeline: true, email: true, mobile: { whatsapp: true } }  // template
    )
    expect(out.pipeline).toBe(false)   // user override wins over template
    expect(out.email).toBe(true)       // template wins over code default (false)
    expect(out.mobile.whatsapp).toBe(true) // template mobile wins over code default (false)
    expect(out.contacts).toBe(DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.contacts) // untouched keys = code default
  })

  it('a template mobile section does not clobber the top-level web merge', () => {
    const out = hydratePermissions(null, 'staff', { mobile: { whatsapp: true } })
    expect(out.mobile.whatsapp).toBe(true)
    expect(out.mobile.schedule).toBe(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE.staff.schedule)
    expect(out.pipeline).toBe(DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.pipeline)
  })
})

describe('diffPermissionsBlob — sparse diff vs a base blob', () => {
  it('stores only keys that differ from the base', () => {
    const base = hydratePermissions(null, 'staff')
    const full = { ...base, email: true, mobile: { ...base.mobile, whatsapp: true } }
    expect(diffPermissionsBlob(full, base)).toEqual({ email: true, mobile: { whatsapp: true } })
  })

  it('identical blobs diff to an empty object', () => {
    const base = hydratePermissions(null, 'manager')
    expect(diffPermissionsBlob({ ...base, mobile: { ...base.mobile } }, base)).toEqual({})
  })

  it('carries mobile extras when includeExtras is true, strips when false', () => {
    const base = hydratePermissions(null, 'staff')
    const layout = { bar: ['studio'] }
    const full = { ...base, mobile: { ...base.mobile, layout } }
    expect(diffPermissionsBlob(full, base).mobile.layout).toEqual(layout)
    expect(diffPermissionsBlob(full, base, { includeExtras: false })).toEqual({})
  })

  it('an explicit false differing from a base true is stored', () => {
    const base = hydratePermissions(null, 'owner')
    const full = { ...base, pipeline: false, mobile: { ...base.mobile } }
    expect(diffPermissionsBlob(full, base)).toEqual({ pipeline: false })
  })
})

// Guard that the defaults maps are COMPLETE for EVERY role (a missing
// key renders as a phantom OFF in the editors and resolves at whatever
// resolvePermission's default tier decides — fail-closed for every role
// but master). Was RECEPTION.1, scoped to `reception` alone; deriving
// the role list is what stops `master` (or a seventh role) drifting
// uncovered while CI stays green.
describe('role default maps are complete for every role', () => {
  // locationGateOnly keys (e.g. approvals_inbox — APPROVALS-PERCAT.1) are
  // derived-visibility aggregator cards, not directly-granted role perms,
  // so they're deliberately absent from every role default map.
  const directWebKeys = WEB_PERMISSIONS.filter(p => !p.locationGateOnly).map(p => p.key)

  it.each(ROLES)('%s covers every web + mobile permission key (no gaps, no orphans)', (role) => {
    const web = DEFAULT_WEB_PERMISSIONS_BY_ROLE[role]
    const mob = DEFAULT_MOBILE_PERMISSIONS_BY_ROLE[role]
    expect(web, `web defaults for ${role}`).toBeDefined()
    expect(mob, `mobile defaults for ${role}`).toBeDefined()
    expect(directWebKeys.filter(k => !(k in web)), `${role}: web keys missing`).toEqual([])
    expect(Object.keys(web).filter(k => !WEB_PERMISSION_KEYS.includes(k)), `${role}: web orphans`).toEqual([])
    expect(MOBILE_PERMISSION_KEYS.filter(k => !(k in mob)), `${role}: mobile keys missing`).toEqual([])
    expect(Object.keys(mob).filter(k => !MOBILE_PERMISSION_KEYS.includes(k)), `${role}: mobile orphans`).toEqual([])
  })

  it('includes master and reception — the two a hardcoded list used to miss', () => {
    expect(ROLES).toEqual(expect.arrayContaining(['master', 'reception']))
  })
})

// RECEPTION.1 — pin the intent of the front-of-house role: staff-tier
// access plus the WhatsApp inbox + bookings desk. (The completeness
// half of RECEPTION.1 now lives in the every-role block above.)
describe('reception role defaults', () => {
  it('is staff-tier plus the front-desk surfaces', () => {
    const web = DEFAULT_WEB_PERMISSIONS_BY_ROLE.reception
    expect(web.whatsapp).toBe(true)            // the front-desk channel
    expect(web.bookings).toBe(true)
    expect(web.settings).toBe(false)           // no admin surfaces
    // approvals_inbox is now locationGateOnly (APPROVALS-PERCAT.1) — no
    // direct role grant; reception holds none of the six sub-permissions.
    expect(web.approvals_contractor_invoices).toBe(false)
    expect(web.approvals_fte_expenses).toBe(false)
    expect(web.approvals_agent_requests).toBe(false)
    expect(web.approvals_time_off).toBe(false)
    expect(web.approvals_shift_swaps).toBe(false)
    expect(web.approvals_rosters).toBe(false)
    const mob = DEFAULT_MOBILE_PERMISSIONS_BY_ROLE.reception
    expect(mob.whatsapp).toBe(true)
    expect(mob.bookings).toBe(true)
    expect(mob.notify_whatsapp).toBe(true)
    expect(mob.notify_bookings).toBe(true)
    expect(mob.approvals).toBe(false)
  })

  it('resolves through all tiers like any other role', () => {
    // Tier 3 default, tier 2.5 template flip, tier 2 user override.
    const args = { role: 'reception', location: { features: {} }, defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE }
    expect(resolvePermission({ ...args, permissions: null, key: 'email' })).toBe(false)
    expect(resolvePermission({ ...args, permissions: null, roleTemplate: { email: true }, key: 'email' })).toBe(true)
    expect(resolvePermission({ ...args, permissions: { email: false }, roleTemplate: { email: true }, key: 'email' })).toBe(false)
  })
})

// RECEPTION.2 (mig 367) — employment-type variant merging.
describe('mergeTemplates — variant over base', () => {
  it('merging two nulls yields null (no template)', () => {
    expect(mergeTemplates(null, null)).toBe(null)
    expect(mergeTemplates(undefined, undefined)).toBe(null)
  })

  it('variant keys win over base; mobile sub-objects merge not clobber', () => {
    const out = mergeTemplates(
      { email: true, pipeline: false, mobile: { whatsapp: true, schedule: false } },
      { pipeline: true, mobile: { schedule: true } }
    )
    expect(out).toEqual({
      email: true, pipeline: true,
      mobile: { whatsapp: true, schedule: true },
    })
  })

  it('base-only or variant-only passes through', () => {
    expect(mergeTemplates({ email: true }, null)).toEqual({ email: true })
    expect(mergeTemplates(null, { email: false })).toEqual({ email: false })
  })

  it('result feeds hydratePermissions like any single template', () => {
    const merged = mergeTemplates({ email: true }, { mobile: { tv_displays: true } })
    const out = hydratePermissions(null, 'staff', merged)
    expect(out.email).toBe(true)
    expect(out.mobile.tv_displays).toBe(true)
    expect(out.pipeline).toBe(DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.pipeline)
  })
})

// EMAIL-INBOUND-PUSH.1 — the notify_email category behind the inbound-email
// push. The default mirrors the email_inbox SURFACE default per role: the
// people who see the queue by default are the people pinged by default, and
// everyone else opts in alongside their surface grant. (An unregistered
// category would fail CLOSED for every role but master — the invariant this
// registration exists to satisfy.)
describe('notify_email defaults mirror the email_inbox surface', () => {
  it.each(ROLES)('%s', (role) => {
    expect(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE[role].notify_email)
      .toBe(DEFAULT_WEB_PERMISSIONS_BY_ROLE[role].email_inbox)
  })
})

// UN1TBOOK.11 — `class_roster`: the "who's coming" list on /live without
// door unlock. Web-only; a coach can hold it without `studio_management`.
describe('class_roster', () => {
  it('is a web permission with the approved label and hint', () => {
    const entry = WEB_PERMISSIONS.find(p => p.key === 'class_roster')
    expect(entry).toBeDefined()
    expect(entry.label).toBe('Class roster')
    expect(entry.hint).toBe('See who is booked into the class running now on the live class page, without heart-rate data, pairing or door unlock.')
  })

  it('has no mobile counterpart', () => {
    expect(MOBILE_PERMISSION_KEYS).not.toContain('class_roster')
  })

  it('class_roster defaults on for staff, head_coach, manager, owner and master, off for reception', () => {
    for (const role of ['staff', 'head_coach', 'manager', 'owner', 'master']) {
      expect(DEFAULT_WEB_PERMISSIONS_BY_ROLE[role].class_roster, role).toBe(true)
    }
    expect(DEFAULT_WEB_PERMISSIONS_BY_ROLE.reception.class_roster).toBe(false)
  })

  it('class_roster never implies studio_management', () => {
    const args = {
      role: 'staff',
      location: { features: {} },
      permissions: null,
      roleTemplate: { class_roster: true, studio_management: false },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
    }
    expect(resolvePermission({ ...args, key: 'class_roster' })).toBe(true)
    expect(resolvePermission({ ...args, key: 'studio_management' })).toBe(false)
  })
})

// MCPACCESS.1 — the staff MCP server is gated on its own key, not on
// `assistant`. The two have opposite cost profiles: the in-app assistant
// calls Anthropic on our key, the MCP server calls no model at all, so
// they must be grantable apart. Spec:
// docs/superpowers/specs/2026-11-10-mcp-access-decouple-design.md
describe('resolvePermission — mcp_access (MCPACCESS.1)', () => {
  it('defaults true for master and owner only', () => {
    for (const role of ['master', 'owner']) {
      expect(resolvePermission({
        role,
        location: { features: {} },
        permissions: null,
        defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
        key: 'mcp_access',
      })).toBe(true)
    }
    for (const role of ['manager', 'head_coach', 'staff', 'reception']) {
      expect(resolvePermission({
        role,
        location: { features: {} },
        permissions: null,
        defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
        key: 'mcp_access',
      })).toBe(false)
    }
  })

  // Review Focus 2 — the per-studio off switch must bind master too, or it
  // is decorative. This is the exact mechanism that made MCP.1 unusable:
  // features.assistant = false at Stillorgan denied master.
  it('is denied by an explicit location false, even for master', () => {
    expect(resolvePermission({
      role: 'master',
      location: { features: { mcp_access: false } },
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'mcp_access',
    })).toBe(false)
  })

  // Review Focus 4 — the KEY_BUNDLES entry must actually bind, or a tenant
  // on a tier without bundle_sales reads contacts and pipeline through MCP
  // while the app blocks them.
  it('is denied when bundle_sales is off at the location, even for master', () => {
    expect(resolvePermission({
      role: 'master',
      location: { features: { bundle_sales: false } },
      permissions: null,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'mcp_access',
    })).toBe(false)
  })

  it('is location-gated (not notify-exempt, not approvals-exempt)', () => {
    expect(isFeatureGatedByLocation('mcp_access')).toBe(true)
  })

  it('a per-user override wins over the role default for manager', () => {
    expect(resolvePermission({
      role: 'manager',
      location: { features: {} },
      permissions: { mcp_access: true },
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key: 'mcp_access',
    })).toBe(true)
  })
})

describe('notify_sale — SALEALERT.1', () => {
  const entry = MOBILE_PERMISSIONS.find((p) => p.key === 'notify_sale')

  it('defaults on for master, owner and manager and off for everyone else', () => {
    for (const role of ROLES) {
      expect(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE[role].notify_sale, role)
        .toBe(['master', 'owner', 'manager'].includes(role))
    }
  })

  it('permissionOfferedToRole: no onlyRoles means everyone; otherwise only the listed roles', () => {
    expect(permissionOfferedToRole({ key: 'x' }, 'staff')).toBe(true)
    expect(permissionOfferedToRole(undefined, 'staff')).toBe(true)
    expect(permissionOfferedToRole(entry, 'owner')).toBe(true)
    expect(permissionOfferedToRole(entry, 'manager')).toBe(true)
    expect(permissionOfferedToRole(entry, 'master')).toBe(true)
    expect(permissionOfferedToRole(entry, 'head_coach')).toBe(false)
    expect(permissionOfferedToRole(entry, 'staff')).toBe(false)
    expect(permissionOfferedToRole(entry, 'reception')).toBe(false)
  })

  it('the editor lists (filtered by role) hide notify_sale from head_coach and staff only', () => {
    const shown = (role) => MOBILE_PERMISSIONS.filter((p) => p.isNotify && permissionOfferedToRole(p, role)).map((p) => p.key)
    expect(shown('owner')).toContain('notify_sale')
    expect(shown('manager')).toContain('notify_sale')
    expect(shown('head_coach')).not.toContain('notify_sale')
    expect(shown('staff')).not.toContain('notify_sale')
    expect(shown('staff')).toContain('notify_lead')
  })

  it('hydratePermissions keeps a saved notify_sale for a role that is not offered it', () => {
    const out = hydratePermissions({ mobile: { notify_sale: true } }, 'staff')
    expect(out.mobile.notify_sale).toBe(true)
  })
})

// MCPAGENT.4 — "a brief is ready": who is told is the job's list, so the key
// is on for every role and offered to every role; it is only the opt-out.
describe('notify_brief_ready — MCPAGENT.4', () => {
  const entry = MOBILE_PERMISSIONS.find((p) => p.key === 'notify_brief_ready')

  it('is a registered notify key with no role limit', () => {
    expect(entry).toMatchObject({ mobileOnly: true, isNotify: true })
    expect(entry.onlyRoles).toBeUndefined()
    expect(entry.label).toBe('… Brief ready')
  })

  it('defaults on for every role', () => {
    for (const role of ROLES) {
      expect(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE[role].notify_brief_ready, role).toBe(true)
    }
  })

  it('is offered in the editors to every role, and a saved off survives hydration', () => {
    for (const role of ROLES) expect(permissionOfferedToRole(entry, role), role).toBe(true)
    expect(hydratePermissions({ mobile: {} }, 'staff').mobile.notify_brief_ready).toBe(true)
    expect(hydratePermissions({ mobile: { notify_brief_ready: false } }, 'owner').mobile.notify_brief_ready).toBe(false)
  })
})

// HANDOFFALERT.1 — "a customer needs a person" has its own switch, so turning
// ordinary WhatsApp pings off for a role no longer silences Mia's handoffs.
describe('notify_agent_handoff — HANDOFFALERT.1', () => {
  const entry = MOBILE_PERMISSIONS.find((p) => p.key === 'notify_agent_handoff')
  const APPROVERS = ['master', 'owner', 'manager', 'head_coach']

  it('is a registered notify key', () => {
    expect(entry).toMatchObject({ mobileOnly: true, isNotify: true, onlyRoles: APPROVERS })
  })

  it('defaults on for the roles the handoff push goes to and off for the rest', () => {
    for (const role of ROLES) {
      expect(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE[role].notify_agent_handoff, role).toBe(APPROVERS.includes(role))
    }
  })

  it('is offered in the editors to those roles only', () => {
    for (const role of ROLES) expect(permissionOfferedToRole(entry, role), role).toBe(APPROVERS.includes(role))
  })
})
