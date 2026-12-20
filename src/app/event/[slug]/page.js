import { cache } from 'react'
import { notFound, redirect } from 'next/navigation'
import { headers } from 'next/headers'
import RaceSignupWidget from '@/components/RaceSignupWidget'
import { createServerClient } from '@/lib/supabase'
import { getLocationBranding } from '@/lib/location-branding'
import { resolveGymSiteName } from '@/lib/default-site-name'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { loadPublicPricing } from '@/lib/pricing-tiers'
import { loadSharedEvent, eventPageMetadata, eventJsonLd, jsonLdScript, NOINDEX } from '@/lib/event-share'
import { logWarn } from '@/lib/log'
import { poppinsBody as poppins } from '@/fonts/poppins'

// Brand font for this public surface. Loaded via next/font (self-hosted
// at build, zero external requests / layout shift) and exposed as the
// `--font-body` CSS variable that the `font-body` Tailwind family
// resolves to. Defining the variable on the page wrapper scopes Poppins
// to this subtree only — the CRM app keeps its default stack.

// Dynamic so wave / pricing edits in the operator UI surface to the
// public page on the next request — `force-static` (the previous
// setting) cached the rendered shell for 60s, which is why operators
// reported "I added a wave but it doesn't show up". The widget itself
// fetches /api/public/events/[slug] client-side anyway, so the page
// shell is essentially a thin React mount-point — no perf loss.
export const dynamic = 'force-dynamic'

// EVENTSHARE.1 — one read of the slug per request, shared by the metadata
// and the page (React's cache() holds it for the request only).
const sharedEvent = cache((slug) => loadSharedEvent(createServerClient(), slug))

// W1.L4 — the brand in the title / site name is the EVENT'S OWN location's
// (getLocationBranding: company_settings → org_settings → location name),
// never a literal; the host's organisation brand floors it when the
// location resolves nothing.
async function brandFor(db, event) {
  return (await getLocationBranding(db, event.location_id)).companyName
    || await resolveGymSiteName({ host: (await headers()).get('host') })
}

// EVENTSHARE.1 — what a shared link and a search engine read: the event's
// name and description, its ONE address (the tenant's customer host, not the
// host this request came in on), and a picture: the event's hero, else the
// generated card. The rules are in src/lib/event-share.js. A slug that is not
// a public event says "do not index" (the page itself answers 404 below); a
// failed read falls back to the root layout's defaults and never breaks the
// page.
export async function generateMetadata(props) {
  const params = await props.params
  try {
    let found = await sharedEvent(params.slug)
    // A renamed event's old slug: the page redirects, and a reader that stops
    // at the head is given the event's current address as the canonical one.
    if (found.state === 'alias') found = await sharedEvent(found.target)
    if (found.state === 'error') return {}
    if (found.state !== 'public') return { robots: { ...NOINDEX } }
    const db = createServerClient()
    const [brand, baseUrl] = await Promise.all([
      brandFor(db, found.event),
      resolveCustomerBaseUrl(db, found.event.location_id),
    ])
    return eventPageMetadata({ event: found.event, brand, baseUrl })
  } catch {
    // Lookup failed — let the root layout's defaults apply.
    return {}
  }
}

// The schema.org Event block. Best-effort: a page without it beats no page.
async function structuredData(event) {
  try {
    const db = createServerClient()
    const [brand, baseUrl, pricing] = await Promise.all([
      brandFor(db, event),
      resolveCustomerBaseUrl(db, event.location_id),
      loadPublicPricing(db, event),
    ])
    return eventJsonLd({ event, brand, baseUrl, pricing })
  } catch (err) {
    logWarn('event-page', 'structured data unavailable', { err, eventId: event.id })
    return null
  }
}

export default async function PublicRaceSignupPage(props) {
  const params = await props.params;
  const found = await sharedEvent(params.slug)
  // EVENT-SLUG.1 — a renamed event keeps its old slugs as aliases (mig 706):
  // an old link sends the visitor to the event's current address. Live slugs
  // never redirect. redirect() and notFound() throw by design: keep them
  // outside any try/catch.
  if (found.state === 'alias') redirect(`/event/${found.target}`)
  // EVENTSHARE.1 — a slug no event holds, and an event that is not public (a
  // draft, one taken off sale), is a real 404: the same answer the event
  // payload gives, so the two cannot be told apart. Before this the page
  // answered 200 and the widget wrote "Event not found" into it, which a
  // search engine and a link preview both read as a page. A failed read is
  // NOT a 404: the page renders as before and the widget reports what it finds.
  if (found.state === 'missing' || found.state === 'hidden') notFound()
  const jsonLd = found.state === 'public' ? await structuredData(found.event) : null
  return (
    <div className={`${poppins.variable} font-body min-h-screen bg-black text-white`}>
      {jsonLd && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(jsonLd) }} />
      )}
      <RaceSignupWidget slug={params.slug} />
    </div>
  )
}
