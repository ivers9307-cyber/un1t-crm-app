// /tv/cast/[token] — public TV display page for UC Cast Pro.
//
// What the UC Cast Pro loads as its Web URL content source.
// Fullscreen, no chrome, black background. Token-gated (the URL
// is the secret). Polls /api/public/tv/[token]/content every
// 6s to detect pushes, or every 60s with ?kiosk=1 (the Android TV
// boxes, which are rung to reload when content is pushed).
//
// Sibling to the HR live board at /tv/live/[token]. Both live
// under /tv/ (already public in middleware); each sits under its
// own static segment (cast/, live/) since Next.js refuses two
// different dynamic-segment names at the same path depth. The short
// address /tv/[code] shows the same screen (see ../../cast-page.js).

import { castMetadata, renderCastPage } from '../../cast-page'

export const dynamic = 'force-dynamic'

export async function generateMetadata(props) {
  const params = await props.params
  return castMetadata(params.token)
}

export default async function TVPage(props) {
  const params = await props.params
  const { kiosk } = await props.searchParams
  return renderCastPage(params.token, kiosk)
}
