// @vitest-environment jsdom
//
// PERF.9: a widget block added in the editor suspends while its chunk loads
// (components/landing-page/lazy.jsx; the visitor wrappers have no boundary of
// their own). That must not blank the blocks already in the preview.
// Under vitest `next/dynamic` does not suspend, so React.lazy stands in for it.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import { Suspense } from 'react'

vi.mock('./BlockRenderers', async () => {
  const { lazy } = await import('react')
  const NeverLoads = lazy(() => new Promise(() => {}))
  return {
    default: ({ block }) => (block.type === 'booking' ? <NeverLoads /> : <p>block {block.id}</p>),
    SiteHeader: () => <p>header</p>,
    SiteFooter: () => <p>footer</p>,
  }
})

import EditModeOverlay from './EditModeOverlay.jsx'

const hero = { id: 'h', type: 'hero' }
const gallery = { id: 'g', type: 'gallery' }
const hidden = (el) => Boolean(el.closest('[style*="display: none"]'))

afterEach(() => cleanup())

describe('EditModeOverlay while a widget block is loading', () => {
  it('keeps the other blocks and the chrome on screen', async () => {
    // The outer boundary is the one the ssr: false wrapper puts round the overlay.
    render(<Suspense fallback={null}><EditModeOverlay initialBlocks={[hero, gallery]} /></Suspense>)
    expect(hidden(screen.getByText('block h'))).toBe(false)

    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: window.location.origin,
        data: { namespace: 'lp-editor', type: 'state', blocks: [hero, { id: 'b', type: 'booking' }, gallery] },
      }))
    })

    for (const text of ['header', 'block h', 'block g', 'footer']) {
      expect(hidden(screen.getByText(text))).toBe(false)
    }
    // And the booking block is in the list (its frame and toolbar), still loading.
    expect(screen.getByTitle('Delete Booking form')).toBeTruthy()
  })
})
