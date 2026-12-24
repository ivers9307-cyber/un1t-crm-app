// PUT /api/admin/staff-look: set the staff CRM's look (LOOK.1).
//
// Masters only. `scope: 'me'` writes the caller's own profile (null follows
// the organisation); `scope: 'organization'` writes one organisation. While a
// master views as someone else, `user.id` is that person, so it is refused:
// a trial of the look must not land on a member of staff by accident.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { uuidLike } from '@/lib/schemas'
import { LOOKS } from '@/lib/staff-look'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('me'), look: z.enum(LOOKS).nullable() }),
  z.object({ scope: z.literal('organization'), organizationId: uuidLike, look: z.enum(LOOKS) }),
])

export const PUT = withAuth(
  { permission: null, location: false, allow: (user) => user.profileRole === 'master', forbiddenMessage: 'Master only', schema },
  async ({ user, db, input }) => {
    if (user.impersonatingFrom) {
      return NextResponse.json({ success: false, error: 'Stop viewing as someone else first.' }, { status: 403 })
    }
    const mine = input.scope === 'me'
    const { data, error } = await db
      .from(mine ? 'profiles' : 'organizations')
      .update({ staff_look: input.look })
      .eq('id', mine ? user.id : input.organizationId)
      .select('id')
      .maybeSingle()
    if (error) {
      logError('staff-look', 'save failed', { err: error })
      return NextResponse.json({ success: false, error: 'Could not save the look.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
    return NextResponse.json({ success: true, data: { look: input.look } })
  },
)
