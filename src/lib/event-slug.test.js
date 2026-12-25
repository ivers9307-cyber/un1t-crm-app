import { describe, it, expect } from 'vitest'
import { placeToken, dateToken, timeToken, eventSlug, shouldRederiveSlug, everPublished, uniqueEventSlug, RESERVED_EVENT_SLUGS } from './event-slug'

describe('placeToken', () => {
  it('strips UN1T and bracketed text and keeps the first word, lowercase', () => {
    expect(placeToken('UN1T Hatch Street (Harcourt Luas stop)')).toBe('hatch')
    expect(placeToken('UN1T STILLORGAN')).toBe('stillorgan')
    expect(placeToken('UN1T Stillorgan')).toBe('stillorgan')
    expect(placeToken('SAINT Studios')).toBe('saint')
    expect(placeToken('UN1T HATCH')).toBe('hatch')
  })
  it('skips a leading "the"', () => {
    expect(placeToken('The Marker Hotel')).toBe('marker')
  })
  it('drops non-ASCII and falls back to "event"', () => {
    expect(placeToken('Café Bleu')).toBe('caf')
    expect(placeToken('')).toBe('event')
    expect(placeToken(null)).toBe('event')
    expect(placeToken('UN1T ()')).toBe('event')
  })
})

describe('dateToken', () => {
  it('is lowercase 3-letter month plus unpadded day, parsed as a plain date', () => {
    expect(dateToken('2026-11-22')).toBe('nov22')
    expect(dateToken('2026-12-05')).toBe('dec5')
    expect(dateToken('2026-10-01')).toBe('oct1')
  })
  it('returns null for a missing or malformed date', () => {
    expect(dateToken(null)).toBeNull()
    expect(dateToken('22/11/2026')).toBeNull()
    expect(dateToken('2026-13-01')).toBeNull()
  })
})

describe('timeToken', () => {
  it('accepts HH:MM and HH:MM:SS', () => {
    expect(timeToken('11:00')).toBe('1100')
    expect(timeToken('18:35:00')).toBe('1835')
    expect(timeToken('09:05')).toBe('0905')
  })
  it('returns null for missing or malformed times', () => {
    expect(timeToken(null)).toBeNull()
    expect(timeToken('11am')).toBeNull()
    expect(timeToken('25:00')).toBeNull()
  })
})

describe('eventSlug', () => {
  it('joins place-date-time', () => {
    expect(eventSlug({ place: 'UN1T Hatch Street (Harcourt Luas stop)', date: '2026-10-18', time: '11:00:00' })).toBe('hatch-oct18-1100')
    expect(eventSlug({ place: 'UN1T STILLORGAN', date: '2026-11-22', time: '13:45' })).toBe('stillorgan-nov22-1345')
  })
  it('uses the EARLIEST of several times', () => {
    expect(eventSlug({ place: 'UN1T Stillorgan', date: '2026-10-17', times: ['12:00:00', '10:30:00', '11:15:00'] })).toBe('stillorgan-oct17-1030')
  })
  it('falls back to the name slug when the date or time is missing (lead-gen forms)', () => {
    expect(eventSlug({ place: 'UN1T Hatch Street', date: null, time: null, name: 'UN1T Hatch Street' })).toBe('un1t-hatch-street')
    expect(eventSlug({ place: 'UN1T Hatch Street', date: '2026-10-18', times: [], name: 'Open Day!' })).toBe('open-day')
  })
  it('falls back to "event" when nothing usable exists', () => {
    expect(eventSlug({ place: '', date: null, time: null, name: '' })).toBe('event')
  })
  it('always satisfies the route slug rule', () => {
    const rule = /^[a-z0-9]+(-[a-z0-9]+)*$/
    for (const s of [
      eventSlug({ place: 'UN1T Hatch Street (Harcourt Luas stop)', date: '2026-10-18', time: '11:00:00' }),
      eventSlug({ place: 'Café Bleu', date: '2026-01-01', time: '00:00' }),
      eventSlug({ place: '', date: null, time: null, name: '  Hello   World ' }),
    ]) expect(s).toMatch(rule)
  })
})

// SLUGFREEZE.1 — "has it ever been on sale?" is read from the row.
const anchorDraft = (over = {}) => ({ status: 'draft', submitted_at: null, reviewed_at: null, locations: { is_host_anchor: true }, ...over })

describe('everPublished', () => {
  it('a portal draft that was never published has not been', () => {
    expect(everPublished(anchorDraft())).toBe(false)
  })
  it('a published event has been', () => {
    expect(everPublished(anchorDraft({ status: 'published' }))).toBe(true)
  })
  it('an event taken off sale (a draft again) still has been: the publish stamp stays', () => {
    expect(everPublished(anchorDraft({ submitted_at: '2026-11-01T10:00:00Z' }))).toBe(true)
  })
  it('a row staff once decided has been', () => {
    expect(everPublished(anchorDraft({ status: 'rejected', reviewed_at: '2026-06-01T10:00:00Z' }))).toBe(true)
  })
  it('an event on a studio (made by staff, born published, no stamp) has been', () => {
    expect(everPublished(anchorDraft({ locations: { is_host_anchor: false } }))).toBe(true)
  })
  it('says "published" about a row it cannot judge', () => {
    expect(everPublished(null)).toBe(true)
    expect(everPublished(undefined)).toBe(true)
    expect(everPublished({ status: 'draft' })).toBe(true) // the location was not read
  })
})

describe('shouldRederiveSlug', () => {
  it('re-derives only for an event that has never been published', () => {
    expect(shouldRederiveSlug(anchorDraft())).toBe(true)
    expect(shouldRederiveSlug(anchorDraft({ status: 'rejected' }))).toBe(true)
    expect(shouldRederiveSlug(anchorDraft({ status: 'published' }))).toBe(false)
    expect(shouldRederiveSlug(anchorDraft({ submitted_at: '2026-11-01T10:00:00Z' }))).toBe(false)
    expect(shouldRederiveSlug(undefined)).toBe(false)
  })
})

// Fake db: `live` = race_events rows {id, slug}; `aliases` = {old_slug, race_event_id}.
function fakeDb({ live = [], aliases = [], failFirst = false } = {}) {
  let calls = 0
  return {
    from: (table) => ({
      select: () => {
        const q = { _eq: null, _neq: null }
        q.eq = (col, v) => { q._eq = v; return q }
        q.neq = (col, v) => { q._neq = v; return q }
        q.maybeSingle = async () => {
          if (failFirst && calls++ === 0) return { data: null, error: { message: 'boom' } }
          if (table === 'race_events') {
            const hit = live.find((r) => r.slug === q._eq && r.id !== q._neq)
            return { data: hit ? { id: hit.id } : null, error: null }
          }
          if (table === 'race_event_slug_aliases') {
            const hit = aliases.find((r) => r.old_slug === q._eq)
            if (!hit) return { data: null, error: null }
            const ev = live.find((r) => r.id === hit.race_event_id)
            return { data: { race_event_id: hit.race_event_id, race_events: ev ? { slug: ev.slug } : null }, error: null }
          }
          throw new Error(`unexpected table ${table}`)
        }
        return q
      },
    }),
  }
}

describe('uniqueEventSlug', () => {
  it('returns the base when free', async () => {
    expect(await uniqueEventSlug(fakeDb(), 'hatch-oct18-1100')).toBe('hatch-oct18-1100')
  })
  it('suffixes -2, -3 until free', async () => {
    const db = fakeDb({ live: [{ id: 'a', slug: 'hatch-oct18-1100' }, { id: 'b', slug: 'hatch-oct18-1100-2' }] })
    expect(await uniqueEventSlug(db, 'hatch-oct18-1100')).toBe('hatch-oct18-1100-3')
  })
  it('ignores the event being edited', async () => {
    const db = fakeDb({ live: [{ id: 'me', slug: 'hatch-oct18-1100' }] })
    expect(await uniqueEventSlug(db, 'hatch-oct18-1100', { excludeId: 'me' })).toBe('hatch-oct18-1100')
  })
  it('never reuses a retired slug that still redirects (mig 706)', async () => {
    const db = fakeDb({ live: [{ id: 'a', slug: 'hatch-oct18-1230' }], aliases: [{ old_slug: 'pride-training-club-4', race_event_id: 'a' }] })
    expect(await uniqueEventSlug(db, 'pride-training-club-4')).toBe('pride-training-club-4-2')
  })
  it('treats a read error as taken (never hands back a slug it could not check)', async () => {
    expect(await uniqueEventSlug(fakeDb({ failFirst: true }), 'x')).toBe('x-2')
  })
})

// EVENT-MOVE.6 — /event/entry/<token> is the customer's own entry page; an
// event slugged "entry" would be shadowed by it, so the slug is reserved.
describe('reserved event slugs', () => {
  it('"entry" is reserved', () => {
    expect(RESERVED_EVENT_SLUGS.has('entry')).toBe(true)
    expect(RESERVED_EVENT_SLUGS.has('rate')).toBe(true) // HOSTPAGE.2: /event/rate/<token>
  })
  it('a new event never takes it: "entry" becomes "entry-2"', async () => {
    expect(await uniqueEventSlug(fakeDb(), 'entry')).toBe('entry-2')
  })
  it('an event named "Entry" with no date falls back to the name and still avoids it', async () => {
    expect(await uniqueEventSlug(fakeDb(), eventSlug({ name: 'Entry' }))).toBe('entry-2')
  })
  it('other slugs are untouched', async () => {
    expect(await uniqueEventSlug(fakeDb(), 'entry-night')).toBe('entry-night')
  })
})
