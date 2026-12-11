// CONTACTDATES.1 — the contact page hands every card the zones its dates are
// written in, from its one batched zone read. Source scan of the server page
// (a floor, not a proof): what each card writes with the zones is proven in
// src/components/contact/contact-page-dates-server.test.jsx and
// src/components/contact-page-dates-hydration.test.jsx; which studios are read
// is pinned in src/lib/contact-view.test.js (cardStudioIds).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8')).replace(/\s+/g, ' ')
const page = read('src/app/(sales)/contacts/[id]/page.js')

describe('CONTACTDATES.1 — the contact page\'s dates', () => {
  it('one zone read, which also covers every studio a card dates a record at (the consultation reads included)', () => {
    expect(page.match(/getLocationZones\(/g)).toHaveLength(1)
    expect(page).not.toMatch(/getLocationZone\(/)
    expect(page).toMatch(/\.\.\.cardStudioIds\(\{ conversations: waConvRes\.data, studioRows: contactStudios\.rows, un1tStudios: un1tBilling\.studios, cancellationLink, person, consultRows: consultRows \}\)/)
    expect(page).toMatch(/const consultRows = canConsultations \? \(await consultReadsP\)/)
  })

  it('the page itself writes no date without a zone', () => {
    expect(page).not.toMatch(/toLocale(Date|Time)?String\(/)
  })

  it('the WhatsApp card\'s last message is on its conversation\'s studio clock', () => {
    expect(page).toContain('formatShortDateTime(conv.last_message_at, zoneForStudio(studioZones, conv.location_id, contactZone), viewerZone)')
  })

  it('the header band gets each studio\'s zone and the zone of the studio "Last attended" is read for', () => {
    expect(page).toMatch(/<ContactHeaderBand[^>]*zones=\{zoneObject\}/)
    expect(page).toMatch(/<ContactHeaderBand[^>]*lastAttendedZone=\{lastAttendedZone\}/)
    expect(page).toContain("const lastAttendedZone = lensId !== 'all' && memberships.some((m) => m.locationId === lensId) ? zoneForStudio(studioZones, lensId, contactZone) : contactZone")
    expect(page).toMatch(/lensRisk\(\{[^}]*zones: studioZones/)
  })

  it('the left rail gets the zones, the home studio zone and the viewer\'s', () => {
    expect(page).toMatch(/<ContactWhoRail[^>]*zones=\{zoneObject\}/)
    expect(page).toMatch(/<ContactWhoRail[^>]*timezone=\{contactZone\}/)
    expect(page).toMatch(/<ContactWhoRail[^>]*viewerZone=\{viewerZone\}/)
  })

  it('the consultation cards get each studio\'s zone and the home studio zone', () => {
    for (const card of ['ConsultationsList', 'ProgressPhotos', 'InBodyProgress']) {
      expect(page).toMatch(new RegExp(`<${card}[^>]*zones=\\{zoneObject\\}`))
    }
    expect(page).toMatch(/<ConsultationsList[^>]*zone=\{contactZone\}/)
    expect(page).toMatch(/<ProgressPhotos[^>]*timezone=\{contactZone\}/)
    expect(page).toMatch(/<InBodyProgress[^>]*timezone=\{contactZone\}/)
    expect(page).toContain('return { id: p.id, url, taken_at: p.taken_at, label: p.label, caption: p.caption, location_id: p.location_id }')
  })
})
