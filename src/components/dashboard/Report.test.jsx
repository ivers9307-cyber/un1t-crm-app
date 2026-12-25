// The dashboard's shared report parts: an unknown figure is never a zero.
import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Figure, Section, Row } from './Report'

const html = (el) => renderToStaticMarkup(el)

describe('Figure', () => {
  it('shows a real zero', () => {
    expect(html(<Figure label="Bookings" value={0} />)).toContain('>0<')
  })
  it.each([null, undefined, ''])('a value of %s reads "Not known"', (value) => {
    const out = html(<Figure label="Bookings" value={value} hint="Figure unavailable" />)
    expect(out).toContain('Not known')
    expect(out).toContain('Figure unavailable')
    expect(out).not.toMatch(/>€?0</)
  })
  it('a value in words goes under the label, with no figure beside it', () => {
    const out = html(<Figure label="In arrears" value="amount not available from un1t.online" hint="3 members" />)
    expect(out).toContain('Not known')
    expect(out).toContain('amount not available from un1t.online')
    expect(out).toContain('3 members')
  })
  it('links only when it has a page', () => {
    expect(html(<Figure label="Members" value={3} href="/contacts" />)).toContain('href="/contacts"')
    expect(html(<Figure label="Members" value={3} />)).not.toContain('<a')
  })
})

describe('Section and Row', () => {
  it('shows a capped count and hides a zero one', () => {
    expect(html(<Section title="Mail" count="30+" />)).toContain('30+')
    expect(html(<Section title="Mail" count={0} />)).not.toContain('>0<')
  })
  it('a row links only when it has a page', () => {
    expect(html(<Row title="A" href="/x" />)).toContain('href="/x"')
    expect(html(<Row title="A" />)).not.toContain('<a')
  })
})
