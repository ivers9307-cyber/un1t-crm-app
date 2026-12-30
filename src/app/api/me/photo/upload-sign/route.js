// POST /api/me/photo/upload-sign — one private upload slot for the signed-in
// person's own photo, for the staff app (ONBOARD.6). Then POST ../ with { path }.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { isViewingAs } from '@/lib/my-setup'
import { HeroSlotSchema, mintHeroSlot } from '@/lib/event-hero-upload'
import { phoneFolder } from '@/lib/staff-photo'

export const runtime = 'nodejs'

const no = (error, status) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false, schema: HeroSlotSchema }, async ({ user, db, input }) => {
  if (isViewingAs(user)) return no('Only they can do this, signed in as themselves.', 403)
  const made = await mintHeroSlot(db, phoneFolder(user.id), input.files[0])
  return made.ok ? NextResponse.json({ success: true, slots: [made.slot] }) : no(made.error, made.status)
})
