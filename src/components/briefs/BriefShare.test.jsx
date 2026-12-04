// @vitest-environment jsdom
//
// BRIEFSHARE.1 — the share button under a report brief on /briefs/[id].
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import BriefShare from './BriefShare'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const TEXT = '*Weekly business brief*\nTest Studio\n\n183 active members, up 3'

describe('BriefShare', () => {
  it('links to WhatsApp\'s own share link with the text, in a new tab, naming no recipient', () => {
    render(<BriefShare text={TEXT} />)
    const link = screen.getByRole('link', { name: 'Share to WhatsApp' })
    const url = new URL(link.getAttribute('href'))
    expect(url.origin + url.pathname).toBe('https://wa.me/')
    expect(url.searchParams.get('text')).toBe(TEXT)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(screen.getByText('Numbers only, no names. You choose the chat.')).toBeTruthy()
  })

  it('copies the same text and says so', async () => {
    const writeText = vi.fn().mockResolvedValue()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    render(<BriefShare text={TEXT} />)
    const button = screen.getByRole('button', { name: 'Copy text' })
    expect(button.getAttribute('type')).toBe('button')
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Copied.'))
    expect(writeText).toHaveBeenCalledWith(TEXT)
  })

  it('says so when the browser refuses the copy', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    render(<BriefShare text={TEXT} />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy text' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Could not copy/))
  })

  it('renders nothing with no text', () => {
    const { container } = render(<BriefShare text="" />)
    expect(container.innerHTML).toBe('')
  })
})
