// POST /api/host/events/[id]/hero/upload-sign — HOSTAPP.1. Step 1 of the staff
// app's photo upload for a host's OWN event (404 otherwise): the twin of
// /api/events/[id]/hero/upload-sign. Answers { success, slots: [{ path, token }] }.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { loadHostEvent } from '@/lib/host-portal'
import { HeroSlotSchema, mintHeroSlot } from '@/lib/event-hero-upload'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = withHostAuth(async ({ host, db, request, params }) => {
  const validation = await validateBody(request, HeroSlotSchema)
  if (!validation.ok) return validation.response
  const event = uuidLike.safeParse(params?.id).success ? await loadHostEvent(db, host.id, params.id, 'id, host_id') : null
  if (!event) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  const made = await mintHeroSlot(db, event.id, validation.data.files[0])
  if (!made.ok) return NextResponse.json({ success: false, error: made.error }, { status: made.status })
  return NextResponse.json({ success: true, slots: [made.slot] })
}, { app: true })
