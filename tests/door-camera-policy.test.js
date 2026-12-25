// DOORMODE.1 — the camera is off everywhere (Permissions-Policy) except the two
// door pages, which scan ticket QRs. A later header entry for the same key
// wins in Next, so the door entries must come after the catch-all.
import { describe, it, expect } from 'vitest'
import nextConfig from '../next.config.js'

const policyOf = (entry) => entry.headers.find((h) => h.key === 'Permissions-Policy')?.value

describe('Permissions-Policy', () => {
  it('lifts the camera to this origin on the staff and host door pages only', async () => {
    const entries = await nextConfig.headers()
    const all = entries.findIndex((e) => e.source === '/(.*)')
    expect(policyOf(entries[all])).toBe('camera=(), microphone=(), geolocation=()')
    const lifted = entries.filter((e) => /camera=\(self\)/.test(policyOf(e) || ''))
    expect(lifted.map((e) => e.source).sort()).toEqual(['/events/:id/checkin', '/host/events/:id/checkin'])
    for (const e of lifted) {
      expect(entries.indexOf(e)).toBeGreaterThan(all)
      expect(policyOf(e)).toBe('camera=(self), microphone=(), geolocation=()')
    }
  })
})
