// MCPAGENT.2 — GET /api/briefs/[id]: one stored brief (spec 2.5).
//
// Gate: Contacts at the active studio. getBrief scopes the read to that
// studio's `location_id` in code. A run at another studio, a run that stored
// no brief and a brief the caller may not see all answer 404, never 403: a
// detail route does not confirm an id.

import { NextResponse } from 'next/server'
import { withAuth, AUTH_ERRORS } from '@/lib/with-auth'
import { getBrief } from '@/lib/studio-agents/briefs'

export const GET = withAuth({ permission: 'contacts' }, async ({ user, db, params }) => {
  const brief = await getBrief(db, user, params?.id)
  if (!brief) return AUTH_ERRORS.notFound()
  return NextResponse.json({ success: true, data: brief })
})
