// AUDFACTS.1 — GET /api/communications/broadcasts: the active studio's SENT
// WhatsApp broadcasts (id, name, sent_at), newest first, for the audience
// builder's "Was sent a WhatsApp broadcast" picker. The twin of the sent
// campaign list at /api/communications/campaigns.
//
// Gate: `whatsapp` at the active studio, as the broadcasts page itself. A
// person without it sees an empty picker, never another channel's history.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'

export const dynamic = 'force-dynamic'

export const GET = withAuth({ permission: 'whatsapp', location: true }, async ({ db, locationId }) => {
  const { data, error } = await db
    .from('whatsapp_broadcasts')
    .select('id, name, sent_at')
    .eq('location_id', locationId)
    .eq('status', 'sent')
    .order('sent_at', { ascending: false })
    .limit(200)
  if (error) {
    logError('communications', 'sent broadcast list failed', { locationId, err: error })
    return NextResponse.json({ success: false, error: 'Could not load the broadcasts' }, { status: 500 })
  }
  return NextResponse.json({ success: true, data: data || [] })
})
