// PUSH-HISTORY.1 — the days and times of the Notifications screen are the
// VIEWER'S: the zone of the phone, never the studio's and never UTC. Pinned
// here in a zone far from both (the same way dates.tz14.test.js pins one).
process.env.TZ = 'America/Los_Angeles'
import { describe, it, expect } from 'vitest'

const { groupNotificationsByDay, notificationTime } = await import('./notification-history')

describe('notification history in the viewer\'s own zone (Los Angeles)', () => {
  // 13 December 2026, 12:00 in Los Angeles (UTC-8).
  const now = new Date('2026-12-13T20:00:00Z')
  const row = (id, created_at) => ({ id, title: id, body: null, data: {}, created_at })

  it('the suite really is running in Los Angeles', () => {
    expect(new Date('2026-12-13T20:00:00Z').getHours()).toBe(12)
  })

  it('a push sent at 02:00 UTC on the 13th was sent yesterday evening here', () => {
    const groups = groupNotificationsByDay([
      row('morning-here', '2026-12-13T16:30:00.000000+00:00'), // 08:30 on the 13th
      row('last-night-here', '2026-12-13T02:00:00.000000+00:00'), // 18:00 on the 12th
      row('just-before-midnight-here', '2026-12-12T07:59:00.000000+00:00'), // 23:59 on the 11th
    ], now)

    expect(groups.map((g) => [g.key, g.label, g.items.map((i) => i.id)])).toEqual([
      ['2026-12-13', 'Today', ['morning-here']],
      ['2026-12-12', 'Yesterday', ['last-night-here']],
      ['2026-12-11', new Date(2026, 11, 11).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }), ['just-before-midnight-here']],
    ])
  })

  it('the time shown is the viewer\'s wall clock', () => {
    const shown = notificationTime('2026-12-13T02:00:00.000000+00:00')
    expect(shown).toBe(new Date('2026-12-13T02:00:00Z').toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))
    expect(shown).toMatch(/^6.00/)
  })
})
