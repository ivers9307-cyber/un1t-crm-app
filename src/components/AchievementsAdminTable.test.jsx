// @vitest-environment jsdom
//
// LOOK.4.9: what the achievements table sends, and that deleting a rule or
// granting it to everyone asks first.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { ToastProvider } from '@/components/ui'
import { answerAsk } from './answer-ask.test-helper.js'
import AchievementsAdminTable from './AchievementsAdminTable.jsx'

const R = (id, name, x = {}) => ({ id, name, slug: name.toLowerCase(), category: 'milestone', rule_type: 'first_event', rule_config: { event: 'session' }, tier: 1, sort_order: 1, is_active: true, earned_count: 0, ...x })
const RULES = [R('a1', 'First', { earned_count: 3, sort_order: 1 }), R('a2', 'Second', { sort_order: 2, is_active: false })]
let calls
beforeEach(() => {
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (!init) return { json: async () => ({ ok: true, rules: RULES }) }
    calls.push([url.replace('/api/admin/achievements', ''), init.method, init.body ? JSON.parse(init.body) : null])
    return { json: async () => ({ ok: true, rule: {}, granted: 4, candidates_total: 9, already_earned: 5 }) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const open = () => render(<ToastProvider><AchievementsAdminTable initialRules={RULES} eventTypes={[]} locations={[]} /></ToastProvider>)
const press = (title, i = 0) => fireEvent.click(screen.getAllByTitle(title)[i])

describe('AchievementsAdminTable', () => {
  it('a count that could not be read is not known, never 0, and Delete says so', () => {
    render(<ToastProvider><AchievementsAdminTable initialRules={[{ ...RULES[0], earned_count: null }]} eventTypes={[]} locations={[]} /></ToastProvider>)
    expect(screen.getByText('Earned: not known')).toBeTruthy()
    press('Delete')
    expect(answerAsk(false)).toMatch(/could not be read\. Anyone who does will lose it\./)
    expect(calls).toEqual([])
  })
  it('Delete says who loses the badge, then DELETEs; No sends nothing', async () => {
    open()
    press('Delete')
    expect(answerAsk(false)).toBe('Delete "first"? This will remove 3 earned achievements from members. They\'ll lose this badge.')
    expect(calls).toEqual([])
    press('Delete')
    answerAsk(true)
    await waitFor(() => expect(screen.queryByText('First')).toBeNull())
    expect(calls).toEqual([['/a1', 'DELETE', null]])
  })
  it('Backfill asks, grants, and says how many got it', async () => {
    open()
    press('Backfill against all members')
    expect(answerAsk(false)).toMatch(/^Backfill "first" against all members\? This grants the achievement retroactively/)
    expect(calls).toEqual([])
    press('Backfill against all members')
    answerAsk(true)
    await screen.findByText('Backfill complete: granted 4 of 9 candidates (skipped 5 who already had it).')
    expect(calls).toEqual([['/a1/backfill', 'POST', null]])
  })
  it('the switch and the arrows patch without asking', async () => {
    open()
    press('Deactivate')
    await waitFor(() => expect(calls).toEqual([['/a1', 'PATCH', { is_active: false }]]))
    press('Move down')
    await waitFor(() => expect(calls.slice(1)).toEqual([['/a1', 'PATCH', { sort_order: 2 }], ['/a2', 'PATCH', { sort_order: 1 }]]))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('an edit never sends the slug or the rule type', async () => {
    open()
    press('Edit')
    fireEvent.change(screen.getByDisplayValue('First'), { target: { value: 'First class' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual(['/a1', 'PATCH', { name: 'First class', description: '', icon: '', category: 'milestone', family: '', tier: 1, rule_config: { event: 'session' }, is_active: true, sort_order: 1 }])
  })
  it('New rule posts the whole form', async () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'New rule' }))
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Ten' } })
    fireEvent.change(screen.getByLabelText(/^Slug/), { target: { value: 'ten' } })
    fireEvent.change(screen.getByLabelText(/^Rule type/), { target: { value: 'streak' } })
    fireEvent.change(screen.getByLabelText(/^Days required/), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject(['', 'POST', { name: 'Ten', slug: 'ten', rule_type: 'streak', rule_config: { days: 10 } }])
  })
})
