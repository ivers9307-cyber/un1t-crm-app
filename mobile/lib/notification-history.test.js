// PUSH-HISTORY.1 — the Notifications screen's rows: grouped by the viewer's
// own day (Today, Yesterday, then the date), each with its time.
//
// Every instant here is built from LOCAL parts (new Date(y, m, d, h, min)),
// so the suite means the same thing in whatever zone it runs in. The viewer's
// zone itself is pinned in notification-history.tz.test.js.
import { describe, it, expect } from 'vitest'
import {
  notificationTime, notificationDayLabel, groupNotificationsByDay, appendNotifications, notificationRowLabel,
} from './notification-history'

// Sunday 13 December 2026, 14:30 on the viewer's clock.
const NOW = new Date(2026, 11, 13, 14, 30)
const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString()
let n = 0
const row = (created_at, extra = {}) => {
  n += 1
  return { id: `id-${n}`, category: 'time_off', title: `Push ${n}`, body: `Body ${n}`, data: { type: 'time_off_decision' }, created_at, ...extra }
}
const clock = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

describe('notificationTime', () => {
  it('is the time on the viewer\'s own clock, in the phone\'s own locale', () => {
    const iso = at(2026, 12, 13, 9, 5)
    expect(notificationTime(iso)).toBe(clock(iso))
    expect(notificationTime(iso)).toMatch(/9.05/)
  })

  it('reads the database\'s spelling of an instant (microseconds, +00:00)', () => {
    expect(notificationTime('2026-12-13T09:05:00.123456+00:00')).toBe(clock('2026-12-13T09:05:00.123Z'))
  })

  it.each([undefined, null, '', 'yesterday', 42, {}])('is empty for %p', (bad) => {
    expect(notificationTime(bad)).toBe('')
  })
})

describe('notificationDayLabel', () => {
  it('Today for any moment of today', () => {
    expect(notificationDayLabel(new Date(2026, 11, 13, 0, 0), NOW)).toBe('Today')
    expect(notificationDayLabel(new Date(2026, 11, 13, 23, 59), NOW)).toBe('Today')
  })

  it('Yesterday by the calendar, not by 24 hours', () => {
    expect(notificationDayLabel(new Date(2026, 11, 12, 23, 59), NOW)).toBe('Yesterday')
    expect(notificationDayLabel(new Date(2026, 11, 12, 0, 1), NOW)).toBe('Yesterday')
    // One minute into today, 23:59 last night is still yesterday.
    expect(notificationDayLabel(new Date(2026, 11, 12, 23, 59), new Date(2026, 11, 13, 0, 1))).toBe('Yesterday')
  })

  it('the date for anything older, in the phone\'s own locale', () => {
    const day = new Date(2026, 11, 11, 9, 0)
    expect(notificationDayLabel(day, NOW)).toBe(day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }))
    expect(notificationDayLabel(day, NOW)).not.toMatch(/2026/)
  })

  it('names the year only across a new year', () => {
    const now = new Date(2027, 0, 5, 10, 0)
    const day = new Date(2026, 11, 20, 9, 0)
    expect(notificationDayLabel(day, now)).toBe(day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))
    expect(notificationDayLabel(day, now)).toMatch(/2026/)
    // Yesterday is still Yesterday on 1 January.
    expect(notificationDayLabel(new Date(2026, 11, 31, 22, 0), new Date(2027, 0, 1, 8, 0))).toBe('Yesterday')
  })
})

describe('groupNotificationsByDay', () => {
  it('groups newest-first rows under Today, Yesterday, then the date, in the order they came', () => {
    const rows = [
      row(at(2026, 12, 13, 14, 0)),
      row(at(2026, 12, 13, 8, 15)),
      row(at(2026, 12, 12, 23, 59)),
      row(at(2026, 12, 10, 7, 0)),
      row(at(2026, 12, 10, 6, 0)),
      row(at(2026, 11, 14, 18, 0)),
    ]
    const groups = groupNotificationsByDay(rows, NOW)

    expect(groups.map((g) => g.key)).toEqual(['2026-12-13', '2026-12-12', '2026-12-10', '2026-11-14'])
    expect(groups.map((g) => g.label)).toEqual([
      'Today',
      'Yesterday',
      notificationDayLabel(new Date(2026, 11, 10), NOW),
      notificationDayLabel(new Date(2026, 10, 14), NOW),
    ])
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([
      [rows[0].id, rows[1].id], [rows[2].id], [rows[3].id, rows[4].id], [rows[5].id],
    ])
  })

  it('each item is the row, untouched, plus its time', () => {
    const r = row(at(2026, 12, 13, 9, 5))
    const [group] = groupNotificationsByDay([r], NOW)
    expect(group.items).toEqual([{ ...r, time: clock(r.created_at) }])
    // The data object the tap routes on is the same object.
    expect(group.items[0].data).toBe(r.data)
  })

  it('does not change the rows it was given', () => {
    const rows = [row(at(2026, 12, 13, 9, 5))]
    const copy = JSON.parse(JSON.stringify(rows))
    groupNotificationsByDay(rows, NOW)
    expect(rows).toEqual(copy)
  })

  it('midnight belongs to the day it starts', () => {
    const groups = groupNotificationsByDay([row(at(2026, 12, 13, 0, 0)), row(at(2026, 12, 12, 23, 59))], NOW)
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday'])
  })

  it('a push stamped later than now (a slow phone clock) is Today, never a day that has not come', () => {
    const groups = groupNotificationsByDay([row(at(2026, 12, 14, 0, 10)), row(at(2026, 12, 13, 14, 0))], new Date(2026, 11, 13, 23, 58))
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ key: '2026-12-13', label: 'Today' })
    expect(groups[0].items).toHaveLength(2)
  })

  it('a row whose time cannot be read is kept, under Earlier, with no time', () => {
    const good = row(at(2026, 12, 13, 9, 0))
    const bad = row('not a time')
    const none = row(undefined)
    const groups = groupNotificationsByDay([good, bad, none], NOW)
    expect(groups.map((g) => [g.key, g.label, g.items.map((i) => i.id)])).toEqual([
      ['2026-12-13', 'Today', [good.id]],
      ['unknown', 'Earlier', [bad.id, none.id]],
    ])
    expect(groups[1].items.map((i) => i.time)).toEqual(['', ''])
  })

  it('drops what is not a row; nothing at all is no groups', () => {
    const good = row(at(2026, 12, 13, 9, 0))
    expect(groupNotificationsByDay([null, undefined, 'x', {}, { title: 'no id' }, good], NOW)[0].items.map((i) => i.id)).toEqual([good.id])
    expect(groupNotificationsByDay([], NOW)).toEqual([])
    expect(groupNotificationsByDay(null, NOW)).toEqual([])
    expect(groupNotificationsByDay(undefined, NOW)).toEqual([])
  })

  it('rows of one day that arrive on two pages land in one group', () => {
    const pageOne = [row(at(2026, 12, 13, 14, 0)), row(at(2026, 12, 12, 20, 0))]
    const pageTwo = [row(at(2026, 12, 12, 9, 0)), row(at(2026, 12, 11, 9, 0))]
    const groups = groupNotificationsByDay(appendNotifications(pageOne, pageTwo), NOW)
    expect(groups.map((g) => g.items.length)).toEqual([1, 2, 1])
  })
})

describe('appendNotifications', () => {
  it('adds the next page after the rows already shown', () => {
    const a = row(at(2026, 12, 13)); const b = row(at(2026, 12, 12)); const c = row(at(2026, 12, 11))
    expect(appendNotifications([a], [b, c])).toEqual([a, b, c])
  })

  it('never shows a row twice', () => {
    const a = row(at(2026, 12, 13)); const b = row(at(2026, 12, 12))
    expect(appendNotifications([a, b], [b, a, b])).toEqual([a, b])
    expect(appendNotifications([a], [b, b])).toEqual([a, b])
  })

  it('returns a new list and leaves both inputs alone', () => {
    const shown = [row(at(2026, 12, 13))]
    const page = [row(at(2026, 12, 12))]
    const out = appendNotifications(shown, page)
    expect(out).not.toBe(shown)
    expect(shown).toHaveLength(1)
    expect(page).toHaveLength(1)
  })

  it('takes nothing for an answer', () => {
    const a = row(at(2026, 12, 13))
    expect(appendNotifications(null, [a])).toEqual([a])
    expect(appendNotifications([a], null)).toEqual([a])
    expect(appendNotifications([a], [null, {}, 'x'])).toEqual([a])
    expect(appendNotifications(undefined, undefined)).toEqual([])
  })
})

describe('notificationRowLabel', () => {
  it('reads the title, the body, then the day and time', () => {
    expect(notificationRowLabel({ title: 'Time off approved', body: 'Your leave was approved.', time: '9:05 AM' }, 'Today'))
      .toBe('Time off approved. Your leave was approved.. Today at 9:05 AM')
  })

  it('leaves out what is missing', () => {
    expect(notificationRowLabel({ title: 'Roster published', body: null, time: '9:05 AM' }, 'Yesterday')).toBe('Roster published. Yesterday at 9:05 AM')
    expect(notificationRowLabel({ title: 'Roster published', body: '  ', time: '' }, 'Earlier')).toBe('Roster published. Earlier')
    expect(notificationRowLabel({ title: 'Roster published' }, '')).toBe('Roster published')
    expect(notificationRowLabel(null, 'Today')).toBe('Today')
  })
})
