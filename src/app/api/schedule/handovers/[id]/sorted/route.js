// POST /api/schedule/handovers/[id]/sorted — a handover note is dealt with
// (HANDOVER.1). Anybody who works at the note's studio; any other id is 404.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { handoverAnswer, sortHandover } from '@/lib/shift-handovers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, params }) => (
  NextResponse.json(...handoverAnswer(await sortHandover(db, user, (await params).id)))
))
