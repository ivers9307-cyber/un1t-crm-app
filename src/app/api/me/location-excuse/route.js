// POST /api/me/location-excuse { note? } — the signed-in person asks to use the
// staff app without location (ONBOARD.7). It opens at once; a manager answers.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { isViewingAs } from '@/lib/my-setup'
import { askToBeExcused, EXCUSE_NOTE_MAX } from '@/lib/location-excuses'

export const runtime = 'nodejs'

const Body = z.object({ note: z.string().trim().max(EXCUSE_NOTE_MAX, 'Keep it under 500 characters.').optional() })

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, input }) => {
  const res = isViewingAs(user)
    ? { ok: false, error: 'Only they can do this, signed in as themselves.', status: 403 }
    : await askToBeExcused({ db, user, note: input.note })
  return res.ok ? NextResponse.json({ success: true }) : NextResponse.json({ success: false, error: res.error }, { status: res.status })
})
