// Shared by /tv/cast/[token] (the long address) and /tv/[code] (the short
// one): both show exactly the same screen for a given TV. `token` below is the
// feed's address segment: the long address passes the TV's token, the short
// one passes its six-character code (the feed accepts either), so the short
// page never hands the token to the browser.

import { cache } from 'react'
import { headers } from 'next/headers'
import TVDisplay from './cast/[token]/TVDisplay'
import { isKioskParam } from '@/lib/tv-cast-poll'
import { createServerClient } from '@/lib/supabase'
import { getClientIp } from '@/lib/rate-limit'
import { resolveTvFeed } from '@/lib/tv-feed'
import { logError } from '@/lib/log'

// Resolve the display's content server-side so the screen renders immediately
// without waiting for the first client-side poll. In-process (resolveTvFeed),
// not an HTTP self-fetch: a self-fetch reached the feed from the SERVER's
// address, so every visitor's page load shared one rate-limit bucket. The
// VISITOR's IP goes in instead. React-cached per param so generateMetadata
// and the render share ONE resolve. 200 -> the data; 404 -> invalid; anything
// else (429, a throw) -> the display mounts idle and keeps polling.
export const loadInitial = cache(async (token) => {
  try {
    const ip = getClientIp({ headers: await headers() })
    const r = await resolveTvFeed(createServerClient(), token, { ip, nowMs: Date.now() })
    if (r.status === 200) return { initial: r.body, invalid: false }
    return { initial: null, invalid: r.status === 404 }
  } catch (err) {
    // No token, code or IP in the log.
    logError('tv', 'cast page first render could not resolve the feed', { message: err instanceof Error ? err.message : String(err) })
    return { initial: null, invalid: false }
  }
})

const MESSAGE_STYLE = { background: '#000', color: '#444', fontFamily: 'system-ui', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px' }

/** A plain full-screen line in the same style as the invalid-display block. */
export function TvMessage({ children }) {
  return <div style={MESSAGE_STYLE}>{children}</div>
}

// W1.S1b — the tab names the display's studio brand (the content payload's
// display.company_name: company_settings → org_settings → locations.name),
// never a literal gym. The kiosk viewport is pinned here too.
export async function castMetadata(token) {
  const { initial } = await loadInitial(token)
  const brand = typeof initial?.display?.company_name === 'string' ? initial.display.company_name.trim() : ''
  return {
    ...(brand ? { title: brand } : {}),
    viewport: 'width=device-width, initial-scale=1, viewport-fit=cover',
  }
}

/** What a TV shows for a token: the display, or the invalid block. */
export async function renderCastPage(token, kiosk) {
  const { initial, invalid } = await loadInitial(token)
  if (invalid) return <TvMessage>Invalid display URL.</TvMessage>
  return <TVDisplay token={token} initial={initial} kiosk={isKioskParam(kiosk)} />
}
