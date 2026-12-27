// LPIMG.1: the addresses src/lib/landing-image.js builds are only served when
// next.config.js allows them. A width or quality the optimiser does not list,
// or a bucket outside its remote pattern, answers 400 and the picture is
// broken on the public page, so the two are held together here.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { imageConfigDefault } from 'next/dist/shared/lib/image-config'
import { LANDING_IMAGE_WIDTHS, LANDING_IMAGE_QUALITY, BRANDING_PUBLIC_PREFIX } from '../src/lib/landing-image'

const BASE = 'https://proj.supabase.example.test'

async function loadConfig(env) {
  vi.resetModules()
  if (env === undefined) vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '')
  else vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', env)
  const mod = await import('../next.config.js')
  return mod.default || mod
}

describe('landing image optimiser config', () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('asks only for widths and a quality the optimiser allows', async () => {
    const config = await loadConfig(BASE)
    const allowed = [
      ...(config.images.deviceSizes || imageConfigDefault.deviceSizes),
      ...(config.images.imageSizes || imageConfigDefault.imageSizes),
    ]
    for (const w of LANDING_IMAGE_WIDTHS) expect(allowed).toContain(w)
    expect(config.images.qualities).toContain(LANDING_IMAGE_QUALITY)
  })

  it('lets the optimiser fetch from the branding bucket of this project and nowhere else', async () => {
    const config = await loadConfig(BASE)
    expect(config.images.remotePatterns).toHaveLength(1)
    const pattern = config.images.remotePatterns[0]
    expect(pattern.origin).toBe(BASE)
    expect(decodeURIComponent(pattern.pathname)).toBe(`${BRANDING_PUBLIC_PREFIX}**`)
  })

  it('allows no remote host when no Supabase address is set', async () => {
    const config = await loadConfig(undefined)
    expect(config.images.remotePatterns).toEqual([])
  })
})
