// @vitest-environment jsdom
// MCPWRITES.2 — a template with HTML and no saved design (written by an agent
// or in the Code tab) opens in code mode with its HTML, and saving it sends
// that HTML back. It used to open a blank visual canvas whose save wiped the
// body.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ children, ...p }) => <a {...p}>{children}</a> }))

import TemplateEditor from './TemplateEditor'

const HTML = '<p>Written by an agent</p>'
const TEMPLATE = { id: 't1', name: 'Welcome', description: '', category: 'general', html_content: HTML, design_json: null }

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ success: true, template: { id: 't1' } }) })))
})

describe('TemplateEditor', () => {
  it('opens a design-less template in code mode showing its HTML', () => {
    render(<TemplateEditor template={TEMPLATE} locationId="loc-1" userId="u1" />)
    const area = document.querySelector('textarea')
    expect(area).not.toBeNull()
    expect(area.value).toBe(HTML)
  })

  it('saving it keeps the body', async () => {
    render(<TemplateEditor template={TEMPLATE} locationId="loc-1" userId="u1" />)
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    const body = JSON.parse(fetch.mock.calls[0][1].body)
    expect(body.html_content).toBe(HTML)
    expect(body.design_json).toBeNull()
  })

  it('still opens a designed template in the visual editor', () => {
    render(<TemplateEditor template={{ ...TEMPLATE, design_json: { body: {} } }} locationId="loc-1" userId="u1" />)
    expect(document.querySelector('textarea')).toBeNull()
  })
})
