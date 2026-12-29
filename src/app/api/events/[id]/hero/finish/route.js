// POST /api/events/[id]/hero/finish — step 3 of the app's photo upload
// (src/lib/event-hero-upload.js). Body: { path }, a slot from upload-sign.
// Checks the stored bytes, makes them the event's photo, answers { url }.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { HERO_GATE, resolveHeroEvent } from '@/lib/event-hero-gate'
import { finishHeroUpload, isHeroSlotPath } from '@/lib/event-hero-upload'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = withAuth({ ...HERO_GATE, schema: z.object({ path: z.string().max(300) }) }, async ({ user, db, params, input }) => {
  const { event, response } = await resolveHeroEvent(db, user, params?.id)
  if (response) return response
  if (!isHeroSlotPath(input.path, event.id)) {
    return NextResponse.json({ success: false, error: 'That is not an upload for this event.' }, { status: 400 })
  }
  const done = await finishHeroUpload(db, { eventId: event.id, path: input.path })
  if (!done.ok) return NextResponse.json({ success: false, error: done.error }, { status: done.status })
  return NextResponse.json({ success: true, data: { url: done.url } })
})
