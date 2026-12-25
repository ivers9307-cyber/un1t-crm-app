// @vitest-environment jsdom
//
// LOOK: what the front page editor sends. Written against the form before it
// was restyled, so the new look is held to the same requests.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import ChooserEditorForm from './ChooserEditorForm.jsx'

const TILES = [
  { location_id: 'a', name: 'Studio A', public_path: 'studio-a', chooser_label: 'City', chooser_cta_text: null, chooser_image_url: null, publish_state: 'live' },
  { location_id: 'b', name: 'Studio B', public_path: 'studio-b', chooser_label: null, chooser_cta_text: 'Go in', chooser_image_url: 'https://cdn.example.test/b.jpg', publish_state: null },
]
const CHOOSER = { headline: 'Choose', intro: null, tile_order: ['studio-b', 'studio-a'] }

let sent, answer
beforeEach(() => {
  sent = []
  answer = { success: true, data: {} }
  global.fetch = vi.fn(async (url, init) => {
    sent.push({ method: init.method, url, body: typeof init.body === 'string' ? JSON.parse(init.body) : Object.fromEntries(init.body.entries()) })
    return { ok: answer.success, status: answer.success ? 200 : 500, json: async () => answer }
  })
})
afterEach(() => { cleanup(); delete global.fetch })
const press = (el) => act(async () => { fireEvent.click(el) })
const open = () => render(<ChooserEditorForm initialChooser={CHOOSER} initialTiles={TILES} />)
const save = () => press(screen.getByRole('button', { name: 'Save front page' }))

describe('ChooserEditorForm: what it sends', () => {
  it('opening it sends nothing', () => { open(); expect(sent).toEqual([]) })

  it('Save sends the words, the order and each tile once', async () => {
    const { container } = open()
    await save()
    expect(sent).toEqual([{ method: 'PUT', url: '/api/chooser-settings', body: {
      headline: 'Choose', intro: null, tile_order: ['studio-b', 'studio-a'],
      tiles: [
        { location_id: 'b', public_path: 'studio-b', chooser_label: null, chooser_cta_text: 'Go in', publish_state: 'hidden' },
        { location_id: 'a', public_path: 'studio-a', chooser_label: 'City', chooser_cta_text: null, publish_state: 'live' },
      ],
    } }])
    expect(container.textContent).toMatch(/Saved \d/)
  })

  it('edits, a new order and a new visibility go out with Save only', async () => {
    open()
    fireEvent.change(screen.getByDisplayValue('Choose'), { target: { value: ' Pick one ' } })
    fireEvent.change(screen.getByDisplayValue('City'), { target: { value: 'Town' } })
    await press(screen.getAllByTitle('Move down / right')[0])
    await press(screen.getAllByRole('button', { name: 'Coming soon' })[0])
    expect(sent).toEqual([])
    await save()
    expect(sent[0].body).toMatchObject({ headline: 'Pick one', tile_order: ['studio-a', 'studio-b'] })
    expect(sent[0].body.tiles[0]).toMatchObject({ location_id: 'a', chooser_label: 'Town', publish_state: 'coming_soon' })
  })

  it('a refused save says why and keeps the words', async () => {
    answer = { success: false, error: 'Nothing was saved.' }
    open()
    fireEvent.change(screen.getByDisplayValue('Choose'), { target: { value: 'Pick one' } })
    await save()
    expect(screen.getByText('Nothing was saved.')).toBeTruthy()
    expect(screen.getByDisplayValue('Pick one')).toBeTruthy()
  })

  it('a cover uploads at once, for its own studio, and shows', async () => {
    answer = { success: true, data: { url: 'https://cdn.example.test/new.jpg' } }
    const { container } = open()
    const file = new File(['x'], 'cover.png', { type: 'image/png' })
    await act(async () => { fireEvent.change(container.querySelectorAll('input[type=file]')[1], { target: { files: [file] } }) })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: 'POST', url: '/api/chooser-settings/tile-image', body: { location_id: 'a' } })
    expect(sent[0].body.file.name).toBe('cover.png')
    expect(container.querySelector('img[src="https://cdn.example.test/new.jpg"]')).toBeTruthy()
  })
})
