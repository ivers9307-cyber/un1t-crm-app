// PHASE2 stage C — merged push routing. One tap router serves both
// shells: staff notification-nav is consulted FIRST, the member map
// second, and the result carries the OWNING SIDE so the root router can
// flip the persisted side before deep-linking. Foreground presentation
// likewise branches per side: staff pushes keep today's sound+badge
// banner; member pushes keep champ's silent banner.

import { describe, it, expect, vi } from 'vitest'
import { resolveNotificationTap, presentationForNotification, openNotification, notificationOpens } from './notification-side'
import { isMemberNotificationType } from './member/notification-nav'

describe('resolveNotificationTap', () => {
  it('staff type → staff side, staff route', () => {
    expect(resolveNotificationTap({ type: 'task_reminder', task_id: 't1' }))
      .toEqual({ side: 'staff', path: '/tasks/t1' })
    expect(resolveNotificationTap({ type: 'whatsapp_inbound', conversation_id: 'c9' }))
      .toEqual({ side: 'staff', path: '/whatsapp/c9' })
  })

  it('member type → member side, member route', () => {
    expect(resolveNotificationTap({ type: 'session_report', session_id: 's1' }))
      .toEqual({ side: 'member', path: '/sessions/s1' })
    expect(resolveNotificationTap({ type: 'class_reminder' }))
      .toEqual({ side: 'member', path: '/home' })
    expect(resolveNotificationTap({ type: 'friend_request' }))
      .toEqual({ side: 'member', path: '/social?seg=friends' })
  })

  it('known type with deliberate no-nav → null (both maps)', () => {
    // staff: admin test push routes nowhere
    expect(resolveNotificationTap({ type: 'admin_test_push' })).toBe(null)
    // member: session_report without an id is known but unroutable
    expect(resolveNotificationTap({ type: 'session_report' })).toBe(null)
  })

  it('unknown type → undefined (caller logs the gap, no navigation)', () => {
    expect(resolveNotificationTap({ type: 'totally_new_type' })).toBe(undefined)
  })

  it('malformed payload → null (staff nav treats missing type as no-nav, today\'s behaviour)', () => {
    expect(resolveNotificationTap(null)).toBe(null)
    expect(resolveNotificationTap({})).toBe(null)
  })
})

describe('isMemberNotificationType', () => {
  it('true for every member map type', () => {
    for (const t of ['session_report', 'achievement', 'goal', 'streak_at_risk', 'winback',
      'monthly_target_hit', 'tier_up', 'challenge', 'friend_request', 'feed',
      'class_reminder', 'onboarding_pace']) {
      expect(isMemberNotificationType(t)).toBe(true)
    }
  })

  it('false for staff and unknown types', () => {
    expect(isMemberNotificationType('task_reminder')).toBe(false)
    expect(isMemberNotificationType('whatsapp_inbound')).toBe(false)
    expect(isMemberNotificationType('nope')).toBe(false)
    expect(isMemberNotificationType(undefined)).toBe(false)
  })
})

describe('presentationForNotification', () => {
  it('member types keep champ\'s silent foreground banner', () => {
    expect(presentationForNotification({ type: 'session_report' })).toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    })
  })

  it('staff types keep today\'s sound+badge banner', () => {
    expect(presentationForNotification({ type: 'whatsapp_inbound' })).toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    })
  })

  it('unknown/missing types present as staff (today\'s default handler applied to everything)', () => {
    expect(presentationForNotification({ type: 'mystery' }).shouldPlaySound).toBe(true)
    expect(presentationForNotification(undefined).shouldPlaySound).toBe(true)
  })
})

// PUSH-HISTORY.1 — the ONE tap handler. The root layout calls it for a tapped
// push and the Notifications screen for a tapped history row, so a push opened
// from the history lands where its tap would have.
describe('openNotification', () => {
  const deps = () => {
    const order = []
    return {
      order,
      router: {
        push: vi.fn((path) => { order.push(['push', path]) }),
        replace: vi.fn((path) => { order.push(['replace', path]) }),
      },
      writeLastSide: vi.fn(async (side) => { order.push(['side', side]) }),
    }
  }

  it('a staff push: persists the staff side, THEN pushes the staff route', async () => {
    const d = deps()
    expect(await openNotification({ type: 'task_reminder', task_id: 't1' }, d)).toBe('opened')
    expect(d.order).toEqual([['side', 'staff'], ['push', '/tasks/t1']])
    expect(d.router.replace).not.toHaveBeenCalled()
  })

  it('a member push: persists the member side, THEN replaces with the member route', async () => {
    const d = deps()
    expect(await openNotification({ type: 'session_report', session_id: 's1' }, d)).toBe('opened')
    expect(d.order).toEqual([['side', 'member'], ['replace', '/sessions/s1']])
    expect(d.router.push).not.toHaveBeenCalled()
  })

  it('goes exactly where resolveNotificationTap says, for every kind of push tried', async () => {
    const samples = [
      { type: 'whatsapp_inbound', conversation_id: 'c9' },
      { type: 'task_reminder', task_id: 't1' },
      { type: 'class_reminder' },
      { type: 'friend_request' },
    ]
    for (const data of samples) {
      const d = deps()
      const resolved = resolveNotificationTap(data)
      await openNotification(data, d)
      const went = resolved.side === 'member' ? d.router.replace : d.router.push
      expect(went).toHaveBeenCalledWith(resolved.path)
      expect(d.writeLastSide).toHaveBeenCalledWith(resolved.side)
    }
  })

  it.each([
    ['a known type that deliberately goes nowhere', { type: 'admin_test_push' }],
    ['a member type with nothing to open', { type: 'session_report' }],
    ['data with no type', {}],
    ['no data', null],
    ['no data', undefined],
    ['data that is not an object', 'task_reminder'],
  ])('%s: no_route, and nothing happens', async (_what, data) => {
    const d = deps()
    expect(await openNotification(data, d)).toBe('no_route')
    expect(d.order).toEqual([])
  })

  it('a type this build does not know: unknown, and nothing happens (the caller decides about a log)', async () => {
    const d = deps()
    expect(await openNotification({ type: 'totally_new_type' }, d)).toBe('unknown')
    expect(d.order).toEqual([])
  })

  it('still navigates when the side cannot be saved', async () => {
    for (const writeLastSide of [
      vi.fn(async () => { throw new Error('keychain locked') }),
      vi.fn(() => { throw new Error('sync throw') }),
    ]) {
      const d = { ...deps(), writeLastSide }
      expect(await openNotification({ type: 'task_reminder', task_id: 't1' }, d)).toBe('opened')
      expect(d.router.push).toHaveBeenCalledWith('/tasks/t1')
    }
  })
})

describe('notificationOpens', () => {
  it('true exactly when the push leads to a screen', () => {
    expect(notificationOpens({ type: 'task_reminder', task_id: 't1' })).toBe(true)
    expect(notificationOpens({ type: 'session_report', session_id: 's1' })).toBe(true)
    expect(notificationOpens({ type: 'admin_test_push' })).toBe(false)
    expect(notificationOpens({ type: 'totally_new_type' })).toBe(false)
    expect(notificationOpens({})).toBe(false)
    expect(notificationOpens(null)).toBe(false)
    expect(notificationOpens('task_reminder')).toBe(false)
  })

  it('agrees with openNotification: a row drawn as pressable is a row that opens', async () => {
    for (const data of [{ type: 'task_reminder', task_id: 't1' }, { type: 'admin_test_push' }, { type: 'nope' }, {}, null]) {
      const router = { push: vi.fn(), replace: vi.fn() }
      const outcome = await openNotification(data, { router, writeLastSide: vi.fn() })
      expect(outcome === 'opened').toBe(notificationOpens(data))
    }
  })
})
