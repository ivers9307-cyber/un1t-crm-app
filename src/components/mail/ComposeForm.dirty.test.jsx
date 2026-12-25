// @vitest-environment jsdom
//
// TICKET-COMPOSE-DISCARD.1 — a typed email must not vanish on a stray Esc.
//
// The bug (2026-08-08 audit): the compose modal used the ui Modal's defaults,
// which close on Esc, backdrop click and the X — silently discarding a
// fully-typed email. The component's own header says "A FAILED SEND MUST NOT
// COST THEM THE DRAFT"; an accidental keypress was costing them the same
// draft. Dismissing a DIRTY compose now asks first (an in-app question, the repo
// idiom — ExpensesManager.jsx). A pristine one still closes silently: asking
// "discard this email?" about an empty form is noise.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'
import ComposeForm from './ComposeForm.jsx'

const MAILBOX = { id: 'mb-1', label: 'Front desk', address: 'hello@example.com', is_default: true }
const noop = () => {}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const question = () => screen.queryByRole('dialog', { name: 'Discard this email?' })

function compose(onClose) {
  return <ComposeForm mailboxes={[MAILBOX]} onClose={onClose} onSent={noop} />
}

describe('ComposeForm — dismissing a dirty draft asks first', () => {
  it('Esc on the question itself goes back to the draft', () => {
    const onClose = vi.fn()
    render(compose(onClose))
    fireEvent.change(screen.getByPlaceholderText('What this is about'), { target: { value: 'Small group training' } })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(question()).toBeTruthy()
    fireEvent.keyDown(question(), { key: 'Escape' })
    expect(question()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('What this is about').value).toBe('Small group training')
  })

  it('closes a pristine compose on Esc without asking', () => {
    const onClose = vi.fn()
    render(compose(onClose))

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(question()).toBeNull()
  })

  it('keeps the draft when Esc is pressed and the operator declines', () => {
    const onClose = vi.fn()
    render(compose(onClose))

    fireEvent.change(screen.getByPlaceholderText('Write the email…'), {
      target: { value: 'Hi — following up on your enquiry about small group training.' },
    })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(question()).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep writing' }))

    expect(question()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    // The draft is still on screen, untouched.
    expect(screen.getByPlaceholderText('Write the email…').value).toContain('small group training')
  })

  it('discards when the operator confirms', () => {
    const onClose = vi.fn()
    render(compose(onClose))

    fireEvent.change(screen.getByPlaceholderText('What this is about'), {
      target: { value: 'Small group training' },
    })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard email' }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('guards the Cancel button by the same rule', () => {
    const onClose = vi.fn()
    render(compose(onClose))

    fireEvent.change(screen.getByPlaceholderText('What this is about'), {
      target: { value: 'Small group training' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(question()).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })
})
