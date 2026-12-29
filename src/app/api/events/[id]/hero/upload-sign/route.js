// POST /api/events/[id]/hero/upload-sign — step 1 of the app's photo upload
// (src/lib/event-hero-upload.js). Body: { files: [{ file_name, size, mime }] },
// the shared phone client's shape (mobile/lib/upload-slots.js), one file.
// Answers { success, slots: [{ path, token }] }.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { HERO_GATE, resolveHeroEvent } from '@/lib/event-hero-gate'
import { HERO_UPLOAD_BUCKET, HERO_MAX_BYTES, HERO_SIZE_ERROR, HERO_TYPES, HERO_TYPE_ERROR, heroSlotPath } from '@/lib/event-hero-upload'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Body = z.object({
  files: z.array(z.object({ size: z.number().int().positive(), mime: z.string().max(100) })).length(1),
})

const refuse = (error, status = 400) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ ...HERO_GATE, schema: Body }, async ({ user, db, params, input }) => {
  const { event, response } = await resolveHeroEvent(db, user, params?.id)
  if (response) return response
  const [{ size, mime }] = input.files
  if (!Object.hasOwn(HERO_TYPES, mime)) return refuse(HERO_TYPE_ERROR)
  if (size > HERO_MAX_BYTES) return refuse(HERO_SIZE_ERROR)

  const path = heroSlotPath(event.id, mime)
  const { data, error } = await db.storage.from(HERO_UPLOAD_BUCKET).createSignedUploadUrl(path)
  if (error || !data?.token) {
    logError('event-hero', 'upload slot failed', { err: error, eventId: event.id })
    return refuse('The upload could not be started. Try again.', 502)
  }
  return NextResponse.json({ success: true, slots: [{ path, token: data.token }] })
})
