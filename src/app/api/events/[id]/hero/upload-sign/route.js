// POST /api/events/[id]/hero/upload-sign — step 1 of the app's photo upload
// (src/lib/event-hero-upload.js). Body: { files: [{ file_name, size, mime }] },
// the shared phone client's shape (mobile/lib/upload-slots.js), one file.
// Answers { success, slots: [{ path, token }] }.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { HERO_GATE, resolveHeroEvent } from '@/lib/event-hero-gate'
import { HeroSlotSchema, mintHeroSlot } from '@/lib/event-hero-upload'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = withAuth({ ...HERO_GATE, schema: HeroSlotSchema }, async ({ user, db, params, input }) => {
  const { event, response } = await resolveHeroEvent(db, user, params?.id)
  if (response) return response
  const made = await mintHeroSlot(db, event.id, input.files[0])
  if (!made.ok) return NextResponse.json({ success: false, error: made.error }, { status: made.status })
  return NextResponse.json({ success: true, slots: [made.slot] })
})
