// ROLEDEFAULTS.1 — what each role can open before a studio changes anything.
// The owner agreed this table on 30 Dec 2026. A change here is a decision about
// people's access, and for Contacts or a phone inbox key it needs a migration
// too (tests/migration-944-role-defaults.test.js).
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WEB_PERMISSIONS_BY_ROLE as WEB, DEFAULT_MOBILE_PERMISSIONS_BY_ROLE as MOBILE,
} from '../permissions.js'

const all = (map, keys, value) => { for (const k of keys) expect(map[k], k).toBe(value) }

describe('the agreed defaults', () => {
  it('a coach has the floor, not the customers', () => {
    all(WEB.staff, ['dashboard_personal', 'schedule', 'class_timer', 'equipment_inspect', 'fleet_restart', 'tv_displays', 'presentations'], true)
    all(WEB.staff, ['contacts', 'pipeline', 'activities', 'events', 'races', 'bookings', 'email', 'whatsapp', 'studio_management', 'device_control'], false)
    all(MOBILE.staff, ['schedule', 'equipment_inspect', 'tv_displays'], true)
    all(MOBILE.staff, ['contacts', 'pipeline', 'bookings', 'whatsapp'], false)
  })

  it('reception has the front desk', () => {
    all(WEB.reception, ['contacts', 'pipeline', 'bookings', 'events', 'whatsapp'], true)
    all(MOBILE.reception, ['contacts', 'bookings', 'whatsapp'], true)
  })

  it('a head coach runs the floor and sees members, without the inboxes or the studio dashboard', () => {
    all(WEB.head_coach, ['contacts', 'pipeline', 'events', 'races', 'bookings', 'churn_radar', 'tv_displays', 'studio_management', 'device_control', 'issues_inbox'], true)
    all(WEB.head_coach, ['email', 'whatsapp', 'dashboard_studio', 'dashboard_business'], false)
    all(MOBILE.head_coach, ['churn_radar', 'tv_displays', 'issue_triage'], true)
    all(MOBILE.head_coach, ['email', 'whatsapp', 'notify_whatsapp', 'notify_instagram', 'notify_issue_submitted'], false)
  })

  it('a manager runs the studio, Churn Radar included, without the business figures', () => {
    all(WEB.manager, ['contacts', 'pipeline', 'whatsapp', 'churn_radar', 'studio_management', 'dashboard_studio'], true)
    all(WEB.manager, ['dashboard_business'], false)
    expect(MOBILE.manager.churn_radar).toBe(true)
  })

  it('an owner has everything but imports, bookkeeping and car processing', () => {
    all(WEB.owner, ['contacts', 'whatsapp', 'dashboard_business', 'studio_management', 'churn_radar', 'contracts'], true)
    all(WEB.owner, ['glofox_import', 'preferences_import', 'car_processing'], false)
  })
})
