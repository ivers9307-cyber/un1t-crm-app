// /settings/landing-page/<id> — the page editor (PAGES.1): one landing_pages
// row in LandingPageSettingsForm's page mode, with PageHeaderCard above it.
//
// Service role, so access is decided here: an id that is not a uuid, an
// unknown page and a page outside canViewPage are all notFound() (the GET
// route's 404 rule). canEditPage decides read-only; a viewer who may not edit
// never receives a studio row's offer or attribution (the GET route's rule),
// and gets the blocks through clientSafeBlocks (EDITGATE.1: a backfilled block
// may still carry operator keys).
// The studio lists (booking types, events) are read for a one-studio page's
// studio only. Each studio row carries its readiness (studioRowReadiness, the
// API's rule) so the editor's chip starts right; an unreadable one is left
// unknown. A studio page (kind 'studio') is edited here like any one-studio
// page (its slug is not renameable and it is never retired; the API refuses
// both with 400 studio_page).

import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { uuidLike } from '@/lib/schemas'
import { getLocationBranding } from '@/lib/location-branding'
import { resolveOrgChrome } from '@/lib/host-brand'
import { clientSafeBlocks } from '@/lib/landing-page-blocks'
import {
  loadPageById, canViewPage, canEditPage, studioRowView, studioPublicPath, studioRowReadiness, PageReadError,
} from '@/lib/landing-pages'
import { PageHeader } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import LoadProblem from '@/components/LoadProblem'
import LandingPageSettingsForm from '@/components/LandingPageSettingsForm'
import { logError } from '@/lib/log'

export const dynamic = 'force-dynamic'

const EMPTY = Promise.resolve({ data: [] })

function studiosFor(rows, canEdit, paths, readiness) {
  return rows.map((row, i) => {
    const view = { ...studioRowView(row, { publicPath: paths.get(row.location_id) ?? null }), ...(readiness[i] ? { readiness: readiness[i] } : {}) }
    if (canEdit) return view
    const { offer: _offer, attribution: _attribution, ...rest } = view
    return rest
  })
}

// Each row's readiness, judged with the path already read. Only when the path
// is known (an unknown path is not "no platform"); a failed read leaves that
// row's readiness unknown (logged) and the editor shows its local hint.
async function readinessFor(db, page, rows, paths) {
  return Promise.all(rows.map(async (row) => {
    if (!paths.has(row.location_id)) return null
    try {
      return await studioRowReadiness(db, { page, row, publicPath: paths.get(row.location_id) })
    } catch (err) {
      if (!(err instanceof PageReadError)) throw err
      logError('landing-page-settings', 'studio readiness unreadable', { pageId: page.id, locationId: row.location_id, code: err.cause?.code ?? null })
      return null
    }
  }))
}

// Each studio's public path (one read per studio), for the editor's default
// tag. Only a hint: an unreadable path leaves it unknown (logged), never the page.
async function studioPathsFor(db, rows, pageId) {
  try {
    return new Map(await Promise.all(rows.map(async (r) => [r.location_id, await studioPublicPath(db, r.location_id)])))
  } catch (err) {
    if (!(err instanceof PageReadError)) throw err
    logError('landing-page-settings', 'studio path unreadable', { pageId, code: err.cause?.code ?? null })
    return new Map()
  }
}

async function brandFor(db, page, primary) {
  const brand = primary
    ? await getLocationBranding(db, primary)
    : await resolveOrgChrome({ orgId: page.organization_id, db })
  return { companyName: brand?.companyName || '', shortName: brand?.shortName || '' }
}

export default async function LandingPageEditorPage(props) {
  const { id } = await props.params
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'landing_page')) redirect('/')
  if (!uuidLike.safeParse(id).success) notFound()

  const db = createServerClient()
  let loaded
  try {
    loaded = await loadPageById(db, id)
  } catch (err) {
    if (!(err instanceof PageReadError)) throw err
    logError('landing-page-settings', 'page unreadable', { pageId: id, code: err.cause?.code ?? null })
    return (
      <div className="px-4 pb-8 pt-4 md:px-8">
        <PageHeader title="Landing page" />
        <LoadProblem title="The page could not be loaded." description="Nothing has been changed. Try again in a minute." />
      </div>
    )
  }
  if (!loaded || !canViewPage(user, loaded.page)) notFound()

  const { page } = loaded
  const canEdit = canEditPage(user, page)
  const primary = page.scope === 'one' ? page.primary_location_id : null
  const [eventTypesRes, eventsRes, brand, paths] = await Promise.all([
    primary ? db.from('event_types').select('id, name, slug').eq('location_id', primary).eq('active', true).order('name') : EMPTY,
    primary ? db.from('race_events').select('id, name, slug, kind').eq('location_id', primary).eq('active', true).order('race_date', { ascending: false }) : EMPTY,
    brandFor(db, page, primary),
    studioPathsFor(db, loaded.studios, page.id),
  ])
  const readiness = await readinessFor(db, page, loaded.studios, paths)

  return (
    <div className="max-w-[1800px] px-4 pb-8 pt-4 md:px-8">
      <PageHeader
        title="Landing page"
        context="Edit this page's sections. On wide screens a live preview shows on the right: click any section to jump to its edit panel."
        action={(
        <Link href="/settings/landing-page" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center text-sm md:min-h-0`}>
          Back to pages
        </Link>
        )}
      />
      <LandingPageSettingsForm
        key={page.id}
        page={canEdit ? page : { ...page, blocks: clientSafeBlocks(page.blocks) }}
        studios={studiosFor(loaded.studios, canEdit, paths, readiness)}
        canEdit={canEdit}
        availableBookingTypes={eventTypesRes.data || []}
        availableEvents={eventsRes.data || []}
        unreadable={{ bookingTypes: Boolean(eventTypesRes.error), events: Boolean(eventsRes.error) }}
        brand={brand}
      />
    </div>
  )
}
