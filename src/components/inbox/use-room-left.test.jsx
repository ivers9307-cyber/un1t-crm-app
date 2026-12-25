// @vitest-environment jsdom
// The inbox is as tall as the room really left in the page, so <main> never
// scrolls. jsdom has no layout, so the sizes here are given by hand.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import { useRoomLeft } from './use-room-left'

function Pane() {
  const [ref, height] = useRoomLeft()
  return <div ref={ref} data-testid="pane" style={{ marginBottom: '-24px' }}>{height === null ? 'not measured' : height}</div>
}
function layout({ main, header }) {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function () { return this.tagName === 'MAIN' ? main : 0 })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () { return { top: this.dataset.testid === 'pane' ? 50 + header : 50 } })
}
const page = <main><div style={{ paddingBottom: '24px' }}><header /><Pane /></div></main>

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('useRoomLeft', () => {
  it('is the page area less whatever is above, however tall that is', () => {
    layout({ main: 740, header: 179 })
    render(page)
    // The pane's negative margin cancels the padding under it.
    expect(screen.getByTestId('pane').textContent).toBe('561')
  })
  it('never crushes the thread on a very short screen', () => {
    layout({ main: 300, header: 179 })
    render(page)
    expect(screen.getByTestId('pane').textContent).toBe('320')
  })
  it('leaves the height alone outside the app shell', () => {
    render(<Pane />)
    expect(screen.getByTestId('pane').textContent).toBe('not measured')
  })
})
