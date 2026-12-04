// AUDLISTS.1 — DELETE /api/contacts/lists/[id]: remove one saved list.
//
// The list is found through the studios the caller belongs to and can write
// segments at; anything else is a 404, never a 403 (a detail route does not
// confirm that another studio's list exists). Refused with a 409 while an
// unsent email or broadcast, a segment or a sequence still names the list.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { getUserLocationIds } from '@/lib/auth'
import { logError } from '@/lib/log'
import { uuidLike } from '@/lib/validate'
import { canWriteSegmentsAt } from '@/lib/segment-access'
import { deleteContactList, loadContactList, ContactListError } from '@/lib/contact-lists'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

export const DELETE = withAuth({ permission: null, location: false }, async ({ user, db, params }) => {
  const id = params?.id
  if (!uuidLike.safeParse(id).success) return notFound()

  // Only the caller's own studios where they may write: the list's studio is
  // never read from the request.
  const studios = getUserLocationIds(user).filter((locationId) => canWriteSegmentsAt(user, locationId))
  try {
    for (const locationId of studios) {
      const list = await loadContactList(db, locationId, id)
      if (!list) continue
      const removed = await deleteContactList(db, locationId, id)
      return NextResponse.json({ success: true, data: removed })
    }
    return notFound()
  } catch (err) {
    if (err instanceof ContactListError) {
      if (err.code === 'not_found') return notFound()
      return NextResponse.json({ success: false, error: err.message }, { status: 409 })
    }
    logError('contact-lists', 'list delete failed', { listId: id, err })
    return NextResponse.json({ success: false, error: 'Could not delete the list. Try again.' }, { status: 500 })
  }
})
