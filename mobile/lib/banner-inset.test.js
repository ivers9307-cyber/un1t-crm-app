import { describe, it, expect } from 'vitest'
import { withBanner, topInset } from './banner-inset'

describe('banners and the space under the status bar', () => {
  it('counts each banner once and forgets one that goes', () => {
    let shown = withBanner([], 'viewing-as', true)
    shown = withBanner(shown, 'viewing-as', true)
    shown = withBanner(shown, 'contracts', true)
    expect(shown).toEqual(['viewing-as', 'contracts'])
    expect(withBanner(shown, 'viewing-as', false)).toEqual(['contracts'])
  })
  it('answers the same list when nothing changed, so nothing draws again', () => {
    const none = []
    expect(withBanner(none, 'contracts', false)).toBe(none)
    const one = ['contracts']
    expect(withBanner(one, 'contracts', true)).toBe(one)
  })
  it('a header adds the space only when no banner has', () => {
    expect(topInset(59, [])).toBe(59)
    expect(topInset(59, ['contracts'])).toBe(0)
  })
})
