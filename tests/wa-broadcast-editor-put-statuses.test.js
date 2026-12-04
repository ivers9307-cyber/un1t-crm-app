// C123 GATES-4 (a) — PUT /api/whatsapp/broadcasts/[id] no longer accepts
// status 'sending' | 'sent' (only /send starts a send). This pins that the
// web callers never PUT either: every status literal WABroadcastEditor.jsx
// PUTs is one the route still takes. Source guard (no DOM runner for it).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/components/WABroadcastEditor.jsx', import.meta.url), 'utf8')

describe('WABroadcastEditor PUT statuses', () => {
  // MCPWABROADCAST.2 added 'scheduled': the "Schedule for <time>" button on a
  // draft that carries the send time the person asked for. The route takes it
  // (a future scheduled_at and the sign-off gate); 'sending' and 'sent' stay
  // out, so the editor still never starts a send with a PUT.
  it('only draft, cancelled and scheduled are PUT, never sending or sent', () => {
    const statuses = [...src.matchAll(/JSON\.stringify\(\{[^}]*status:\s*'([a-z_]+)'/g)].map((m) => m[1])
    expect(statuses.sort()).toEqual(['cancelled', 'draft', 'scheduled'])
  })
  it('the one scheduled PUT carries the asked-for time and nothing else', () => {
    expect(src).toMatch(/JSON\.stringify\(\{ status: 'scheduled', scheduled_at: askedFor\.toISOString\(\) \}\)/)
  })
  it('the send goes through /send', () => {
    expect(src).toMatch(/\/api\/whatsapp\/broadcasts\/\$\{broadcastId\}\/send/)
  })
})
