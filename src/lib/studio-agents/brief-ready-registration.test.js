// MCPAGENT.4 — the `brief_ready` push category is registered at EVERY site a
// category needs. An unregistered category fails CLOSED (CLAUDE.md): only
// masters would ever see it. Default ON for all six roles: who gets it is the
// job's list, chosen by an admin and judged at send time (recipients.js), and
// each person can switch it off.

import { describe, it, expect } from 'vitest'
import { MOBILE_PERMISSIONS, DEFAULT_MOBILE_PERMISSIONS_BY_ROLE, NOTIFY_KEYS, permissionOfferedToRole } from '@shared/permissions'
import { EXEMPT_KEYS } from '@shared/permission-bundles'
import { androidChannelId } from '@shared/push-channels'
import { getNotificationCategory, NOTIFICATION_CATEGORIES } from '../notifications-registry'
import { BRIEF_READY_PUSH_CATEGORY, BRIEF_READY_PUSH_TYPE } from './brief-push'

const KEY = 'notify_brief_ready'

describe('brief_ready category registration', () => {
  it('the sender uses the BARE category name, and it is this one', () => {
    expect(BRIEF_READY_PUSH_CATEGORY).toBe('brief_ready')
    expect(BRIEF_READY_PUSH_TYPE).toBe('brief_ready')
  })

  it('is a personal, mobile-only notify toggle offered to every role', () => {
    const entry = MOBILE_PERMISSIONS.find((p) => p.key === KEY)
    expect(entry).toMatchObject({ key: KEY, mobileOnly: true, isNotify: true })
    expect(entry).not.toHaveProperty('onlyRoles')
    expect(entry.label).toMatch(/Brief ready/)
    expect(entry.hint).toMatch(/any hour/)
    expect(NOTIFY_KEYS).toContain(KEY)
    for (const role of Object.keys(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE)) {
      expect(permissionOfferedToRole(entry, role), role).toBe(true)
    }
  })

  it('defaults ON for every role', () => {
    const roles = Object.keys(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE)
    expect(roles.sort()).toEqual(['head_coach', 'manager', 'master', 'owner', 'reception', 'staff'])
    for (const role of roles) expect(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE[role][KEY], role).toBe(true)
  })

  it('is exempt from the location feature gate, like every notify_* key', () => {
    expect(EXEMPT_KEYS).toContain(KEY)
  })

  it('rides the Android "updates" channel (an FYI, the default chime)', () => {
    expect(androidChannelId({ category: 'brief_ready', type: 'brief_ready' })).toBe('updates')
    expect(androidChannelId({ category: 'brief_ready' })).toBe('updates')
  })

  it('is in the registry: cron, the job\'s own list, no email fallback', () => {
    expect(NOTIFICATION_CATEGORIES).toContain('brief_ready')
    expect(getNotificationCategory('brief_ready')).toMatchObject({
      category: 'brief_ready',
      label: 'Brief ready',
      trigger: { kind: 'cron' },
      recipients: { kind: 'specific_user' },
      configurable: { leadTimes: false, roles: false },
      fallbackEmail: false,
    })
  })
})
