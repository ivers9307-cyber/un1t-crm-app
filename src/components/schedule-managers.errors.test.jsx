// @vitest-environment jsdom
//
// ROSTER-FIX.6a — every schedule manager screen fetched with no try/catch and
// cleared `loading` on the happy path only, so a dropped network or a 500 left
// the operator on "Loading requests..." / "Loading templates..." forever with
// nothing explaining it (memory: discarded-error defect class). Two of the
// sites discarded the response entirely: ShiftTemplateManager's deactivate and
// reactivate both `await fetch(...)` and then refetched regardless, so a
// refused delete looked exactly like a successful one.
//
// One test per screen: a failed load must NAME the failure, offer a retry and
// never leave a Loading string on the page.

import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/schedule',
}))

import TimeOffManager from './TimeOffManager.jsx'
import ShiftTemplateManager from './ShiftTemplateManager.jsx'
import SwapRequestsManager from './SwapRequestsManager.jsx'
import ScheduleReporting from './ScheduleReporting.jsx'

const user = { id: 'u1', role: 'manager', activeLocation: { id: 'loc1', name: 'Stillorgan' } }
const ok = (body) => ({ ok: true, status: 200, json: async () => body })

function failWith(kind) {
  if (kind === 'throw') return vi.fn(async () => { throw new TypeError('Failed to fetch') })
  return vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'Database is unavailable' }) }))
}

beforeEach(() => { global.fetch = vi.fn(async () => ok({ data: [] })) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const SCREENS = [
  { name: 'TimeOffManager', Component: TimeOffManager, loadingText: /Loading requests/ },
  { name: 'ShiftTemplateManager', Component: ShiftTemplateManager, loadingText: /Loading templates/ },
  { name: 'SwapRequestsManager', Component: SwapRequestsManager, loadingText: /Loading requests/ },
  { name: 'ScheduleReporting', Component: ScheduleReporting, loadingText: /Loading report history/ },
]

describe.each(SCREENS)('$name load failures', ({ Component, loadingText }) => {
  it('names a server error instead of hanging on Loading', async () => {
    global.fetch = failWith('500')
    render(<Component user={user} />)
    await waitFor(() => expect(screen.getByText('Database is unavailable')).toBeTruthy())
    expect(screen.queryByText(loadingText)).toBeNull()
    expect(screen.getByText('Retry')).toBeTruthy()
  })

  it('reports a dropped network instead of hanging on Loading', async () => {
    global.fetch = failWith('throw')
    render(<Component user={user} />)
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
    expect(screen.queryByText(loadingText)).toBeNull()
  })

  it('retries the load on demand', async () => {
    global.fetch = failWith('throw')
    render(<Component user={user} />)
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
    global.fetch = vi.fn(async () => ok({ data: [] }))
    fireEvent.click(screen.getByText('Retry'))
    await waitFor(() => expect(screen.queryByText('Retry')).toBeNull())
  })

  it('shows no error banner on a healthy load', async () => {
    render(<Component user={user} />)
    await waitFor(() => expect(screen.queryByText(loadingText)).toBeNull())
    expect(screen.queryByText('Retry')).toBeNull()
  })

  // ROSTER-FIX.6a-8 (finding 7) — every other failure fixture here omits
  // `success`, so the `!res.ok` half of `!res.ok || !data.success` could be
  // deleted and this suite would stay green. This response is non-OK AND
  // claims success, so only the status check can catch it.
  it('fails a non-OK load even when the body claims success', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ success: true }) }))
    render(<Component user={user} />)
    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy())
    expect(screen.queryByText(loadingText)).toBeNull()
  })
})

describe('ShiftTemplateManager discarded responses (ROSTER-FIX.6a)', () => {
  const template = {
    id: 't1', name: 'Morning', start_time: '06:00:00', end_time: '14:00:00',
    color: '#3B82F6', active: true, days_of_week: ['mon'], max_coaches: 3, min_coaches: 1,
  }

  it('reports a refused deactivate instead of silently refetching', async () => {
    global.fetch = vi.fn(async (url, opts) => {
      if (opts?.method === 'DELETE') return { ok: false, status: 403, json: async () => ({ error: 'Not your location' }) }
      return ok({ data: [template] })
    })
    render(<ShiftTemplateManager user={user} />)
    await waitFor(() => expect(screen.getByText('Morning')).toBeTruthy())
    fireEvent.click(screen.getByTitle('Deactivate'))
    fireEvent.click(await screen.findByRole('button', { name: 'Deactivate template' }))
    await waitFor(() => expect(screen.getByText('Not your location')).toBeTruthy())
  })

  it('reports a refused reactivate instead of silently refetching', async () => {
    global.fetch = vi.fn(async (url, opts) => {
      if (opts?.method === 'PUT') return { ok: false, status: 403, json: async () => ({ error: 'Not your location' }) }
      // The Inactive list only renders alongside at least one active
      // template, so the fixture carries both.
      return ok({ data: [template, { ...template, id: 't2', name: 'Evening', active: false }] })
    })
    render(<ShiftTemplateManager user={user} />)
    await waitFor(() => expect(screen.getByText('Reactivate')).toBeTruthy())
    fireEvent.click(screen.getByText('Reactivate'))
    await waitFor(() => expect(screen.getByText('Not your location')).toBeTruthy())
  })
})

describe('TimeOffManager review actions (ROSTER-FIX.6a)', () => {
  const request = {
    id: 'r1', profile_id: 'u2', type: 'holiday', status: 'pending',
    start_date: '2026-06-01', end_date: '2026-06-03', total_days: 3,
    profiles: { full_name: 'Aoife' },
  }

  it('reports a refused approval and does not leave the row busy', async () => {
    global.fetch = vi.fn(async (url, opts) => {
      if (opts?.method === 'PUT') return { ok: false, status: 409, json: async () => ({ error: 'Allowance exhausted' }) }
      return ok({ data: [request] })
    })
    render(<TimeOffManager user={user} />)
    // The default tab is "my", which hides the name; the Approve control is
    // the stable handle on the row.
    await waitFor(() => expect(screen.getByTitle('Approve')).toBeTruthy())
    fireEvent.click(screen.getByTitle('Approve'))
    await waitFor(() => expect(screen.getByText('Allowance exhausted')).toBeTruthy())
    // The button is usable again, so the manager can act on the real reason.
    expect(screen.getByTitle('Approve').disabled).toBe(false)
  })
})

describe('SwapRequestsManager review actions (ROSTER-FIX.6a)', () => {
  it('reports a network failure instead of swallowing it', async () => {
    const swap = {
      id: 's1', status: 'pending', requester_id: 'u2',
      requester: { full_name: 'Aoife' },
      requester_shift: { shift_date: '2026-06-01', shift_templates: { name: 'Morning', start_time: '06:00:00', end_time: '14:00:00' } },
    }
    let first = true
    global.fetch = vi.fn(async (url, opts) => {
      if (opts?.method === 'PUT') throw new TypeError('Failed to fetch')
      first = false
      return ok({ data: [swap] })
    })
    render(<SwapRequestsManager user={user} />)
    await waitFor(() => expect(screen.getByText('Aoife')).toBeTruthy())
    expect(first).toBe(false)
    fireEvent.click(screen.getByText('Approve'))
    await waitFor(() => expect(screen.getByText(/Network error/)).toBeTruthy())
  })
})

// SWAPS.2 — the server refuses an approval with 409 + code swap_conflicts
// when a coach is on approved leave or already on an overlapping shift that
// day. The manager sees the sentences and nothing is approved until they
// press "Approve anyway", which re-sends with confirm_conflicts.
describe('SwapRequestsManager conflict confirm step (SWAPS.2)', () => {
  const swap = {
    id: 's1', status: 'awaiting_approval', requester_id: 'u2', target_id: 'u3',
    requester: { full_name: 'Aoife' }, target: { full_name: 'Bea' },
    requester_shift: { shift_date: '2026-06-01', shift_templates: { name: 'Morning', start_time: '06:00:00', end_time: '14:00:00' } },
  }
  const conflictBody = {
    success: false, code: 'swap_conflicts',
    error: 'Bea has approved holiday on 2026-06-01, which covers the shift on 2026-06-01.',
    conflicts: [{ kind: 'leave', message: 'Bea has approved holiday on 2026-06-01, which covers the shift on 2026-06-01.' }],
  }

  it('shows the conflicts, then approves only with confirm_conflicts', async () => {
    const puts = []
    global.fetch = vi.fn(async (url, opts) => {
      if (opts?.method === 'PUT') {
        const body = JSON.parse(opts.body)
        puts.push(body)
        if (!body.confirm_conflicts) return { ok: false, status: 409, json: async () => conflictBody }
        return ok({ success: true, data: { ...swap, status: 'approved' } })
      }
      return ok({ data: [swap] })
    })
    render(<SwapRequestsManager user={user} />)
    await waitFor(() => expect(screen.getByText('Aoife')).toBeTruthy())
    fireEvent.click(screen.getByText('Approve'))

    await waitFor(() => expect(screen.getByText('Check before approving')).toBeTruthy())
    expect(screen.getByText(/Bea has approved holiday/)).toBeTruthy()
    // Not an error banner: nothing failed, a decision is pending.
    expect(screen.queryByText('Could not approve')).toBeNull()
    expect(puts).toEqual([{ status: 'approved' }])

    fireEvent.click(screen.getByText('Approve anyway'))
    await waitFor(() => expect(puts).toHaveLength(2))
    expect(puts[1]).toEqual({ status: 'approved', confirm_conflicts: true })
    await waitFor(() => expect(screen.queryByText('Check before approving')).toBeNull())
  })

  it('Cancel closes the step without approving', async () => {
    const puts = []
    global.fetch = vi.fn(async (url, opts) => {
      if (opts?.method === 'PUT') { puts.push(JSON.parse(opts.body)); return { ok: false, status: 409, json: async () => conflictBody } }
      return ok({ data: [swap] })
    })
    render(<SwapRequestsManager user={user} />)
    await waitFor(() => expect(screen.getByText('Aoife')).toBeTruthy())
    fireEvent.click(screen.getByText('Approve'))
    await waitFor(() => expect(screen.getByText('Approve anyway')).toBeTruthy())
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByText('Check before approving')).toBeNull()
    expect(puts).toHaveLength(1)
  })
})

// ROSTER-FIX.6a-8 — each of these screens ran load failures and ACTION
// failures through one `error` state under a banner whose title was hard-coded
// to the load ("Could not load time off"). So a refused approve announced
// itself as a load problem, and its Retry re-ran the load - which succeeds,
// clears the banner, and leaves the operator believing the approval landed
// while the request is still sitting there pending. The title now names what
// actually failed, and an action failure offers Dismiss rather than a Retry
// that would re-run the wrong thing.
describe('load vs action failures keep their own title (ROSTER-FIX.6a-8)', () => {
  const timeOffRequest = {
    id: 'r1', profile_id: 'u2', type: 'holiday', status: 'pending',
    start_date: '2026-06-01', end_date: '2026-06-03', total_days: 3,
    profiles: { full_name: 'Aoife' },
  }
  const swap = {
    id: 's1', status: 'pending', requester_id: 'u2',
    requester: { full_name: 'Aoife' },
    requester_shift: { shift_date: '2026-06-01', shift_templates: { name: 'Morning', start_time: '06:00:00', end_time: '14:00:00' } },
  }

  describe('TimeOffManager', () => {
    it('titles a load failure and offers a retry', async () => {
      global.fetch = failWith('500')
      render(<TimeOffManager user={user} />)
      await waitFor(() => expect(screen.getByText('Could not load time off')).toBeTruthy())
      expect(screen.getByText('Retry')).toBeTruthy()
    })

    it('titles a refused approve and offers no retry', async () => {
      global.fetch = vi.fn(async (url, opts) => {
        if (opts?.method === 'PUT') return { ok: false, status: 409, json: async () => ({ error: 'Allowance exhausted' }) }
        return ok({ data: [timeOffRequest] })
      })
      render(<TimeOffManager user={user} />)
      await waitFor(() => expect(screen.getByTitle('Approve')).toBeTruthy())
      fireEvent.click(screen.getByTitle('Approve'))
      await waitFor(() => expect(screen.getByText('Could not approve')).toBeTruthy())
      expect(screen.getByText('Allowance exhausted')).toBeTruthy()
      expect(screen.queryByText('Could not load time off')).toBeNull()
      // Re-running the load would report success while the request is still
      // pending, so the only way out is Dismiss.
      expect(screen.queryByText('Retry')).toBeNull()
      expect(screen.getByLabelText('Dismiss')).toBeTruthy()
    })

    it('pins the res.ok half of a refused approve that claims success', async () => {
      global.fetch = vi.fn(async (url, opts) => {
        if (opts?.method === 'PUT') return { ok: false, status: 500, json: async () => ({ success: true }) }
        return ok({ data: [timeOffRequest] })
      })
      render(<TimeOffManager user={user} />)
      await waitFor(() => expect(screen.getByTitle('Approve')).toBeTruthy())
      fireEvent.click(screen.getByTitle('Approve'))
      await waitFor(() => expect(screen.getByText('Could not approve')).toBeTruthy())
    })
  })

  describe('SwapRequestsManager', () => {
    it('titles a load failure and offers a retry', async () => {
      global.fetch = failWith('500')
      render(<SwapRequestsManager user={user} />)
      await waitFor(() => expect(screen.getByText('Could not load swap requests')).toBeTruthy())
      expect(screen.getByText('Retry')).toBeTruthy()
    })

    it('titles a refused approve and offers no retry', async () => {
      global.fetch = vi.fn(async (url, opts) => {
        if (opts?.method === 'PUT') return { ok: false, status: 409, json: async () => ({ error: 'That shift is already covered' }) }
        return ok({ data: [swap] })
      })
      render(<SwapRequestsManager user={user} />)
      await waitFor(() => expect(screen.getByText('Aoife')).toBeTruthy())
      fireEvent.click(screen.getByText('Approve'))
      await waitFor(() => expect(screen.getByText('Could not approve')).toBeTruthy())
      expect(screen.getByText('That shift is already covered')).toBeTruthy()
      expect(screen.queryByText('Could not load swap requests')).toBeNull()
      expect(screen.queryByText('Retry')).toBeNull()
    })

    it('pins the res.ok half of a refused approve that claims success', async () => {
      global.fetch = vi.fn(async (url, opts) => {
        if (opts?.method === 'PUT') return { ok: false, status: 500, json: async () => ({ success: true }) }
        return ok({ data: [swap] })
      })
      render(<SwapRequestsManager user={user} />)
      await waitFor(() => expect(screen.getByText('Aoife')).toBeTruthy())
      fireEvent.click(screen.getByText('Approve'))
      await waitFor(() => expect(screen.getByText('Could not approve')).toBeTruthy())
    })
  })

  describe('ScheduleReporting', () => {
    it('titles a load failure and offers a retry', async () => {
      global.fetch = failWith('500')
      render(<ScheduleReporting user={user} />)
      await waitFor(() => expect(screen.getByText('Could not load reports')).toBeTruthy())
      expect(screen.getByText('Retry')).toBeTruthy()
    })

    it('titles a refused generate and offers no retry', async () => {
      global.fetch = vi.fn(async (url, opts) => {
        if (opts?.method === 'POST') return { ok: false, status: 422, json: async () => ({ error: 'No shifts in that period' }) }
        return ok({ data: [] })
      })
      render(<ScheduleReporting user={user} />)
      await waitFor(() => expect(screen.queryByText(/Loading report history/)).toBeNull())
      fireEvent.click(screen.getByText('Staff Hours Worked'))
      fireEvent.click(screen.getByText('Generate'))
      await waitFor(() => expect(screen.getByText('Could not generate the report')).toBeTruthy())
      expect(screen.getByText('No shifts in that period')).toBeTruthy()
      expect(screen.queryByText('Could not load reports')).toBeNull()
      expect(screen.queryByText('Retry')).toBeNull()
    })

    it('pins the res.ok half of a refused generate that claims success', async () => {
      global.fetch = vi.fn(async (url, opts) => {
        if (opts?.method === 'POST') return { ok: false, status: 500, json: async () => ({ success: true }) }
        return ok({ data: [] })
      })
      render(<ScheduleReporting user={user} />)
      await waitFor(() => expect(screen.queryByText(/Loading report history/)).toBeNull())
      fireEvent.click(screen.getByText('Staff Hours Worked'))
      fireEvent.click(screen.getByText('Generate'))
      await waitFor(() => expect(screen.getByText('Could not generate the report')).toBeTruthy())
    })
  })
})
