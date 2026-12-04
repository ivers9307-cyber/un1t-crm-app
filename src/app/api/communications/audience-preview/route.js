// FILTER-B.6 — "show me who matches".
//
// Until this route, only a COUNT existed anywhere in the product: no surface
// listed which contacts a filter selects, so the only way to check an audience
// was to send to it. This is the single change most likely to have caught the
// 8 August mis-targeting before it went out.
//
// Two properties are load-bearing, and neither is optional:
//
//  1. SAME QUERY PATH. The preview never builds its own query. It calls
//     buildEligibleAudienceQuery, which delegates to the per-channel SEND
//     builder — buildAudienceQueryAsync for email, buildWhatsAppAudienceAsync
//     for WhatsApp — and the count route's
//     will-receive number comes from the same call. A preview that disagreed
//     with the send would be worse than no preview: it would manufacture
//     false confidence in the exact moment an operator is checking their work.
//
//  2. IT RETURNS CUSTOMER PII. Service-role routes bypass RLS entirely
//     (CLAUDE.md), so the tenant boundary is app code or it does not exist:
//     assertLocationAccessOr404, which 404s rather than 403s so location ids
//     cannot be enumerated. Rows are paginated (≤50) and masked, and there is
//     deliberately NO export — an export of a marketing audience is a
//     different feature with different consent implications.

import { z } from 'zod'
import { NextResponse } from 'next/server'
import { assertLocationAccessOr404 } from '@/lib/auth'
import { withAuth } from '@/lib/with-auth'
import { logError } from '@/lib/log'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { buildEligibleAudienceQuery } from '@/lib/audience-eligibility'
import { canReadAudienceAt } from '@/lib/audience-access'
import { toPreviewRow, PREVIEW_COLUMNS, PREVIEW_PAGE_SIZE, PREVIEW_MAX_PAGE_SIZE } from '@/lib/audience-preview'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Schema = z.object({
  location_id: uuidLike,
  audience_filter: z.unknown().optional(),
  channel: z.enum(['whatsapp', 'email']).optional(),
  limit: z.coerce.number().int().positive().optional(),
  offset: z.coerce.number().int().min(0).optional(),
})

// withAuth only signs the caller in; the body and the studio (404) run by hand,
// in their old order. The audience comes from the send builder, unchanged.
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request }) => {

  const validation = await validateBody(request, Schema)
  if (!validation.ok) return validation.response
  const { location_id, audience_filter, channel, limit, offset } = validation.data

  // PII gate, before a single row is read. 404 not 403 — see CLAUDE.md.
  const guard = assertLocationAccessOr404(user, location_id)
  if (guard) return guard
  // Membership is not the permission: the audience belongs to the screen that
  // builds it (WhatsApp, Email, or the sequence builder's Email or WhatsApp),
  // judged at this studio.
  if (!canReadAudienceAt(user, location_id, channel || null)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  // A preview is a spot-check. Clamping the page is what keeps this from
  // quietly becoming the export it must not be.
  const pageSize = Math.min(Number(limit) || PREVIEW_PAGE_SIZE, PREVIEW_MAX_PAGE_SIZE)
  const start = Math.max(Number(offset) || 0, 0)

  const filter = audience_filter || { logic: 'and', filters: [] }

  try {
    // count:'exact' rides the FIRST select() inside the send builder, so the
    // page and the total come from ONE query — they cannot disagree with each
    // other, and neither can disagree with the send.
    const { query } = await buildEligibleAudienceQuery({
      db,
      channel: channel || null,
      filter,
      locationId: location_id,
      columns: PREVIEW_COLUMNS,
      selectOpts: { count: 'exact' },
    })
    // Deterministic order, or page 2 can repeat or skip people.
    const { data, count, error } = await query
      .order('id', { ascending: true })
      .range(start, start + pageSize - 1)
    if (error) {
      logError('audience-preview', 'preview query failed', { locationId: location_id, err: error })
      return NextResponse.json({ success: false, error: 'Could not preview audience' }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      data: {
        rows: (data || []).map(r => toPreviewRow(r, channel || null)),
        total: count || 0,
        offset: start,
        limit: pageSize,
        channel: channel || null,
        // Say out loud which question this answers. With a channel these are
        // the people who would ACTUALLY receive the send (consent + status +
        // suppression applied); without one it is the match set — which is
        // the only honest answer for a sequence, whose audience is a
        // continuing condition rather than a recipient list (SEQEXIT.1).
        basis: channel ? 'will_receive' : 'matching',
      },
    })
  } catch (e) {
    // InvalidAudienceFilterError on a non-whitelisted (field, op) is the
    // operator's filter being wrong, not the server failing — 400, not 500,
    // and its words are ours. Anything else is logged and answered fixed.
    if (e?.name === 'InvalidAudienceFilterError' && e.message) {
      return NextResponse.json({ success: false, error: e.message }, { status: 400 })
    }
    logError('audience-preview', 'preview build failed', { locationId: location_id, err: e?.message || String(e) })
    return NextResponse.json({ success: false, error: 'Could not preview audience' }, { status: 400 })
  }
})
