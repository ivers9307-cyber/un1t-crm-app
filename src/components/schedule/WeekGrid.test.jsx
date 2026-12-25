// @vitest-environment jsdom
//
// The week's three rows (headings, shifts with no coach, each day's shifts) and
// the phone's day strip. Whether a heading stays on screen is a browser check.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, within } from '@testing-library/react'
import WeekGrid from '@/components/schedule/WeekGrid'

afterEach(cleanup)

const block = (id, date, coach, published = true) => ({
  id, block_date: date, start_time: '09:00', end_time: '10:00', min_coaches: 1, max_coaches: 2,
  shift_templates: { name: `Class ${id}` }, rosters: published ? { status: 'published' } : null,
  shift_assignments: coach ? [{ id: `a-${id}`, profile_id: coach, status: 'confirmed', profiles: { full_name: `Coach ${coach}` } }] : [],
})
function setup(blocks, props = {}) {
  const h = { onActivateBlock: vi.fn(), onAddSlot: vi.fn(), onPhoneDay: vi.fn(), onOpenDayOverview: vi.fn() }
  const byDay = Array.from({ length: 7 }, (_, i) => blocks.filter((b) => b.block_date === `2099-05-0${4 + i}`))
  render(
    <WeekGrid
      weekStart={new Date(2099, 4, 4)} blocks={blocks} blocksByDay={byDay} timeOff={[]} availability={[]} staff={[]} holidays={[]}
      viewMode="all" userId="me" isManager todayStr="2099-05-01" selectMode={false} selectedBlockIds={new Set()} phoneDay="2099-05-04" {...h} {...props}
    />,
  )
  return h
}

describe('WeekGrid', () => {
  it('puts a shift with no coach in its own row, once, and it still opens', () => {
    const empty = block('b2', '2099-05-05', null)
    const h = setup([block('b1', '2099-05-04', 'x'), empty])
    const row = within(screen.getByTestId('uncovered-row'))
    expect(screen.getAllByTestId('shift-card')).toHaveLength(2)
    expect(row.getAllByTestId('shift-card')).toHaveLength(1)
    expect(row.getByText('Needs coach')).toBeTruthy()
    fireEvent.click(row.getByRole('button'))
    expect(h.onActivateBlock).toHaveBeenCalledWith(empty)
  })

  it('has no such row when every shift has a coach, or for a coach', () => {
    setup([block('b1', '2099-05-04', 'x')])
    expect(screen.queryByTestId('uncovered-row')).toBeNull()
    cleanup()
    setup([block('b1', '2099-05-04', null)], { isManager: false })
    expect(screen.queryByTestId('uncovered-row')).toBeNull()
    expect(screen.queryByText('Needs coach')).toBeNull()
  })

  it('marks unpublished shifts only while the week is part published, and only to a manager', () => {
    const mixed = [block('b1', '2099-05-04', 'x'), block('b2', '2099-05-05', 'x', false)]
    setup(mixed)
    expect(screen.getAllByText('Not published')).toHaveLength(1)
    cleanup()
    setup(mixed, { isManager: false })
    expect(screen.queryByText('Not published')).toBeNull()
    cleanup()
    setup([mixed[1]])
    expect(screen.queryByText('Not published')).toBeNull()
  })

  it('the strip chooses the phone day and says what is wrong with it', () => {
    const h = setup([block('b2', '2099-05-05', null)])
    expect(screen.getByRole('button', { name: /^Show Monday,? 4 May$/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /^Show Tuesday,? 5 May\. .*1 with no coach/ }))
    expect(h.onPhoneDay).toHaveBeenCalledWith('2099-05-05')
  })
})
