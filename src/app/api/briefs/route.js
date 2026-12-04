// MCPAGENT.2 — GET /api/briefs: the stored briefs the caller may read at
// their active studio, newest first (spec 2.5). Headlines only, never a body.
//
// Gate: Contacts at the active studio. listBriefs then scopes the read to
// that studio's `location_id` in code and keeps only the briefs of jobs whose
// list the caller is on, unless they hold an admin role there.

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { listBriefs } from '@/lib/studio-agents/briefs'

export const GET = withAuth({ permission: 'contacts' }, async ({ user, db }) => {
  const data = await listBriefs(db, user)
  return NextResponse.json({ success: true, data })
})
