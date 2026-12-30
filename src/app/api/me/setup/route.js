// GET /api/me/setup — the signed-in person's own setup, for the staff app
// (ONBOARD.6): the web pages read the same loader. `data` is null for anybody
// who is not being set up, and for anybody being viewed as.
// POST /api/me/setup — the signed-in person confirms their details, and corrects
// their own name while no contract carries it. Theirs only (ONBOARD.5).
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { checkedWrite } from '@/lib/checked-write'
import { isViewingAs, loadMySetup, setupFacts } from '@/lib/my-setup'
import { agreementWords } from '@/lib/policy-agreements'

export const runtime = 'nodejs'

const Body = z.object({ full_name: z.string().trim().min(1, 'Type your full name.').max(200) })
const no = (error, status) => NextResponse.json({ success: false, error }, { status })

export const GET = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {
  let setup = isViewingAs(user) ? null : await loadMySetup({ db, user })
  // Only the app sends a Bearer token, so an answer to one is "they have it",
  // notifications on or off. The website asks with its cookie.
  if (setup?.hereBefore && setup.next?.key === 'app' && /^bearer /i.test(request.headers.get('authorization') || '')) {
    await checkedWrite('my-setup', () => db.from('staff_setups').update({ app_at: new Date().toISOString() })
      .eq('profile_id', user.id).eq('asked_step', 'app'), { message: 'app not noted', meta: { profileId: user.id } })
    setup = null
  }
  if (!setup) return NextResponse.json({ success: true, data: null })
  return NextResponse.json({ success: true, data: {
    // The app has screens of its own for these, so the web addresses stay here.
    steps: setup.steps.map(({ key, label, state, words }) => ({ key, label, state, words })),
    locked: setup.locked && !user.isMaster,
    hereBefore: setup.hereBefore,
    start: setup.start,
    today: setup.today,
    photoState: setup.photoState,
    canRename: setup.canRename,
    contractId: setup.contractId,
    name: user.full_name || '',
    photoUrl: user.avatar_url || null,
    facts: setupFacts(user, setup),
    policies: setup.policies.map((p) => ({ slug: p.slug, title: p.title, version_id: p.version_id, agreed_at: p.agreed_at, ...agreementWords(p) })),
  } })
})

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
