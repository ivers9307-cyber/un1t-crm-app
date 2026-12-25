// @vitest-environment jsdom
//
// The details column: shown only where it fits, and never in two places at once.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, within, fireEvent, waitFor } from '@testing-library/react'
import ConversationThread from './ConversationThread.jsx'
import { spaceLeft } from './use-mail-layout.js'

const conversation = (over = {}) => ({
  id: 't-1', subject: 'Membership freeze', requester_name: 'Ella Sample', requester_email: 'ella@example.test',
  status: 'open', mailbox: { id: 'mb-1', label: 'Studio', address: 'studio@example.test' }, ...over,
})
const show = (props = {}) => render(
  <ConversationThread hasSelection frameSize="dock" messages={[]} conversation={conversation()} {...props} />
)
const panel = () => screen.queryByRole('complementary', { name: 'About this person' })
const wide = (matches) => { window.matchMedia = vi.fn(() => ({ matches })) }

beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: {} }) })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.matchMedia })

describe('the details column', () => {
  it('holds the contact link and the account when it fits, and the header drops them', () => {
    wide(true)
    show({ conversation: conversation({ contact: { id: 'c-1', name: 'Ella Sample', pipeline_stage_slug: 'member' } }) })
    expect(within(panel()).getByRole('link', { name: 'View contact' }).getAttribute('href')).toBe('/contacts/c-1')
    expect(within(panel()).getByText('Member')).toBeTruthy()
    expect(within(panel()).getByText('Studio')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'View contact' })).toHaveLength(1)
    expect(screen.queryByText('To Studio')).toBeNull()
  })

  it.each([['no room', false, 'dock'], ['the full-screen reader', true, 'full']])('%s: the same facts stay in the header', (_, matches, frameSize) => {
    wide(matches)
    show({ frameSize })
    expect(panel()).toBeNull()
    expect(screen.getByText('To Studio')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add to contacts' })).toBeTruthy()
  })

  it('says nothing about the account or the contact until the thread has loaded', () => {
    wide(true)
    show({ loading: true, conversation: conversation({ mailbox: undefined }) })
    expect(within(panel()).getByText('Loading…')).toBeTruthy()
    expect(within(panel()).queryByText(/No mailbox|Not linked/)).toBeNull()
    expect(within(panel()).queryByRole('button', { name: 'Add to contacts' })).toBeNull()
  })

  it('adds somebody through the same route the header uses', async () => {
    wide(true)
    show()
    expect(within(panel()).getByText('Not linked to a contact')).toBeTruthy()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Add to contacts' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/email/mail/t-1/link-contact', expect.objectContaining({ method: 'POST' })))
  })
})

describe('spaceLeft', () => {
  it('is what remains of the page scroller under the element, less the padding below it', () => {
    document.body.innerHTML = '<main><div style="padding-bottom: 24px"><p></p><section></section></div></main>'
    const main = document.querySelector('main')
    const el = document.querySelector('section')
    Object.defineProperty(main, 'clientHeight', { value: 800 })
    main.scrollTop = 30
    main.getBoundingClientRect = () => ({ top: 50 })
    el.getBoundingClientRect = () => ({ top: 170 }) // 150 down the page once the scroll is added back
    expect(spaceLeft(el)).toBe(800 - 150 - 24)
    document.body.innerHTML = ''
  })
  it('says nothing when there is no page scroller to measure', () => {
    expect(spaceLeft(document.createElement('div'))).toBeNull()
  })
})
