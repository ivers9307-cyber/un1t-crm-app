// GET /api/host/contacts
//
// The host's OWN contact list (HOST-EMAIL.1): host_contacts membership joined
// to the contact's address + host consent (host_contacts.marketing_consent),
// with `emailable` in the send path's vocabulary. The rows are the host's view
// of each person (fetchHostContactRows): the name the person gave the host,
// and a blocked mailbox only when one of the host's own sends met it, so a
// campaign may leave out someone this list shows as emailable.
// Tenancy: getCurrentHost() → fetchHostContactRows scopes every query
// .eq('host_id', session.host.id); a host can never read another host's list.

import { NextResponse } from 'next/server'
import { getCurrentHost } from '@/lib/host-auth'
import { createServerClient } from '@/lib/supabase'
import { fetchHostContactRows } from '@/lib/host-contact-list'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await getCurrentHost()
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const db = createServerClient()
  try {
    const rows = await fetchHostContactRows(db, session.host.id)
    return NextResponse.json({ success: true, data: rows })
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 })
  }
}
