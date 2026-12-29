import { NextResponse } from 'next/server'
import { assertLocationAccess, requireWhatsAppInboxAnywhere, requireWhatsAppInboxAt } from '@/lib/auth'
import { withAuth } from '@/lib/with-auth'
import { createServerClient } from '@/lib/supabase'
import { attachLastSenders } from '@/lib/last-senders'
import { logError } from '@/lib/log'

// The phone lists the newest 100 chats and the active ones: this covers them.
const ROWS = 300

// GET /api/whatsapp/last-senders?location_id= — MSGLIST.1. Who wrote the last
// message of the studio's WhatsApp chats we wrote last in: { [conversation id]:
// 'You' | first name | 'Mia' | 'Studio' }. The phone reads the list straight
// from the database, where it may not read staff names, so it asks here. Gated
// exactly like the WhatsApp list route, at the studio asked about.
export const GET = withAuth({ permission: null, location: false }, async ({ user, request }) => {
  const perm = requireWhatsAppInboxAnywhere(user)
  if (perm) return perm

  const locationId = new URL(request.url).searchParams.get('location_id')
  if (!locationId) {
    return NextResponse.json({ success: false, error: 'location_id is required' }, { status: 400 })
  }
  const guard = assertLocationAccess(user, locationId)
  if (guard) return guard
  const permHere = requireWhatsAppInboxAt(user, locationId)
  if (permHere) return permHere

  const db = createServerClient()
  const { data, error } = await db.from('whatsapp_conversations')
    .select('id, last_message_direction')
    .eq('location_id', locationId)
    .eq('last_message_direction', 'outbound')
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(ROWS)
  if (error) {
    logError('wa-inbox', 'last senders read failed', { err: error, locationId })
    return NextResponse.json({ success: false, error: 'Could not load who replied.' }, { status: 500 })
  }
  const rows = data || []
  await attachLastSenders(db, 'wa', rows, user.id)
  return NextResponse.json({
    success: true,
    data: Object.fromEntries(rows.filter((c) => c.last_sender).map((c) => [c.id, c.last_sender])),
  })
})
