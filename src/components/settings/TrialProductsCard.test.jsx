// @vitest-environment jsdom
//
// TRIALPRODUCTS.2 — the Trial products card (Settings → Locations → Details).
//
//   - a grouped checklist: a Glofox membership with its plans beneath it;
//     ticking the membership means "all plans" and locks its plan rows
//   - a Days box per ticked row, with the platform's own length when known
//   - a saved entry the platform no longer has reads "No longer on the
//     platform" and can be removed (Review Focus 5)
//   - read-only for someone the route would refuse (can_edit false)
//   - every button states its type

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import TrialProductsCard from './TrialProductsCard.jsx'

const LOC_ID = 'a0000000-0000-4000-8000-000000000001'
const URL = `/api/locations/${LOC_ID}/trial-products`

const GLOFOX_OPTIONS = [
  { product_id: 'm-trial', plan_code: null, name: 'The Trial', detail: 'All plans', platform_days: null },
  { product_id: 'm-trial', plan_code: '17', name: 'The Trial: Two weeks', detail: '€39', platform_days: 14 },
  { product_id: 'm-trial', plan_code: '18', name: 'The Trial: One month', detail: '€59', platform_days: null },
  { product_id: 'm-member', plan_code: null, name: 'Membership', detail: 'All plans', platform_days: null },
]
const UN1T_OPTIONS = [
  { product_id: 'p-trial', plan_code: null, name: 'Starter trial', detail: 'one time · €39', platform_days: 30 },
]

const answer = (data) => Promise.resolve({ json: () => Promise.resolve({ success: true, data }) })
const refuse = (error) => Promise.resolve({ json: () => Promise.resolve({ success: false, error }) })
const glofox = (over = {}) => ({ platform: 'glofox', products: [], options: GLOFOX_OPTIONS, can_edit: true, ...over })

async function mount(data) {
  global.fetch = vi.fn(() => answer(data))
  const view = render(<TrialProductsCard locationId={LOC_ID} />)
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  return view
}
const box = (name) => screen.getByRole('checkbox', { name })
const putBody = () => {
  const call = global.fetch.mock.calls.find(([, init]) => init?.method === 'PUT')
  return call ? JSON.parse(call[1].body) : null
}

beforeEach(() => { global.fetch = vi.fn() })
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  delete global.fetch
})

describe('TrialProductsCard', () => {
  it('shows the heading, the helper and the landing page note, and loads from the route', async () => {
    await mount(glofox())
    expect(global.fetch).toHaveBeenCalledWith(URL)
    expect(screen.getByRole('heading', { name: 'Trial products' })).toBeTruthy()
    expect(screen.getByText('Tick the products that are trials at this studio. Anyone who buys one is flagged on the morning sales brief while the trial lasts, however it was sold.')).toBeTruthy()
    expect(screen.getByText('Trials sold through a trial landing page count without being ticked.')).toBeTruthy()
  })

  it('lists a membership with its plans beneath it, nothing ticked, no Days box', async () => {
    await mount(glofox())
    expect(screen.getAllByRole('checkbox').map((c) => c.checked)).toEqual([false, false, false, false])
    expect(box(/^The Trial\s*All plans$/)).toBeTruthy()
    expect(box(/^The Trial: Two weeks/)).toBeTruthy()
    expect(box(/^Membership/)).toBeTruthy()
    expect(screen.queryByLabelText('Days')).toBeNull()
  })

  it('a ticked plan gets a Days box with the hint and the platform length when it has one', async () => {
    await mount(glofox())
    fireEvent.click(box(/^The Trial: Two weeks/))
    expect(screen.getByLabelText('Days').value).toBe('')
    expect(screen.getByText("Leave empty to use the platform's own expiry")).toBeTruthy()
    expect(screen.getByText('Platform: 14 days')).toBeTruthy()
    fireEvent.click(box(/^The Trial: One month/))
    expect(screen.getAllByLabelText('Days')).toHaveLength(2)
    expect(screen.getAllByText(/^Platform: /)).toHaveLength(1)
  })

  // A plan with no length and no Days has no end the brief can read.
  describe('the no-length warning', () => {
    const WARNING = 'No length on the platform: type the days, or the end date will read unknown.'

    it('a ticked row with no platform length and an empty Days box shows it, in the warning style', async () => {
      await mount(glofox())
      fireEvent.click(box(/^The Trial: One month/))
      const warning = screen.getByText(WARNING)
      expect(warning.className).toContain('text-tone-apricot-ink')
    })

    it('typing the days clears it, and emptying the box brings it back', async () => {
      await mount(glofox())
      fireEvent.click(box(/^The Trial: One month/))
      fireEvent.change(screen.getByLabelText('Days'), { target: { value: '30' } })
      expect(screen.queryByText(WARNING)).toBeNull()
      fireEvent.change(screen.getByLabelText('Days'), { target: { value: '  ' } })
      expect(screen.getByText(WARNING)).toBeTruthy()
    })

    it('a row with a platform length never shows it; an unticked row and a plan covered by its membership do not either', async () => {
      await mount(glofox())
      expect(screen.queryByText(WARNING)).toBeNull()
      fireEvent.click(box(/^The Trial: Two weeks/))
      expect(screen.queryByText(WARNING)).toBeNull()
      // The membership as a whole has no single length: one warning, on its own row only.
      fireEvent.click(box(/^The Trial\s*All plans$/))
      expect(screen.getAllByText(WARNING)).toHaveLength(1)
    })

    it('a saved entry with no length and no days shows it on load; one saved with days does not', async () => {
      const saved = (days) => glofox({ products: [{ platform: 'glofox', product_id: 'm-trial', plan_code: '18', days }] })
      await mount(saved(null))
      expect(screen.getByText(WARNING)).toBeTruthy()
      cleanup()
      await mount(saved(30))
      expect(screen.queryByText(WARNING)).toBeNull()
    })
  })

  it('ticking the membership means all plans: its plan rows lock and their own ticks go', async () => {
    await mount(glofox())
    fireEvent.click(box(/^The Trial: Two weeks/))
    fireEvent.click(box(/^The Trial\s*All plans$/))
    const plan = box(/^The Trial: Two weeks/)
    expect(plan.disabled).toBe(true)
    expect(plan.checked).toBe(true)
    expect(box(/^The Trial: One month/).disabled).toBe(true)
    expect(box(/^Membership/).disabled).toBe(false)
    expect(screen.getAllByLabelText('Days')).toHaveLength(1)

    global.fetch.mockImplementation((url, init) => answer(glofox({ products: JSON.parse(init.body).products })))
    fireEvent.click(screen.getByRole('button', { name: 'Save trial products' }))
    await waitFor(() => expect(screen.getByText('Saved.')).toBeTruthy())
    expect(putBody()).toEqual({ products: [{ platform: 'glofox', product_id: 'm-trial', plan_code: null, days: null }] })

    // Unticking the membership frees the plan rows again.
    fireEvent.click(box(/^The Trial\s*All plans$/))
    expect(box(/^The Trial: Two weeks/).disabled).toBe(false)
    expect(box(/^The Trial: Two weeks/).checked).toBe(false)
  })

  it('saves the ticked rows with their days, by PUT, and says Saved.', async () => {
    await mount(glofox({ products: [{ platform: 'glofox', product_id: 'm-trial', plan_code: '17', days: 10 }] }))
    expect(box(/^The Trial: Two weeks/).checked).toBe(true)
    expect(screen.getByLabelText('Days').value).toBe('10')
    const save = screen.getByRole('button', { name: 'Save trial products' })
    expect(save.disabled).toBe(true)                       // nothing changed yet

    fireEvent.change(screen.getByLabelText('Days'), { target: { value: '21' } })
    expect(save.disabled).toBe(false)
    global.fetch.mockImplementation((url, init) => answer(glofox({ products: JSON.parse(init.body).products })))
    fireEvent.click(save)
    await waitFor(() => expect(screen.getByText('Saved.')).toBeTruthy())
    const put = global.fetch.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(put[0]).toBe(URL)
    expect(putBody()).toEqual({ products: [{ platform: 'glofox', product_id: 'm-trial', plan_code: '17', days: 21 }] })
    expect(screen.getByRole('button', { name: 'Save trial products' }).disabled).toBe(true)
  })

  it('refuses days that are not a whole number from 1 to 365 before sending', async () => {
    await mount(glofox())
    fireEvent.click(box(/^Membership/))
    const save = screen.getByRole('button', { name: 'Save trial products' })
    for (const bad of ['0', '366', '1.5']) {
      fireEvent.change(screen.getByLabelText('Days'), { target: { value: bad } })
      expect(save.disabled).toBe(true)
      expect(screen.getByRole('alert').textContent).toMatch(/whole number from 1 to 365/)
    }
    fireEvent.change(screen.getByLabelText('Days'), { target: { value: '365' } })
    expect(save.disabled).toBe(false)
  })

  it('un1t.online: one row per product, with its platform length', async () => {
    await mount({ platform: 'un1t_online', products: [{ platform: 'un1t_online', product_id: 'p-trial', plan_code: null, days: null }], options: UN1T_OPTIONS, can_edit: true })
    expect(box(/^Starter trial/).checked).toBe(true)
    expect(screen.getByText('Platform: 30 days')).toBeTruthy()
  })

  it('a saved entry the platform no longer has reads "No longer on the platform" and can be removed (Review Focus 5)', async () => {
    await mount(glofox({ products: [
      { platform: 'glofox', product_id: 'm-gone', plan_code: null, days: 7 },
      { platform: 'glofox', product_id: 'm-trial', plan_code: '99', days: null },
      { platform: 'glofox', product_id: 'm-member', plan_code: null, days: null },
    ] }))
    expect(screen.getAllByText('No longer on the platform')).toHaveLength(2)
    expect(screen.getByText('m-gone')).toBeTruthy()
    expect(screen.getByText('m-trial (plan 99)')).toBeTruthy()
    expect(box(/^Membership/).checked).toBe(true)

    const row = screen.getByText('m-gone').closest('li')
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }))
    expect(screen.queryByText('m-gone')).toBeNull()
    expect(screen.getAllByText('No longer on the platform')).toHaveLength(1)

    global.fetch.mockImplementation((url, init) => answer(glofox({ products: JSON.parse(init.body).products })))
    fireEvent.click(screen.getByRole('button', { name: 'Save trial products' }))
    await waitFor(() => expect(screen.getByText('Saved.')).toBeTruthy())
    // The other stale entry was left alone, so it is still sent.
    expect(putBody()).toEqual({ products: [
      { platform: 'glofox', product_id: 'm-trial', plan_code: '99', days: null },
      { platform: 'glofox', product_id: 'm-member', plan_code: null, days: null },
    ] })
  })

  it('an empty catalogue says so; a studio with no platform says that instead', async () => {
    await mount(glofox({ options: [] }))
    expect(screen.getByText('No products found for this studio yet.')).toBeTruthy()
    expect(screen.queryByText('This studio has no membership platform connected.')).toBeNull()
    cleanup()
    await mount({ platform: null, products: [], options: [], can_edit: true })
    expect(screen.getByText('This studio has no membership platform connected.')).toBeTruthy()
    expect(screen.queryByText('No products found for this studio yet.')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('is read-only without can_edit: locked boxes, no Save, no Remove', async () => {
    await mount(glofox({
      can_edit: false,
      products: [
        { platform: 'glofox', product_id: 'm-trial', plan_code: '17', days: 10 },
        { platform: 'glofox', product_id: 'm-gone', plan_code: null, days: null },
      ],
    }))
    expect(screen.getAllByRole('checkbox').every((c) => c.disabled)).toBe(true)
    expect(screen.getByLabelText('Days').disabled).toBe(true)
    expect(screen.getByText('No longer on the platform')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it("shows the route's refusal and keeps what was ticked", async () => {
    await mount(glofox())
    fireEvent.click(box(/^Membership/))
    global.fetch.mockImplementation(() => refuse("Those are not this studio's products."))
    fireEvent.click(screen.getByRole('button', { name: 'Save trial products' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch("Those are not this studio's products."))
    expect(box(/^Membership/).checked).toBe(true)
    expect(screen.queryByText('Saved.')).toBeNull()
  })

  it('says so when the list cannot be loaded', async () => {
    global.fetch = vi.fn(() => refuse('Could not read the studio settings. Try again.'))
    render(<TrialProductsCard locationId={LOC_ID} />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch('Could not read the studio settings. Try again.'))
    // Nothing to tick and nothing to save: the one button reads it again.
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Try again'])
  })

  it('every button states its type', async () => {
    const { container } = await mount(glofox({ products: [{ platform: 'glofox', product_id: 'm-gone', plan_code: null, days: null }] }))
    const buttons = Array.from(container.querySelectorAll('button'))
    expect(buttons.map((b) => b.textContent.trim()).sort()).toEqual(['Remove', 'Save trial products'])
    expect(buttons.every((b) => b.getAttribute('type') === 'button')).toBe(true)
  })
})
