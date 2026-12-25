// PUT /api/admin/staff-look: set the staff CRM's look (LOOK.1).
//
// Masters only. `scope: 'me'` writes the caller's own profile (null follows
// the organisation); `scope: 'person'` writes one member of staff's, so a few
// people can try a look first (LOOK.8); `scope: 'organization'` writes one
// organisation. While a
// master views as someone else, `user.id` is that person, so it is refused:
// a trial of the look must not land on a member of staff by accident.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { uuidLike } from '@/lib/schemas'
import { LOOKS } from '@/lib/staff-look'
import { excludeNonPeople } from '@/lib/staff-tombstone'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('me'), look: z.enum(LOOKS).nullable() }),
  z.object({ scope: z.literal('person'), profileId: uuidLike, look: z.enum(LOOKS).nullable() }),
  z.object({ scope: z.literal('organization'), organizationId: uuidLike, look: z.enum(LOOKS) }),
])

export const PUT = withAuth(
  { permission: null, location: false, allow: (user) => user.profileRole === 'master', forbiddenMessage: 'Master only', schema },
  async ({ user, db, input }) => {
    if (user.impersonatingFrom) {
      return NextResponse.json({ success: false, error: 'Stop viewing as someone else first.' }, { status: 403 })
    }
    const change = input.scope === 'organization'
      ? db.from('organizations').update({ staff_look: input.look }).eq('id', input.organizationId)
      : excludeNonPeople(db.from('profiles').update({ staff_look: input.look })
        .eq('id', input.scope === 'me' ? user.id : input.profileId))
    const { data, error } = await change.select('id').maybeSingle()
    if (error) {
      logError('staff-look', 'save failed', { err: error })
      return NextResponse.json({ success: false, error: 'Could not save the look.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
    return NextResponse.json({ success: true, data: { look: input.look } })
  },
)
