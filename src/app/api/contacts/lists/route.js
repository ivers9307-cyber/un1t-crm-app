// AUDLISTS.1 — /api/contacts/lists: a studio's saved lists of people.
//
//   GET   the active (or ?location_id=) studio's lists, each with its size.
//   POST  make a list from an audience filter (everyone it MATCHES at the
//         studio) or from chosen contact ids (kept only if they are people at
//         the studio).
//
// Gates are the saved-segment ones (src/lib/segment-access.js): read with
// Contacts, Email or WhatsApp; write with Contacts and Email. The studio is
// checked first, so another studio's lists are never listed or written.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { assertLocationAccess } from '@/lib/auth'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { audienceFilterSchema } from '@/lib/schemas'
import { validateBody, uuidLike } from '@/lib/validate'
import { stripUnsetFilterRows, InvalidAudienceFilterError } from '@/lib/audience-filter'
import {
  canReadSegmentsAt, canWriteSegmentsAt, audienceFilterRefusal, segmentReadRefused, segmentWriteRefused,
} from '@/lib/segment-access'
import {
  listContactLists, createContactList, audienceContactIds, contactIdsAtStudio,
  ContactListError, LIST_NAME_MAX, LIST_MAX_PEOPLE,
} from '@/lib/contact-lists'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CreateBody = z.object({
  name: z.string().trim().min(1).max(LIST_NAME_MAX),
  description: z.string().trim().max(2000).nullable().optional(),
  location_id: uuidLike.optional(),
  audience_filter: audienceFilterSchema.optional(),
  contact_ids: z.array(uuidLike).min(1).max(LIST_MAX_PEOPLE).optional(),
})

const STATUS_BY_CODE = { conflict: 409, empty: 400, too_large: 400, too_many_lists: 400 }

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const url = new URL(request.url)
  const locationId = url.searchParams.get('location_id') || user.activeLocation?.id
  if (!locationId) return NextResponse.json({ success: true, data: [] })
  const guard = assertLocationAccess(user, locationId)
  if (guard) return guard
  if (!canReadSegmentsAt(user, locationId)) return segmentReadRefused()
  try {
    const lists = await listContactLists(db, locationId)
    return NextResponse.json({ success: true, data: lists.map(({ id, name, description, source, created_via, created_at, people }) => ({ id, name, description, source, created_via, created_at, people })) })
  } catch (err) {
    logError('contact-lists', 'list read failed', { locationId, err })
    return NextResponse.json({ success: false, error: 'Could not load the lists. Try again.' }, { status: 500 })
  }
})

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  const validation = await validateBody(request, CreateBody)
  if (!validation.ok) return validation.response
  const body = validation.data

  const locationId = body.location_id || user.activeLocation?.id
  if (!locationId) return NextResponse.json({ success: false, error: 'No active location' }, { status: 400 })
  const guard = assertLocationAccess(user, locationId)
  if (guard) return guard
  if (!canWriteSegmentsAt(user, locationId)) return segmentWriteRefused()

  const fromFilter = body.audience_filter != null
  if (fromFilter === (body.contact_ids != null)) {
    return NextResponse.json({ success: false, error: 'Give either an audience filter or a list of people.' }, { status: 400 })
  }

  try {
    let contactIds
    if (fromFilter) {
      const filter = stripUnsetFilterRows(body.audience_filter)
      const invalid = audienceFilterRefusal(filter)
      if (invalid) return invalid
      // "Everyone at the studio" is never saved by leaving the filter empty.
      if (!filter?.filters?.length) {
        return NextResponse.json({ success: false, error: 'Add at least one filter before saving a list.' }, { status: 400 })
      }
      contactIds = await audienceContactIds(db, { filter, locationId })
    } else {
      contactIds = await contactIdsAtStudio(db, locationId, body.contact_ids)
    }
    const list = await createContactList(db, {
      locationId, name: body.name, description: body.description ?? null,
      source: fromFilter ? 'audience' : 'people', createdVia: 'web', createdBy: user.id, contactIds,
    })
    return NextResponse.json({ success: true, data: list })
  } catch (err) {
    if (err instanceof ContactListError) {
      return NextResponse.json({ success: false, error: err.message }, { status: STATUS_BY_CODE[err.code] || 400 })
    }
    if (err instanceof InvalidAudienceFilterError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 400 })
    }
    logError('contact-lists', 'list create failed', { locationId, err })
    return NextResponse.json({ success: false, error: 'Could not save the list. Try again.' }, { status: 500 })
  }
})
