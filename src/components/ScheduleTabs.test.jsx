// @vitest-environment jsdom
//
// SCHED.9 — ScheduleTabs becomes a pure Link-based nav strip (CalendlyTabs/
// HubTabs semantics) over the real /schedule/* sibling pages, replacing
// the old useState tab-swap. Pins:
//   - every visible tab renders as a real <a href>
//   - per-tab gates match the pre-SCHED.9 ScheduleTabs.jsx exactly (carried
//     forward from FU-INVOICES-APPROVER's fixture/assertions), plus the new
//     Reporting/Time Off/Swaps/Attendance gates
//   - active state is longest-match, including the /schedule?view=reporting
//     pseudo-route the two root tabs share
//   - no panel content renders here any more — deliberately NOT mocking
//     ScheduleCalendar/ScheduleReporting/InvoicesManager/etc: if ScheduleTabs
//     regressed to importing and rendering one of them again, its own
//     fetch/data-fetching effects would blow up jsdom (no fetch stubbed in
//     this file) rather than quietly passing.

import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

const mockPathname = vi.fn(() => '/schedule')
const mockSearchParams = vi.fn(() => new URLSearchParams())
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname(),
  useSearchParams: () => mockSearchParams(),
}))

import ScheduleTabs from './ScheduleTabs.jsx'

// employment_type deliberately neither 'fte' nor 'contractor' by default —
// isolates the approver-only path from the (legitimate, unrelated)
// submitter-side tab visibility those two values also grant.
function user({ role = 'staff', employment_type = 'volunteer', perms = {} } = {}) {
  return {
    id: 'u1',
    role,
    employment_type,
    activeLocation: { id: 'loc1', features: {} },
    activeAssignment: {
      permissions: {
        approvals_contractor_invoices: false,
        approvals_fte_expenses: false,
        attendance_reports: false,
        ...perms,
      },
    },
    locations: [],
  }
}

function linkFor(label) {
  return screen.getByText(label).closest('a')
}

afterEach(() => {
  cleanup()
  mockPathname.mockReturnValue('/schedule')
  mockSearchParams.mockReturnValue(new URLSearchParams())
})

describe('ScheduleTabs — tabs render as links to the real sibling pages', () => {
  // AVAIL.1 — every staff member edits their own availability, so the tab
  // has no gate.
  it('renders Schedule, Availability and Qualifications for a plain staffer with no grants', () => {
    render(<ScheduleTabs user={user()} />)
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Schedule', 'Availability', 'Qualifications'])
    expect(links[0].getAttribute('href')).toBe('/schedule')
    expect(links[1].getAttribute('href')).toBe('/schedule/availability')
    expect(links[2].getAttribute('href')).toBe('/schedule/qualifications')
  })

  // QUALS.1 — everyone sees their own qualifications; managers manage them.
  it('shows Qualifications to every role, linking to /schedule/qualifications', () => {
    for (const role of ['staff', 'head_coach', 'manager', 'owner']) {
      render(<ScheduleTabs user={user({ role })} />)
      expect(linkFor('Qualifications').getAttribute('href'), role).toBe('/schedule/qualifications')
      cleanup()
    }
  })

  it('shows Reporting, Time Off and Swaps to managers, hidden from staff (MANAGER_ROLES gate carried over from the old Approvals tab)', () => {
    render(<ScheduleTabs user={user({ role: 'staff' })} />)
    expect(screen.queryByText('Reporting')).toBeNull()
    expect(screen.queryByText('Time Off')).toBeNull()
    expect(screen.queryByText('Swaps')).toBeNull()
    cleanup()

    render(<ScheduleTabs user={user({ role: 'manager' })} />)
    expect(linkFor('Reporting').getAttribute('href')).toBe('/schedule?view=reporting')
    expect(linkFor('Time Off').getAttribute('href')).toBe('/schedule/time-off')
    expect(linkFor('Swaps').getAttribute('href')).toBe('/schedule/swaps')
  })

  // LEAVEBAL.1 — the team's leave balances: same gate as Time Off / Swaps.
  it('shows Leave balances to manager roles only, linking to /schedule/leave-balances', () => {
    render(<ScheduleTabs user={user({ role: 'staff' })} />)
    expect(screen.queryByText('Leave balances')).toBeNull()
    cleanup()
    for (const role of ['head_coach', 'manager', 'owner', 'master']) {
      render(<ScheduleTabs user={user({ role })} />)
      expect(linkFor('Leave balances').getAttribute('href'), role).toBe('/schedule/leave-balances')
      cleanup()
    }
  })

  it('hides Invoices + Expenses for a plain FTE-less staffer with no grants', () => {
    render(<ScheduleTabs user={user()} />)
    expect(screen.queryByText('Invoices')).toBeNull()
    expect(screen.queryByText('Expenses')).toBeNull()
  })

  it('shows Invoices for a manager granted approvals_contractor_invoices, without granting Expenses', () => {
    render(<ScheduleTabs user={user({ role: 'manager', perms: { approvals_contractor_invoices: true } })} />)
    expect(linkFor('Invoices').getAttribute('href')).toBe('/schedule/invoices')
    expect(screen.queryByText('Expenses')).toBeNull()
  })

  it('shows Expenses for a manager granted approvals_fte_expenses, without granting Invoices', () => {
    render(<ScheduleTabs user={user({ role: 'manager', perms: { approvals_fte_expenses: true } })} />)
    expect(linkFor('Expenses').getAttribute('href')).toBe('/schedule/expenses')
    expect(screen.queryByText('Invoices')).toBeNull()
  })

  it('keeps both Invoices and Expenses for owner/master regardless of the grants (safety-net OR)', () => {
    render(<ScheduleTabs user={user({ role: 'owner' })} />)
    expect(screen.getByText('Invoices')).toBeTruthy()
    expect(screen.getByText('Expenses')).toBeTruthy()
  })

  it('shows Invoices to a contractor submitter even without any approver grant', () => {
    render(<ScheduleTabs user={user({ employment_type: 'contractor' })} />)
    expect(linkFor('Invoices').getAttribute('href')).toBe('/schedule/invoices')
  })

  it('shows Expenses to an FTE submitter even without any approver grant', () => {
    render(<ScheduleTabs user={user({ employment_type: 'fte' })} />)
    expect(linkFor('Expenses').getAttribute('href')).toBe('/schedule/expenses')
  })

  it('shows Attendance only when attendance_reports is granted', () => {
    render(<ScheduleTabs user={user({ perms: { attendance_reports: false } })} />)
    expect(screen.queryByText('Attendance')).toBeNull()
    cleanup()

    render(<ScheduleTabs user={user({ perms: { attendance_reports: true } })} />)
    expect(linkFor('Attendance').getAttribute('href')).toBe('/schedule/attendance')
  })

  it('shows every tab to a master, including Attendance (master defaults attendance_reports true)', () => {
    render(<ScheduleTabs user={user({ role: 'master' })} />)
    for (const label of ['Schedule', 'Availability', 'Reporting', 'Time Off', 'Swaps', 'Invoices', 'Expenses', 'Attendance']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
  })
})

describe('ScheduleTabs — active state (longest-match, incl. the reporting pseudo-route)', () => {
  it('marks Schedule active on the bare root with no view param', () => {
    mockPathname.mockReturnValue('/schedule')
    mockSearchParams.mockReturnValue(new URLSearchParams())
    render(<ScheduleTabs user={user({ role: 'manager' })} />)
    expect(linkFor('Schedule').getAttribute('aria-current')).toBe('page')
    expect(linkFor('Reporting').getAttribute('aria-current')).toBeNull()
  })

  it('marks Reporting active on /schedule?view=reporting, not Schedule', () => {
    mockPathname.mockReturnValue('/schedule')
    mockSearchParams.mockReturnValue(new URLSearchParams('view=reporting'))
    render(<ScheduleTabs user={user({ role: 'manager' })} />)
    expect(linkFor('Reporting').getAttribute('aria-current')).toBe('page')
    expect(linkFor('Schedule').getAttribute('aria-current')).toBeNull()
  })

  it('marks Invoices active while on /schedule/invoices', () => {
    mockPathname.mockReturnValue('/schedule/invoices')
    render(<ScheduleTabs user={user({ employment_type: 'contractor' })} />)
    expect(linkFor('Invoices').getAttribute('aria-current')).toBe('page')
    expect(linkFor('Schedule').getAttribute('aria-current')).toBeNull()
  })

  it('marks Availability active on /schedule/availability, not Schedule (AVAIL.1)', () => {
    mockPathname.mockReturnValue('/schedule/availability')
    render(<ScheduleTabs user={user()} />)
    expect(linkFor('Availability').getAttribute('aria-current')).toBe('page')
    expect(linkFor('Schedule').getAttribute('aria-current')).toBeNull()
  })

  it('keeps a sibling active on a deep-linked child path (longest-match)', () => {
    mockPathname.mockReturnValue('/schedule/attendance/anything')
    render(<ScheduleTabs user={user({ perms: { attendance_reports: true } })} />)
    expect(linkFor('Attendance').getAttribute('aria-current')).toBe('page')
  })
})

describe('ScheduleTabs — a page that is no tab', () => {
  it('lights nothing on /schedule/approvals (roster sign-off has no tab)', () => {
    mockPathname.mockReturnValue('/schedule/approvals')
    render(<ScheduleTabs user={user({ role: 'owner' })} />)
    expect(screen.getAllByRole('link').filter((l) => l.getAttribute('aria-current'))).toHaveLength(0)
  })
})

describe('ScheduleTabs — no local-state panel swapping remains', () => {
  it('renders nothing but the nav strip', () => {
    const { container } = render(<ScheduleTabs user={user({ role: 'master' })} />)
    expect(container.querySelectorAll('a').length).toBeGreaterThan(0)
    // No form/table/button content — the old inline panels all rendered
    // at least one of these; the strip itself never does.
    expect(container.querySelectorAll('button, form, table').length).toBe(0)
  })
})
