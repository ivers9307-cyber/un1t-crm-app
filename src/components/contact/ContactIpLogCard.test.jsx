// @vitest-environment jsdom
// IPLOG.1 — the IP addresses card on the contact page: what an owner or
// manager reads there. The rows arrive already filtered to the studios the
// viewer may read (loadContactIpLog); the card only shows them.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import ContactIpLogCard from './ContactIpLogCard.jsx'

afterEach(cleanup)

const S1 = 'a0000000-0000-4000-8000-00000000000a'
const S2 = 'd0000000-0000-4000-8000-00000000000d'
const row = (over = {}) => ({
  id: 'r1', created_at: '2026-12-14T10:42:00Z', action: 'purchase', detail: '14 day trial',
  ip_address: '203.0.113.7', location_id: S1, paid: true, ...over,
})
const ROWS = [
  row(),
  row({ id: 'r2', created_at: '2026-12-10T09:05:00Z', action: 'lead_form', detail: null, ip_address: '198.51.100.24', paid: null }),
]
const text = (props) => render(<ContactIpLogCard {...props} />).container.textContent

describe('ContactIpLogCard', () => {
  it('names itself, shows the latest address and lists each row with what the person did, newest first', () => {
    const { container } = render(<ContactIpLogCard rows={ROWS} timezone="Europe/Dublin" />)
    const t = container.textContent
    expect(t).toContain('IP addresses')
    expect(t).toContain('Latest: 203.0.113.7')
    const items = [...container.querySelectorAll('li')].map((li) => li.textContent)
    expect(items).toHaveLength(2)
    expect(items[0]).toContain('Paid: 14 day trial')
    expect(items[0]).toContain('203.0.113.7')
    expect(items[0]).toContain('14 Dec 2026, 10:42')
    expect(items[1]).toContain('Submitted a lead form')
    expect(items[1]).toContain('198.51.100.24')
    expect(items[1]).toContain('10 Dec 2026, 09:05')
  })

  it('says a checkout that was not paid for was only started', () => {
    expect(text({ rows: [row({ paid: false })] })).toContain('Started checkout: 14 day trial')
  })

  it('says so when nothing has been recorded yet', () => {
    const t = text({ rows: [] })
    expect(t).toContain('IP addresses')
    expect(t).toContain('No addresses recorded yet.')
    expect(t).not.toContain('Latest:')
  })

  it('says so when the addresses could not be read, and never says there are none', () => {
    const t = text({ rows: [], error: true })
    expect(t).toContain('could not be loaded')
    expect(t).not.toContain('No addresses recorded yet.')
  })

  it('writes each time on the clock of the studio the row was recorded at', () => {
    const rows = [row({ created_at: '2026-12-14T23:30:00Z', location_id: S2 })]
    // The row's own studio (New York) wins over the contact's home studio zone.
    expect(text({ rows, zones: { [S2]: 'America/New_York' }, timezone: 'Europe/Dublin' })).toContain('14 Dec 2026, 18:30')
    cleanup()
    // A studio whose zone was not handed over falls back to the contact's.
    expect(text({ rows, zones: {}, timezone: 'Europe/Dublin' })).toContain('14 Dec 2026, 23:30')
  })

  it('names the zone only for a viewer in another one', () => {
    const rows = [row({ created_at: '2026-12-14T23:30:00Z', location_id: S2 })]
    expect(text({ rows, zones: { [S2]: 'America/New_York' }, viewerZone: 'Europe/Dublin' })).toContain('18:30 EST')
    cleanup()
    expect(text({ rows, zones: { [S2]: 'America/New_York' }, viewerZone: 'America/New_York' })).not.toContain('EST')
  })

  it('tags each row with its studio for a person at more than one', () => {
    const t = text({ rows: [row(), row({ id: 'r2', location_id: S2 })], studioNames: { [S1]: 'Stillorgan', [S2]: 'Hatch Street' } })
    expect(t).toContain('Stillorgan')
    expect(t).toContain('Hatch Street')
  })

  it('says who can see it and how long a row is kept', () => {
    const t = text({ rows: ROWS })
    expect(t).toContain('Owners and managers only')
    expect(t).toContain('12 months')
  })

  it('says when it is showing only the latest rows', () => {
    const many = Array.from({ length: 50 }, (_, i) => row({ id: `r${i}` }))
    expect(text({ rows: many })).toContain('Showing the latest 50')
    cleanup()
    expect(text({ rows: ROWS })).not.toContain('Showing the latest')
  })

  it('renders nothing it was not handed: no browser string, no source pointer', () => {
    const t = text({ rows: [{ ...row(), user_agent: 'UA/secret', source_id: 'bbbbbbbb-0000-4000-8000-000000000001' }] })
    expect(t).not.toContain('UA/secret')
    expect(t).not.toContain('bbbbbbbb-0000')
  })
})
