// @vitest-environment jsdom
//
// What the email template editor sends, and that opening one never saves it.
// The designer (Unlayer) is a stand-in.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react'
import { stubFetch, LOST } from '../../tests/helpers/fetch-log.js'
import { UNLAYER_MERGE_TAGS } from '@/lib/merge-tags'

vi.mock('next/link', () => ({ default: ({ children, ...p }) => <a {...p}>{children}</a> }))

import TemplateEditor from './TemplateEditor'

const DESIGN = { body: { rows: [1] } }
const EXPORTED = { html: '<p>drawn</p>', design: { body: { rows: [1, 2] } } }
const TEMPLATE = { id: 't1', name: 'Welcome', description: 'First week', category: 'welcome', html_content: '<p>old</p>', design_json: DESIGN }
let answer
let log
beforeEach(() => {
  answer = () => ({ success: true, template: { id: 'new-1' } })
  log = stubFetch((...a) => answer(...a))
  window.unlayer = { init: vi.fn(), loadDesign: vi.fn(), exportHtml: vi.fn((cb) => cb(EXPORTED)) }
  window.history.replaceState(null, '', '/communications/templates/email/new')
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.unlayer })

const open = async (template) => { render(<TemplateEditor template={template} locationId="loc-1" userId="u1" />); await act(async () => {}) }
const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: /save/i })) })

describe('TemplateEditor: what it sends', () => {
  it('opening loads the saved design once and neither exports nor saves', async () => {
    await open(TEMPLATE)
    expect(window.unlayer.init).toHaveBeenCalledTimes(1)
    expect(window.unlayer.init.mock.calls[0][0]).toMatchObject({ id: 'unlayer-template-editor', displayMode: 'email', mergeTags: UNLAYER_MERGE_TAGS })
    expect(document.getElementById('unlayer-template-editor')).toBeTruthy()
    expect(window.unlayer.loadDesign.mock.calls).toEqual([[DESIGN]])
    expect(window.unlayer.exportHtml).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('saves what the designer holds: one PUT', async () => {
    await open(TEMPLATE)
    fireEvent.change(screen.getByDisplayValue('Welcome'), { target: { value: 'Welcome back' } })
    fireEvent.change(screen.getByDisplayValue('First week'), { target: { value: 'Second week' } })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'event' } })
    await save()
    expect(log.writes).toEqual([['PUT', '/api/templates/t1', {
      name: 'Welcome back', description: 'Second week', category: 'event', design_json: EXPORTED.design, html_content: EXPORTED.html, location_id: 'loc-1', created_by: 'u1',
    }]])
  })

  it('a new one: POST with a stand-in name, then its own address, then PUT', async () => {
    await open(null)
    await save()
    await save()
    expect(log.writes.map(([m, u, b]) => [m, u, b.name, b.category])).toEqual([
      ['POST', '/api/templates', 'Untitled Template', 'general'], ['PUT', '/api/templates/new-1', 'Untitled Template', 'general'],
    ])
    expect(window.location.pathname).toBe('/communications/templates/email/new-1')
  })

  it('going to the code keeps the drawn page, and saving then sends the code and that design', async () => {
    await open(TEMPLATE)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /HTML/ })) })
    const area = document.querySelector('textarea')
    expect(area.value).toBe(EXPORTED.html)
    fireEvent.change(area, { target: { value: '<p>typed</p>' } })
    await save()
    expect(window.unlayer.exportHtml).toHaveBeenCalledTimes(1)
    expect(log.writes[0][2]).toMatchObject({ html_content: '<p>typed</p>', design_json: EXPORTED.design })
  })

  it.each([['a refusal', () => ({ status: 500, json: { success: false, error: 'No answer' } }), /No answer/], ['a lost connection', () => LOST, /Failed to fetch/]])(
    '%s is shown and keeps everything typed', async (_l, a, words) => {
      answer = a
      await open({ ...TEMPLATE, design_json: null })
      fireEvent.change(document.querySelector('textarea'), { target: { value: '<p>mine</p>' } })
      fireEvent.change(screen.getByDisplayValue('Welcome'), { target: { value: 'Mine' } })
      await save()
      await waitFor(() => expect(screen.getByText(words)).toBeTruthy())
      expect(document.querySelector('textarea').value).toBe('<p>mine</p>')
      expect(screen.getByDisplayValue('Mine')).toBeTruthy()
      expect(screen.getByRole('button', { name: /save/i }).disabled).toBe(false)
    })

  it('says so when the visual editor does not load, and saving then sends the stored design back unchanged', async () => {
    delete window.unlayer
    await open(TEMPLATE)
    act(() => { document.querySelector('script[src*="unlayer"]').onerror() })
    expect(screen.getByRole('alert').textContent).toMatch(/visual editor could not be loaded/)
    await save()
    expect(log.writes[0][2]).toMatchObject({ design_json: DESIGN, html_content: '<p>old</p>' })
  })
})
