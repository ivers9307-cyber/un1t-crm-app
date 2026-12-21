// /embed/event/[slug] — bare, iframe-embeddable event signup.
//
// The paste-anywhere external embed: an operator drops
//   <iframe src="https://un1tdublin.com/embed/event/<slug>"> ...
// into any website and gets the full signup form for that event, with
// no site chrome (no nav/footer) so it sits cleanly inside a host page.
//
// embedded={true} tells RaceSignupWidget to break post-submit
// navigation (confirmation / payment) OUT to the top window, so the
// flow doesn't get trapped inside the host's iframe.
//
// This route is framable ONLY because next.config.js grants it an
// explicit exemption. Since AUDIT-JUN10.2 (#409) the app ships
// `X-Frame-Options: SAMEORIGIN` on every path, and `/embed/:path*`
// overrides it with `CSP: frame-ancestors *` (CSP supersedes XFO in
// modern browsers). Delete that exemption and every third-party embed
// breaks silently — the iframe just renders blank, with nothing in the
// server logs to say why.

import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import { createServerClient } from '@/lib/supabase'
import { resolveGymSiteName } from '@/lib/default-site-name'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { eventCanonicalUrl, NOINDEX } from '@/lib/event-share'
import RaceSignupWidget from '@/components/RaceSignupWidget'

export const dynamic = 'force-dynamic'

// W1.L4 — the no-event fallback title names the HOST's organisation brand
// (the embed is loaded from the tenant's own host), never a literal.
//
// EVENTSHARE.1 — an embed is never indexed as a page of its own, and it names
// the event's real page (/event/<slug> on the tenant's customer host) as the
// canonical one.
export async function generateMetadata(props) {
  const params = await props.params
  const hostBrand = await resolveGymSiteName({ host: (await headers()).get('host') })
  try {
    const db = createServerClient()
    const { data } = await db
      .from('race_events')
      .select('name, slug, location_id')
      .eq('slug', params.slug)
      .eq('active', true)
      .eq('status', 'published')
      // SINGLEERR.1 — maybeSingle, not single: race_events.slug carries a GLOBAL
      // unique index (mig 451), so this is 0-or-1 rows and 0 (no such event, or
      // unpublished) is a real answer rather than an error to discard.
      .maybeSingle()
    const title = data?.name ? `${data.name} — Sign up` : `${hostBrand} — Sign up`
    if (!data) return { title, robots: { ...NOINDEX } }
    const canonical = eventCanonicalUrl(await resolveCustomerBaseUrl(db, data.location_id), data.slug)
    return { title, robots: { ...NOINDEX }, alternates: { canonical } }
  } catch {
    return { title: `${hostBrand} — Sign up`, robots: { ...NOINDEX } }
  }
}

export default async function EventEmbedPage(props) {
  const params = await props.params
  const db = createServerClient()
  const { data: ev } = await db
    .from('race_events')
    .select('id')
    .eq('slug', params.slug)
    .eq('active', true)
    .eq('status', 'published')
    // SINGLEERR.1 — maybeSingle, not single: race_events.slug carries a GLOBAL
    // unique index (mig 451), so this is 0-or-1 rows and 0 (no such event, or
    // unpublished) is a real answer rather than an error to discard.
    .maybeSingle()
  if (!ev) notFound()

  return (
    <div className="bg-transparent p-3">
      <RaceSignupWidget slug={params.slug} embedded />
    </div>
  )
}
