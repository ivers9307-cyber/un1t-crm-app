// /api/schedule/handovers/[id] — change or delete a handover note (HANDOVER.1).
// Only the person who wrote it, while it is open; any other id answers 404.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { EditHandoverSchema, deleteHandover, editHandover, handoverAnswer } from '@/lib/shift-handovers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const PATCH = withAuth({ permission: null, location: false, schema: EditHandoverSchema }, async ({ user, db, params, input }) => (
  NextResponse.json(...handoverAnswer(await editHandover(db, user, (await params).id, input)))
))

export const DELETE = withAuth({ permission: null, location: false }, async ({ user, db, params }) => (
  NextResponse.json(...handoverAnswer(await deleteHandover(db, user, (await params).id)))
))
