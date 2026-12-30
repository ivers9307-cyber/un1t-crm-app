// POST /api/schedule/location-excuses/[id] { decision: 'excuse' | 'close' } —
// answer somebody's ask to use the app without location (ONBOARD.7). Judged at
// the ask's own studio, by the permission that approves time off there.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/schemas'
import { answerExcuse } from '@/lib/location-excuses'

export const runtime = 'nodejs'

const Body = z.object({ decision: z.enum(['excuse', 'close']) })

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, input, params }) => {
  if (!uuidLike.safeParse(params.id).success) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  const res = await answerExcuse({ db, user, id: params.id, decision: input.decision })
  return res.ok ? NextResponse.json({ success: true }) : NextResponse.json({ success: false, error: res.error }, { status: res.status })
})
