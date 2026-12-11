// TIMELINEZONE.1 — the contact page hands its Timeline the zones the times
// are written in: the contact's home studio zone, and the zone of every studio
// a row was filed at. Source scan of the server page (a floor, not a proof):
// what the Timeline writes with them, and that the server and the browser
// agree, is proven in src/components/contact/ContactTimeline-times.test.jsx;
// which studios are read is pinned in src/lib/contact-view.test.js
// (timelineStudioIds).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8')).replace(/\s+/g, ' ')
const page = read('src/app/(sales)/contacts/[id]/page.js')
const timeline = read('src/components/contact/ContactTimeline.jsx')

describe('TIMELINEZONE.1 — the contact page and its Timeline', () => {
  it('one batched zone read covers the home studio, the bookings and every studio a Timeline row was filed at', () => {
    // CONTACTDATES.1 wrapped the read so it also covers the cards' studios
    // (tests/contact-page-dates-zones.test.js); the Timeline's ids are unchanged.
    expect(page).toMatch(/const studioZonesP = \(async \(\) => \{ .* return getLocationZones\(db, \[ contact\.location_id, \.\.\.\(bookingsRes\.data \|\| \[\]\)\.map\(\(b\) => b\.location_id\), \.\.\.timelineStudioIds\(\{ notes: notesRes\.data, activities: activitiesRes\.data, person \}\),/)
    expect(page.match(/getLocationZones\(/g)).toHaveLength(1)
  })

  it('the Timeline gets the home studio zone and each studio\'s zone', () => {
    expect(page).toContain('const contactZone = studioZones.get(contact.location_id) || DEFAULT_TZ')
    expect(page).toMatch(/<ContactTimeline[^>]*timezone=\{contactZone\}/)
    expect(page).toMatch(/<ContactTimeline[^>]*zones=\{Object\.fromEntries\(studioZones\)\}/)
  })

  it('the Timeline never formats a time without a zone', () => {
    expect(timeline).not.toMatch(/toLocale(Date|Time)?String\(/)
  })
})
