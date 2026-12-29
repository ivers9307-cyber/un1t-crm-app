// POST /api/me/photo — the signed-in person's own photo (ONBOARD.5).
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { isViewingAs } from '@/lib/my-setup'
import { PHOTO_MAX_BYTES, saveStaffPhoto } from '@/lib/staff-photo'

export const runtime = 'nodejs'

const no = (error, status) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  if (isViewingAs(user)) return no('Only they can do this, signed in as themselves.', 403)
  const file = await request.formData().then((f) => f.get('photo'), () => null)
  if (!file || typeof file === 'string') return no('Choose a photo first.', 400)
  if (file.size > PHOTO_MAX_BYTES) return no('That photo is too large. The limit is 4 MB.', 400)
  const saved = await saveStaffPhoto(db, user.id, Buffer.from(await file.arrayBuffer()))
  return saved.ok ? NextResponse.json({ success: true, data: { url: saved.url } }) : no(saved.error, saved.status)
})
