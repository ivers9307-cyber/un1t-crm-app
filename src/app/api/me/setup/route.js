// POST /api/me/setup — the signed-in person confirms their details, and corrects
// their own name while no contract carries it. Theirs only (ONBOARD.5).
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { checkedWrite } from '@/lib/checked-write'
import { isViewingAs, loadMySetup } from '@/lib/my-setup'

export const runtime = 'nodejs'

const Body = z.object({ full_name: z.string().trim().min(1, 'Type your full name.').max(200) })
const no = (error, status) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, input }) => {
  if (isViewingAs(user)) return no('Only they can do this, signed in as themselves.', 403)
  const setup = await loadMySetup({ db, user })
  if (!setup) return no('Not found', 404)
  if (input.full_name !== user.full_name) {
    if (!setup.canRename) return no('Your name is on your contract. Ask your manager to change it.', 409)
    const named = await checkedWrite('my-setup', () => db.from('profiles').update({ full_name: input.full_name }).eq('id', user.id).select('id'),
      { message: 'name not saved', expectRows: 1, meta: { profileId: user.id } })
    if (!named.ok) return no('That was not saved. Try again.', 500)
  }
  const saved = await checkedWrite('my-setup', () => db.from('staff_setups').update({ details_at: new Date().toISOString() }).eq('profile_id', user.id).select('profile_id'),
    { message: 'details not confirmed', expectRows: 1, meta: { profileId: user.id } })
  return saved.ok ? NextResponse.json({ success: true }) : no('That was not saved. Try again.', 500)
})
