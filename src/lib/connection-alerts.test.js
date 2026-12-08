// CONNALERT.1: a person is told when a messaging connection is down.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/push-dedup', () => ({ notifyUsersAtRolesOnce: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { notifyUsersAtRolesOnce } from '@/lib/push-dedup'
import { logError, logWarn } from '@/lib/log'
import {
  ALERT_PLATFORMS, ALERT_ROLES, weekKey, isAlertable, connectionAlertKey, connectionAlertPayload, sendConnectionAlerts,
} from './connection-alerts'

const MON = Date.UTC(2026, 11, 7, 6, 0)  // Monday 7 Dec 2026
const SUN = Date.UTC(2026, 11, 13, 23, 59)
const NEXT_MON = Date.UTC(2026, 11, 14, 0, 0)

const row = (extra = {}) => ({ id: 'conn-1', platform: 'instagram', location_id: 'loc-1', status: 'error', is_active: true, ...extra })

function namesDb({ names = [{ id: 'loc-1', name: 'Studio One' }], error = null, throws = false } = {}) {
  const asked = []
  return {
    asked,
    from(table) {
      return {
        select() {
          return {
            in(col, ids) {
              asked.push({ table, col, ids })
              if (throws) throw new Error('boom')
              return Promise.resolve(error ? { data: null, error } : { data: names, error: null })
            },
          }
        },
      }
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  notifyUsersAtRolesOnce.mockResolvedValue({ sent: 2, failed: 0 })
})

describe('weekKey', () => {
  it('is the Monday of the week, in UTC', () => {
    expect(weekKey(MON)).toBe('2026-12-07')
    expect(weekKey(SUN)).toBe('2026-12-07')
    expect(weekKey(NEXT_MON)).toBe('2026-12-14')
  })

  it('crosses a month and a year without slipping', () => {
    expect(weekKey(Date.UTC(2027, 0, 1, 12, 0))).toBe('2026-12-28')
    expect(weekKey(Date.UTC(2026, 10, 1, 0, 0))).toBe('2026-10-26')
  })
})

describe('isAlertable', () => {
  it('an Instagram connection in error is', () => {
    expect(isAlertable(row())).toBe(true)
  })

  it('a connection that works, or only needs attention soon, is not', () => {
    expect(isAlertable(row({ status: 'connected' }))).toBe(false)
    expect(isAlertable(row({ status: 'action_needed' }))).toBe(false)
    expect(isAlertable(row({ status: 'not_connected' }))).toBe(false)
  })

  it('a platform customers do not write to us on is not', () => {
    for (const platform of ['glofox', 'unifi', 'sensibo', 'un1t_online', 'toString']) {
      expect(isAlertable(row({ platform })), platform).toBe(false)
    }
  })

  it('a connection that is switched off, or belongs to no studio, is not', () => {
    expect(isAlertable(row({ is_active: false }))).toBe(false)
    expect(isAlertable(row({ location_id: null }))).toBe(false)
    expect(isAlertable(null)).toBe(false)
  })
})

describe('connectionAlertKey', () => {
  it('is the same all week and new the next', () => {
    expect(connectionAlertKey(row(), MON)).toBe('connection_down:conn-1:2026-12-07')
    expect(connectionAlertKey(row(), SUN)).toBe(connectionAlertKey(row(), MON))
    expect(connectionAlertKey(row(), NEXT_MON)).not.toBe(connectionAlertKey(row(), MON))
  })

  it('differs by connection', () => {
    expect(connectionAlertKey(row({ id: 'conn-2' }), MON)).not.toBe(connectionAlertKey(row(), MON))
  })
})

describe('connectionAlertPayload', () => {
  it('names the channel and the studio, and says where to fix it', () => {
    expect(connectionAlertPayload(row(), 'Studio One')).toEqual({
      title: 'Instagram is disconnected',
      body: 'Studio One: Instagram messages are not reaching the inbox. Reconnect Instagram in Settings, Integrations.',
      category: 'instagram',
      data: { type: 'number_health', platform: 'instagram' },
    })
  })

  it('still says what broke without a studio name', () => {
    expect(connectionAlertPayload(row(), null).body).toBe('Instagram messages are not reaching the inbox. Reconnect Instagram in Settings, Integrations.')
  })

  it('never carries the stored error text', () => {
    const payload = connectionAlertPayload(row({ last_error: 'Provider said: token for account 12345 rejected' }), 'Studio One')
    expect(JSON.stringify(payload)).not.toMatch(/12345|rejected|Provider/)
  })

  it('has no long dash', () => {
    expect(JSON.stringify(connectionAlertPayload(row(), 'Studio One'))).not.toMatch(/[—–]/)
  })
})

describe('sendConnectionAlerts', () => {
  it('alerts the studio\'s owners and managers once, under the week\'s key', async () => {
    const db = namesDb()
    const out = await sendConnectionAlerts(db, [row()], { nowMs: MON })
    expect(out).toEqual({ alerted: 1, failed: 0 })
    expect(notifyUsersAtRolesOnce).toHaveBeenCalledTimes(1)
    const [dbArg, key, locationId, roles, payload] = notifyUsersAtRolesOnce.mock.calls[0]
    expect(dbArg).toBe(db)
    expect(key).toBe('connection_down:conn-1:2026-12-07')
    expect(locationId).toBe('loc-1')
    expect(roles).toEqual(ALERT_ROLES)
    expect(roles).toEqual(['owner', 'manager'])
    expect(payload.body).toContain('Studio One')
  })

  it('sends nothing, and reads nothing, when no row calls for an alert', async () => {
    const db = namesDb()
    const out = await sendConnectionAlerts(db, [row({ status: 'connected' }), row({ platform: 'glofox' })], { nowMs: MON })
    expect(out).toEqual({ alerted: 0, failed: 0 })
    expect(db.asked).toEqual([])
    expect(notifyUsersAtRolesOnce).not.toHaveBeenCalled()
  })

  it('a second run in the same week that the claim already covers counts nothing', async () => {
    notifyUsersAtRolesOnce.mockResolvedValue({ sent: 0, failed: 0, deduped: 2 })
    expect(await sendConnectionAlerts(namesDb(), [row()], { nowMs: SUN })).toEqual({ alerted: 0, failed: 0 })
    expect(logWarn).not.toHaveBeenCalled()
  })

  it('an alert that reached nobody is counted as failed and logged', async () => {
    notifyUsersAtRolesOnce.mockResolvedValue({ sent: 0, failed: 2 })
    expect(await sendConnectionAlerts(namesDb(), [row()], { nowMs: MON })).toEqual({ alerted: 0, failed: 1 })
    expect(logWarn).toHaveBeenCalledWith('connection-alerts', expect.stringContaining('reached nobody'), expect.objectContaining({ connection_id: 'conn-1' }))
  })

  it('a throw is counted as failed and never escapes', async () => {
    notifyUsersAtRolesOnce.mockRejectedValue(new Error('push down'))
    expect(await sendConnectionAlerts(namesDb(), [row()], { nowMs: MON })).toEqual({ alerted: 0, failed: 1 })
    expect(logError).toHaveBeenCalled()
  })

  it('goes without the studio name when it cannot be read', async () => {
    for (const db of [namesDb({ error: { code: 'X' } }), namesDb({ throws: true })]) {
      notifyUsersAtRolesOnce.mockClear()
      expect(await sendConnectionAlerts(db, [row()], { nowMs: MON })).toEqual({ alerted: 1, failed: 0 })
      expect(notifyUsersAtRolesOnce.mock.calls[0][4].body).toMatch(/^Instagram messages are not reaching/)
    }
  })

  it('one failure does not stop the next connection being told about', async () => {
    notifyUsersAtRolesOnce.mockRejectedValueOnce(new Error('push down')).mockResolvedValueOnce({ sent: 1 })
    const db = namesDb({ names: [{ id: 'loc-1', name: 'Studio One' }, { id: 'loc-2', name: 'Studio Two' }] })
    const out = await sendConnectionAlerts(db, [row(), row({ id: 'conn-2', location_id: 'loc-2' })], { nowMs: MON })
    expect(out).toEqual({ alerted: 1, failed: 1 })
    expect(db.asked[0].ids).toEqual(['loc-1', 'loc-2'])
  })

  it('is nothing to do for no rows', async () => {
    expect(await sendConnectionAlerts(namesDb(), [], {})).toEqual({ alerted: 0, failed: 0 })
    expect(await sendConnectionAlerts(namesDb(), undefined)).toEqual({ alerted: 0, failed: 0 })
  })

  it('today only Instagram is on the list', () => {
    expect(Object.keys(ALERT_PLATFORMS)).toEqual(['instagram'])
  })
})
