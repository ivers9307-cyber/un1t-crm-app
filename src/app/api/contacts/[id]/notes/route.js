// POST /api/contacts/[id]/notes — create a staff note on a contact.
//
// GLOFOX-NOTES — this is the SESSION-AUTHED staff surface (used by
// ContactActions.jsx). It inserts the note AND fires a best-effort push into
// Glofox as an interaction so the front desk sees it in the member's timeline.
// (The old API-key /api/notes import route, which deliberately did not push,
// was retired in RETIRE.2.) This path has the session user, so it carries the
// author name.
//
// Authorization: session auth + `contacts` permission (notes are a core contact
// action; every role has it by default), THEN an explicit in-location check on
// the target contact. Service-role client bypasses RLS, so the guard here IS the
// access control — we never rely on RLS for a route (repo invariant). [id] is the
// contact. Detail routes return 404 (not 403) so ids can't be enumerated.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccessOr404 } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { resolveRouteStudio } from '@/lib/contact-acting-studio'
import { NOTE_AUTHOR } from '@/lib/note-author'

export const runtime = 'nodejs'

const CreateNoteSchema = z.object({
  // 1..20000 chars after trimming — z.string().trim() so " " alone is rejected.
  // CARDLENS.5 — the acting studio; omitted = the contact's primary studio.
  location_id: uuidLike.optional(),
  content: z.string().trim().min(1, 'Content is required').max(20_000, 'Content is too long (max 20000)'),
})

export async function POST(request, props) {
  const params = await props.params
  const { id } = params

  // Validate the path param up front rather than letting a non-uuid reach
  // PostgREST as a 22P02. 404 keeps ids non-enumerable.
  if (!uuidLike.safeParse(id).success) {
    return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  }

  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }
  // Notes are a core contact action — gate on `contacts` (granted to every role
  // by default). Staff with contacts access off can't add notes.
  if (!hasPermissionAtAnyLocation(user, 'contacts')) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
  }

  const db = createServerClient()

  // Resolve the contact's location from the row (never trust a client-supplied
  // location) — this is what we location-scope against.
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, location_id')
    .eq('id', id)
    .single()

  if (contactErr || !contact) {
    return NextResponse.json({ success: false, error: 'Contact not found' }, { status: 404 })
  }

  // The body is read here for its location_id, but a bad body is answered only
  // after the studio checks below, so a non-member never learns from a 400
  // that the contact exists.
  const validation = await validateBody(request, CreateNoteSchema)

  // CARDLENS.5 — the studio the note is filed at: the body's location_id when
  // the person has a contact_studios row there and the caller belongs to it
  // (404 otherwise, 503 on a failed read), else the primary as before.
  const studio = await resolveRouteStudio(db, user, contact, validation.ok ? validation.data.location_id : undefined)
  if (studio.response) return studio.response
  const studioId = studio.locationId

  // Explicit in-location authorization — a staffer can't note a contact outside
  // their location(s). 404 (not 403) so contact ids can't be enumerated.
  const guard = assertLocationAccessOr404(user, studioId)
  if (guard) return guard
  // ROLESWEEP.1c — `contacts` judged at that studio, not the active studio.
  if (!hasPermissionForLocation(user, studioId, 'contacts')) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
  }

  if (!validation.ok) return validation.response
  const body = validation.data

  // NOTEAUTHOR.1 — a signed-in staff member typed this, and the row says so
  // (notes.author, mig 909): it is the only fact that lights a note orange on
  // the profile. This route is the one door a person's note comes through.
  const { data, error } = await db
    .from('notes')
    .insert({
      contact_id: id,
      content: body.content,
      location_id: studioId,
      author: NOTE_AUTHOR.STAFF,
    })
    .select('id')
    .single()

  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }

  // GLOFOX-NOTES — copy the note into Glofox for the front desk (fire-and-forget;
  // only for Glofox-linked contacts; edits/deletes are NOT synced back). Never
  // awaited so it can't block or fail the response; the service swallows its own
  // errors. authorName = the session user so the interaction is attributed.
  // CARDLENS.5 — only a note filed at the primary studio is copied: Glofox's
  // front desk is the primary studio's, and a note filed at another studio
  // belongs to that studio's team.
  if (data?.id && studioId === contact.location_id) {
    import('@/lib/glofox-note-push').then(({ pushNoteToGlofox }) =>
      pushNoteToGlofox(db, {
        contactId: id,
        sourceTable: 'notes',
        sourceId: data.id,
        type: 'NOTE',
        authorName: user.full_name || null,
        content: body.content,
      }),
    ).catch(() => {})
  }

  return NextResponse.json({ success: true, data })
}
