// /tv/[code] — the short address for a studio TV (six characters, typed
// on the TV's remote). Shows exactly what /tv/cast/<token> shows for the
// TV that owns the code; the long address keeps working unchanged.
//
// A thin wrapper like the cast page: the CODE goes where the cast page puts
// the token, so the browser never sees the token (which also opens the
// heart-rate and challenge boards). The feed resolves the code and does the
// rate limiting, so an unknown or inactive code is the same "Invalid display
// URL." as a long address's 404, and any other failure (500, 429, network)
// mounts the display idle and keeps polling, exactly like the long address.

import { normaliseTvCode } from '@/lib/tv-schedule'
import { castMetadata, renderCastPage, TvMessage } from '../cast-page'

export const dynamic = 'force-dynamic'

export async function generateMetadata(props) {
  const { code: raw } = await props.params
  const code = normaliseTvCode(raw)
  if (code) return castMetadata(code)
  return { viewport: 'width=device-width, initial-scale=1, viewport-fit=cover' }
}

export default async function TVCodePage(props) {
  const { code: raw } = await props.params
  const { kiosk } = await props.searchParams
  const code = normaliseTvCode(raw)
  if (!code) return <TvMessage>Invalid display URL.</TvMessage>
  return renderCastPage(code, kiosk)
}
