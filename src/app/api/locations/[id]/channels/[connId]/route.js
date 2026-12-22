import { createServerClient } from '@/lib/supabase'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser, assertLocationAccess, hasRoleAtLocation } from '@/lib/auth'
import { MANAGER_ROLES } from '@/lib/schemas'
import {
  maskConnectionRow, buildConnectionPatch, SUPPORTED_PLATFORMS,
  externalAccountHeldElsewhere, ACCOUNT_CONNECTED_ELSEWHERE,
  isWrongInstagramToken, WRONG_INSTAGRAM_TOKEN,
} from '@/lib/agent/channels'
import { validateBody } from '@/lib/validate'
import { canEditMiaSettings } from '@/lib/agent/settings-access'

// MIANITS (Richard's call, 30 Sep) — Mia's on/off switch for a channel
// (agent_enabled) is owner-only, like Mia's settings: canEditMiaSettings at the
// target. Only a CHANGE to it is gated; every other field keeps the
// MANAGER_ROLES gate, and a form echoing the stored value unchanged passes.
// DELETE is not gated here: removing a connection is channel management.
const MIA_SWITCH_OWNER_ONLY = 'Only an owner can switch the customer agent on or off for a channel.'

// UN1THARD.5 — this route manages the connections its sibling POST creates
// (SUPPORTED_PLATFORMS: Instagram, Messenger) and nothing else.
// channel_connections also holds the registry rows that have their own,
// stricter routes: un1t.online (/api/locations/[id]/un1t-online: owner or
// master, token fingerprint, studio check), Glofox, UniFi, Sensibo, ThinQ,
// BCA, Shelly, Sonos. A manager could PATCH or DELETE those here, past the
// owner gate and the dedicated route's checks (a deleted un1t.online row stops
// Hatch's sync). They are refused with a 409 that says where they are managed.
const NOT_MANAGED_HERE = (platform) =>
  `The ${platform} connection is managed in Settings → Integrations, not here.`

const ChannelPatchSchema = z.object({
  label: z.string().optional(),
  external_account_id: z.string().nullable().optional(),
  page_id: z.string().nullable().optional(),
  app_id: z.string().nullable().optional(),
  display_name: z.string().nullable().optional(),
  is_active: z.boolean().optional(),
  agent_enabled: z.boolean().optional(),
}).passthrough()

// LOCFIX-ROLEGATE.1 — both handlers judge the role AT params.id, never via
// `user.role`. That field resolves at the caller's ACTIVE location (with a
// highest-role-anywhere fallback in auth.js), while these writes land on the
// path-param location — so the old single `allowed` boolean
// (`user.role === 'master' || (MANAGER_ROLES.includes(user.role) && member)`)
// let a manager at studio A who is plain STAFF at studio B repoint B's
// connection at their own IG account, flip `agent_enabled`, or delete the row
// outright and silence B's DMs, with a 200: membership was judged at the
// target but the ROLE was judged at A.
//
// The boolean is split into the two questions it was conflating, in the #1589
// email-copy order: MEMBERSHIP (assertLocationAccess) then the role AT THAT
// TARGET. The membership half now answers the guard's own copy — "Forbidden —
// location not in your assignments" instead of the generic "Forbidden" — an
// intended, more informative change; the ROLE miss keeps this route's
// "Forbidden". Tier is MANAGER_ROLES (head_coach INCLUDED), deliberately wider
// than the ['master','owner','manager'] the stripe-connect routes use.

// PATCH /api/locations/[id]/channels/[connId] — update a connection.
// Secrets are only overwritten when a fresh value is supplied (a masked
// echo or blank leaves the stored secret untouched).
export async function PATCH(request, props) {
  const params = await props.params
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const { id: locationId, connId } = params
  const guard = assertLocationAccess(user, locationId)
  if (guard) return guard
  if (!hasRoleAtLocation(user, locationId, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  const validation = await validateBody(request, ChannelPatchSchema)
  if (!validation.ok) return validation.response
  const body = validation.data
  const db = createServerClient()

  // Look up the row's platform for the one-active deactivation step, its
  // agent_enabled for the owner-only switch, and its account id and switch
  // for the one-studio-per-account check.
  const { data: existing } = await db.from('channel_connections')
    .select('platform, agent_enabled, external_account_id, is_active')
    .eq('id', connId)
    .eq('location_id', locationId)
    .maybeSingle()
  if (!existing) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  if (!SUPPORTED_PLATFORMS.includes(existing.platform)) {
    return NextResponse.json({ success: false, error: NOT_MANAGED_HERE(existing.platform) }, { status: 409 })
  }
  if (typeof body.agent_enabled === 'boolean' && body.agent_enabled !== !!existing.agent_enabled &&
      !canEditMiaSettings(user, locationId)) {
    return NextResponse.json({ success: false, error: MIA_SWITCH_OWNER_ONLY }, { status: 403 })
  }
  if (isWrongInstagramToken(existing.platform, body.access_token)) {
    return NextResponse.json({ success: false, code: 'wrong_token_kind', error: WRONG_INSTAGRAM_TOKEN }, { status: 400 })
  }

  // An account id is active at one studio only: inbound messages find their
  // studio by it. Judged only when this save changes the id or switches the
  // row on, so an edit that leaves both as they are is never refused. A check
  // that could not be made refuses the save.
  const nextAccountId = body.external_account_id !== undefined ? body.external_account_id : existing.external_account_id
  const nextActive = typeof body.is_active === 'boolean' ? body.is_active : !!existing.is_active
  const claimsAccount = nextAccountId !== existing.external_account_id || (nextActive && !existing.is_active)
  if (nextActive && nextAccountId && claimsAccount) {
    const claim = await externalAccountHeldElsewhere(db, {
      platform: existing.platform, externalAccountId: nextAccountId, locationId,
    })
    if (claim.error) {
      return NextResponse.json({ success: false, error: 'Could not check the account id. Try again.' }, { status: 500 })
    }
    if (claim.held) {
      return NextResponse.json({ success: false, code: 'account_connected_elsewhere', error: ACCOUNT_CONNECTED_ELSEWHERE }, { status: 409 })
    }
  }

  const patch = buildConnectionPatch(body, {
    fields: ['label', 'external_account_id', 'page_id', 'app_id', 'display_name', 'is_active', 'agent_enabled'],
  })
  patch.updated_at = new Date().toISOString()
  patch.updated_by = user.id

  // If re-activating this row, clear any other active row for the platform.
  if (patch.is_active === true) {
    await db.from('channel_connections')
      .update({ is_active: false })
      .eq('location_id', locationId)
      .eq('platform', existing.platform)
      .eq('is_active', true)
      .neq('id', connId)
  }

  const { data, error } = await db.from('channel_connections')
    .update(patch)
    .eq('id', connId)
    .eq('location_id', locationId)
    .select()
    .single()
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })

  return NextResponse.json({ success: true, connection: maskConnectionRow(data) })
}

// DELETE /api/locations/[id]/channels/[connId]
export async function DELETE(request, props) {
  const params = await props.params
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const { id: locationId, connId } = params
  const guard = assertLocationAccess(user, locationId)
  if (guard) return guard
  if (!hasRoleAtLocation(user, locationId, MANAGER_ROLES)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  const db = createServerClient()
  // Which platform this row is decides whether this route may remove it.
  const { data: existing, error: readError } = await db.from('channel_connections')
    .select('platform')
    .eq('id', connId)
    .eq('location_id', locationId)
    .maybeSingle()
  if (readError) return NextResponse.json({ success: false, error: 'Could not read the connection.' }, { status: 500 })
  if (!existing) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  if (!SUPPORTED_PLATFORMS.includes(existing.platform)) {
    return NextResponse.json({ success: false, error: NOT_MANAGED_HERE(existing.platform) }, { status: 409 })
  }

  const { error } = await db.from('channel_connections')
    .delete()
    .eq('id', connId)
    .eq('location_id', locationId)
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })

  return NextResponse.json({ success: true })
}
