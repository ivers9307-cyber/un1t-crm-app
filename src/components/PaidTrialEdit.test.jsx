// @vitest-environment jsdom
//
// Final-review F2 / M6 — the paid_trial block editor: a un1t.online studio
// edits the new-account email (subject + message); a Glofox studio does not
// see it. Every studio reads the hint to re-check the product's words. The
// editor is the page half only (PAGES.1): the plan, product, price and labels
// are each studio row's (StudioOfferRow).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => ({}) }))

import { PaidTrialEdit } from './LandingPageSettingsForm'
import { newBlockOfType } from '@/lib/landing-page-blocks'
import { PAID_TRIAL_ACCOUNT_EMAIL_DEFAULT, PAID_TRIAL_REVIEW_BODY, PAID_TRIAL_REFUNDED_BODY } from '@/lib/paid-trial'

beforeEach(() => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: { paid_products: [] }, memberships: [] }) }))
})
afterEach(() => cleanup())

describe('PaidTrialEdit', () => {
  it('a un1t.online studio edits the new-account email; the edit reaches the block', () => {
    const onUpdate = vi.fn()
    render(<PaidTrialEdit block={newBlockOfType('paid_trial')} onUpdate={onUpdate} membershipSource="un1t_online" />)
    expect(screen.getByText('New account email — subject')).toBeTruthy()
    expect(screen.getByText('New account email — message')).toBeTruthy()
    const subject = screen.getByDisplayValue(PAID_TRIAL_ACCOUNT_EMAIL_DEFAULT.account_email_subject)
    fireEvent.change(subject, { target: { value: 'Your {product_name}' } })
    expect(onUpdate).toHaveBeenCalledWith({ account_email_subject: 'Your {product_name}' })
    const body = screen.getByDisplayValue(PAID_TRIAL_ACCOUNT_EMAIL_DEFAULT.account_email_body)
    fireEvent.change(body, { target: { value: 'Hi {first_name}' } })
    expect(onUpdate).toHaveBeenCalledWith({ account_email_body: 'Hi {first_name}' })
  })

  // TRIALHAND.1 — customer wording is the operator's to edit.
  it('every studio edits the "could not be added" and "refunded" messages, and the edits reach the block', () => {
    const onUpdate = vi.fn()
    render(<PaidTrialEdit block={newBlockOfType('paid_trial')} onUpdate={onUpdate} membershipSource="glofox" />)
    expect(screen.getByText('Could not be added — message')).toBeTruthy()
    expect(screen.getByText('Refunded — message')).toBeTruthy()
    fireEvent.change(screen.getByDisplayValue(PAID_TRIAL_REVIEW_BODY), { target: { value: 'We will ring you today.' } })
    expect(onUpdate).toHaveBeenCalledWith({ review_body: 'We will ring you today.' })
    fireEvent.change(screen.getByDisplayValue(PAID_TRIAL_REFUNDED_BODY), { target: { value: 'Refunded.' } })
    expect(onUpdate).toHaveBeenCalledWith({ refunded_body: 'Refunded.' })
  })

  it('a block saved before those messages existed shows the words in use as the placeholder', () => {
    const { review_body: _r, refunded_body: _f, ...older } = newBlockOfType('paid_trial')
    render(<PaidTrialEdit block={older} onUpdate={vi.fn()} membershipSource="un1t_online" />)
    expect(screen.getByPlaceholderText(PAID_TRIAL_REVIEW_BODY).value).toBe('')
    expect(screen.getByPlaceholderText(PAID_TRIAL_REFUNDED_BODY).value).toBe('')
  })

  it('a Glofox studio does not see the un1t.online account email', () => {
    render(<PaidTrialEdit block={newBlockOfType('paid_trial')} onUpdate={vi.fn()} membershipSource="glofox" />)
    expect(screen.queryByText('New account email — subject')).toBeNull()
  })

  it("shows the hint to check the product's words above the heading", () => {
    render(<PaidTrialEdit block={newBlockOfType('paid_trial')} onUpdate={vi.fn()} membershipSource="un1t_online" />)
    const hint = screen.getByText("Check the heading, button and paid messages name this studio's product.")
    const heading = screen.getByText('Heading')
    expect(hint.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows no plan picker, price, product or studio label, and loads no catalogue', () => {
    render(<PaidTrialEdit block={newBlockOfType('paid_trial')} onUpdate={vi.fn()} membershipSource="glofox" />)
    expect(screen.queryByText('Glofox product granted after payment')).toBeNull()
    expect(screen.queryByText('un1t.online product')).toBeNull()
    expect(screen.queryByText('Price (€)')).toBeNull()
    expect(screen.queryByText('Product name')).toBeNull()
    expect(screen.queryByText('Trial length (days)')).toBeNull()
    expect(screen.queryByText('Studio label on /trial')).toBeNull()
    expect(screen.queryByRole('note')).toBeNull()
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(screen.getByText('Heading')).toBeTruthy()
    expect(screen.getByText('Button label')).toBeTruthy()
  })
})
