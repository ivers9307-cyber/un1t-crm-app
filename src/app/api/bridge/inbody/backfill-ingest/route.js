// POST /api/bridge/inbody/backfill-ingest
//
// The Pi relays a member's full InBody history for one backfill request (see
// GET /api/bridge/inbody/backfill-pending): it called GetDateTimes(phone) then
// GetFullInBodyData per scan, and posts them all here. We land each into
// inbody_scans (shared ingestScan core — same map/match/upsert as the webhook
// path) and close the request with counts.
//
// Body:     { request_id: uuid, scans: [ { datetimes: string, raw: object } ], error?: string }
//           - scans present  → mark done (scans_found / scans_ingested)
//           - error present  → mark error (e.g. GetDateTimes 401 / IP not whitelisted)
// Response: { ok: true, found: n, ingested: m, duplicates: d }
//
// Idempotent: inbody_scans upserts on its natural key (location_id,
// matched_phone9, scanned_at — INBODYDEDUPE.1, mig 871), so a scan the webhook
// already landed, or a second "Sync InBody" for the same member, updates the
// one row in place. `ingested` counts every scan now on record (new or
// already there); `duplicates` is how many of those were already there.
//
// WHOSE SCANS. The person comes from the server's own request row (the phone
// and the contact staff asked to sync), never from the bridge: a usertoken is
// accepted only as another spelling of the request's phone (same last nine
// digits), a scan is linked to the request's contact or to nobody, and only a
// PENDING request is worked (a finished one answers 409 and is left as it is).
//
// Auth: bearer bridge token via verifyBridgeToken. Anything else → 401.

import { NextResponse } from 'next/server'
import { verifyBridgeToken } from '@/lib/bridge-auth'
import { createServerClient } from '@/lib/supabase'
import { logWarn } from '@/lib/log'
import { ingestScan } from '@/lib/inbody-ingest'
import { isPhoneShaped } from '@/lib/inbody-location-scope'
import { normalisePhone9 } from '@/lib/person-links'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_SCANS = 200

export async function POST(request) {
  const bridge = await verifyBridgeToken(request)
  if (!bridge) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  let body = {}
  try { body = await request.json() } catch { body = {} }
  const requestId = body.request_id
  if (!requestId) {
    return NextResponse.json({ ok: false, error: 'request_id required' }, { status: 400 })
  }

  const db = createServerClient()
  const { data: req } = await db
    .from('inbody_backfill_requests')
    .select('id, phone, status, location_id, contact_id')
    .eq('id', requestId)
    .maybeSingle()
  if (!req) {
    return NextResponse.json({ ok: false, error: 'request not found' }, { status: 404 })
  }

  // Cross-location guard (security audit W2-H / M1): a bridge for location A
  // must not close / ingest location B's backfill request. 404 (not 403) so a
  // foreign bridge can't distinguish "wrong location" from "no such request".
  if (!bridge.locationId || req.location_id !== bridge.locationId) {
    logWarn('bridge-inbody-backfill-ingest', 'rejected cross-location request', {
      requestId, reqLocation: req.location_id, bridgeId: bridge.bridgeId, locationId: bridge.locationId,
    })
    return NextResponse.json({ ok: false, error: 'request not found' }, { status: 404 })
  }

  // A request is worked once. One that is already done or errored is not
  // reopened: staff queue a new one from the contact.
  if (req.status !== 'pending') {
    logWarn('bridge-inbody-backfill-ingest', 'rejected a request that is not pending', {
      requestId, status: req.status, bridgeId: bridge.bridgeId,
    })
    return NextResponse.json({ ok: false, error: 'request is not pending' }, { status: 409 })
  }

  // The Pi couldn't list the member's scans (e.g. IP not whitelisted) — record
  // the failure so the operator sees it instead of a silent stuck "pending".
  if (body.error) {
    await db
      .from('inbody_backfill_requests')
      .update({ status: 'error', processed_at: new Date().toISOString(), error: String(body.error).slice(0, 500) })
      .eq('id', requestId)
    return NextResponse.json({ ok: true, found: 0, ingested: 0 })
  }

  // The Pi reports the usertoken it actually matched on (InBody stores the
  // local format e.g. 0871234567, not the CRM's +353… E.164). Use it as the
  // scan's phone/external_id so a backfilled scan dedupes against the same
  // scan arriving later via the webhook (which carries InBody's TelHP too).
  // Fall back to the CRM phone if the Pi didn't send one.
  const telHp = (typeof body.usertoken === 'string' && body.usertoken) || req.phone

  // The usertoken is only another spelling of the request's own phone: its
  // last nine digits must be the request's. Anything else is not this
  // request's member. Leave the request pending so a corrected retry works.
  const requestTail = normalisePhone9(req.phone)
  if (!requestTail || normalisePhone9(telHp) !== requestTail) {
    logWarn('bridge-inbody-backfill-ingest', 'rejected a usertoken that is not the request\'s phone', { requestId, bridgeId: bridge.bridgeId })
    return NextResponse.json({ ok: false, error: 'invalid usertoken' }, { status: 400 })
  }

  // Contact-matching keys off the phone tail; a non-phone usertoken (a
  // compromised bridge relaying junk) must not attach scans to arbitrary
  // members. Reject the whole batch if the resolved usertoken isn't phone-shaped
  // (security audit M1). Leave the request pending so a corrected retry works.
  if (!isPhoneShaped(telHp)) {
    logWarn('bridge-inbody-backfill-ingest', 'rejected non-phone usertoken', { requestId, bridgeId: bridge.bridgeId })
    return NextResponse.json({ ok: false, error: 'invalid usertoken' }, { status: 400 })
  }

  const scans = Array.isArray(body.scans) ? body.scans.slice(0, MAX_SCANS) : []
  let ingested = 0
  let duplicates = 0
  for (const s of scans) {
    try {
      const result = await ingestScan(db, {
        telHp,
        testDatetime: s?.datetimes,
        raw: s?.raw,
        locationId: bridge.locationId,
        // Linked to the contact the request was made for, or to nobody.
        onlyContactId: req.contact_id || undefined,
      })
      if (result.ok) ingested += 1
      if (result.ok && result.duplicate) duplicates += 1
    } catch (err) {
      logWarn('bridge-inbody-backfill-ingest', 'scan failed', { err: err?.message || err, requestId })
    }
  }

  await db
    .from('inbody_backfill_requests')
    .update({
      status: 'done',
      processed_at: new Date().toISOString(),
      scans_found: scans.length,
      scans_ingested: ingested,
      location_id: bridge.locationId,
      error: null,
    })
    .eq('id', requestId)

  return NextResponse.json({ ok: true, found: scans.length, ingested, duplicates })
}
