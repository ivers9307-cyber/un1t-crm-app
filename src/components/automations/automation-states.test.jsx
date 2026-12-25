// @vitest-environment jsdom
// The on and off states are words, and a list that could not be read is never
// shown as empty.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import { ToastProvider } from '@/components/ui'
import AutomationsFlowList from './AutomationsFlowList'
import ClassClimateCard from './ClassClimateCard'
import BathroomClimateCard from './BathroomClimateCard'
import SequenceSettings from '@/components/sequences/SequenceSettings'
import { OnOffSwitch, STATE_OPTIONS, StateTag } from './on-off'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const seq = (over) => ({ id: 's1', name: 'Welcome', status: 'active', trigger_type: 'manual', sequence_steps: [{ id: 'a' }], enrolled_count: 0, ...over })
const list = (sequences) => render(<ToastProvider><AutomationsFlowList sequences={sequences} /></ToastProvider>)

describe('on and off in words', () => {
  it.each([['active', 'On'], ['paused', 'Off, paused'], ['draft', 'Off, draft'], ['archived', 'Off, archived']])('%s reads "%s"', (status, words) => {
    render(<StateTag status={status} />)
    expect(screen.getByText(words)).toBeTruthy()
    expect(STATE_OPTIONS.map(([v]) => v)).toContain(status)
  })
  it('the switch says On or Off beside itself', () => {
    const { rerender } = render(<OnOffSwitch on onToggle={() => {}} />)
    expect(screen.getByRole('button', { name: 'Turn automation off' }).parentElement.textContent).toBe('On')
    rerender(<OnOffSwitch on={false} onToggle={() => {}} />)
    expect(screen.getByRole('button', { name: 'Turn automation on' }).parentElement.textContent).toBe('Off')
  })
  it('an archived automation is not listed as a draft', () => {
    list([seq({ status: 'archived' })])
    expect(screen.getByText('Off, archived')).toBeTruthy()
  })
})

describe('a read that failed is said', () => {
  it('an enrolment count that could not be read', () => {
    list([seq({ enrolled_count: null })])
    expect(screen.getByText(/couldn't be counted/i)).toBeTruthy()
    expect(screen.queryByText(/0 enrolled/)).toBeNull()
  })

  it.each([['class', ClassClimateCard], ['bathroom', BathroomClimateCard]])('the %s climate card: classes, activity and AC units', async (_n, Card) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ success: false }) })))
    render(<Card locationId="l1" timezone="Europe/Dublin" glofoxConnected devices={[]} devicesUnread initialEnabled initialConfig={{}} />)
    expect(await screen.findByText(/class list could not be loaded/i)).toBeTruthy()
    expect(await screen.findByText(/recent activity could not be loaded/i)).toBeTruthy()
    expect(screen.getByText(/AC units could not be loaded/i)).toBeTruthy()
    expect(screen.queryByText(/No classes synced yet|Nothing yet|No AC units found/)).toBeNull()
  })
})

describe('a segment trigger whose segments could not be read', () => {
  it('says so and keeps the segment already picked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ success: false }) })))
    render(<SequenceSettings sequence={{ id: 's1', name: 'X', status: 'draft', trigger_type: 'segment_added', location_id: 'l1', trigger_config: { segment_id: 'seg-1' } }} justSetSecret="x" />)
    expect(await screen.findByText(/segments could not be loaded/i)).toBeTruthy()
    expect(screen.getByRole('option', { name: 'The segment already picked' }).selected).toBe(true)
  })
})
