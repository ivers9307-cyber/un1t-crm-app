// POST /api/me/photo — the signed-in person's own photo (ONBOARD.5).
// The browser sends the file. The staff app sends JSON { path }: a photo it
// uploaded to the private bucket through ./upload-sign (ONBOARD.6).
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { isViewingAs } from '@/lib/my-setup'
import { PHOTO_MAX_BYTES, phoneFolder, saveStaffPhoto } from '@/lib/staff-photo'
import { clearUploadedHeroes, readUploadedHero } from '@/lib/event-hero-upload'

export const runtime = 'nodejs'

const no = (error, status) => NextResponse.json({ success: false, error }, { status })
const answer = (saved) => (saved.ok ? NextResponse.json({ success: true, data: { url: saved.url } }) : no(saved.error, saved.status))

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  if (isViewingAs(user)) return no('Only they can do this, signed in as themselves.', 403)
  if (/json/i.test(request.headers.get('content-type') || '')) {
    const folder = phoneFolder(user.id)
    const { path } = await request.json().catch(() => null) || {}
    const read = await readUploadedHero(db, folder, path)
    if (!read.ok) return no(read.error, 400)
    const saved = await saveStaffPhoto(db, user.id, read.bytes)
    await clearUploadedHeroes(db, folder)
    return answer(saved)
  }
  const file = await request.formData().then((f) => f.get('photo'), () => null)
  if (!file || typeof file === 'string') return no('Choose a photo first.', 400)
  if (file.size > PHOTO_MAX_BYTES) return no('That photo is too large. The limit is 4 MB.', 400)
  return answer(await saveStaffPhoto(db, user.id, Buffer.from(await file.arrayBuffer())))
})
