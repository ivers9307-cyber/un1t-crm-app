// TRIALPRODUCTS.2 — GET/PUT /api/locations/[id]/trial-products: which Glofox
// memberships and un1t.online products are TRIALS at this studio (plan
// docs/superpowers/plans/2026-12-02-trial-products.md).
//
//   locations.settings.trial_products = [
//     { platform: 'glofox' | 'un1t_online', product_id, plan_code, days }, …
//   ]
//
//   GET → { platform, products, options, can_edit }
//         products: the saved list as stored (read tolerantly)
//         options:  the studio's own catalogue, what can be ticked
//   PUT { products } → the same shape, after the save. The list is REPLACED.
//
// Gate (the pipeline-programmes route's shape): withAuth's 'param' mode is the
// membership check (a studio the caller is not at is 404), then master or
// owner AT this studio for the write (guardMasterOrOwner). Any member may
// read: the list is configuration, not a credential.
//
// The write is checked in this order: the schema (400); every entry is on the
// studio's own platform; every entry that is NEW (not on the saved list) is in
// the studio's catalogue. The last two answer 400 "Those are not this studio's
// products." An entry already saved may stay after its product has left the
// catalogue, so an owner can still save the rest of the list. The settings
// jsonb is merged through mergeLocationSettings (SETTINGSWIPE.1), and the
// saved list is judged inside that merge, against the row it is about to
// write over.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { guardMasterOrOwner } from '@/lib/auth'
import { logError } from '@/lib/log'
import { validateBody } from '@/lib/validate'
import { mergeLocationSettings, settingsSaveFailure } from '@/lib/location-settings'
import { parseTrialProducts, trialProductKey, trialProductOptions, TrialProductsSchema } from '@/lib/trial-products'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MODULE = 'trial-products'
const NOT_THIS_STUDIOS = "Those are not this studio's products."

const BodySchema = z.object({ products: TrialProductsSchema })

// The studio's platform and catalogue, or a 500 response when unreadable.
async function readOptions(db, locationId) {
  try {
    return { ok: true, ...(await trialProductOptions(db, { id: locationId })) }
  } catch (err) {
    logError(MODULE, 'catalogue read failed', { locationId, err: err?.message || String(err) })
    return {
      ok: false,
      response: NextResponse.json({ success: false, error: "Could not read this studio's products just now. Try again." }, { status: 500 }),
    }
  }
}

export const GET = withAuth({ permission: null, location: 'param' }, async ({ user, db, locationId }) => {
  const { data: location, error } = await db
    .from('locations')
    .select('id, settings')
    .eq('id', locationId)
    .maybeSingle()                         // primary key; 0 rows = not found
  if (error) {
    logError(MODULE, 'location read failed', { locationId, err: error.message })
    return NextResponse.json({ success: false, error: 'Could not read the studio settings. Try again.' }, { status: 500 })
  }
  if (!location) return NextResponse.json({ success: false, error: 'Location not found' }, { status: 404 })

  const catalogue = await readOptions(db, locationId)
  if (!catalogue.ok) return catalogue.response
  return NextResponse.json({
    success: true,
    data: {
      platform: catalogue.platform,
      products: parseTrialProducts(location.settings),
      options: catalogue.options,
      can_edit: guardMasterOrOwner(user, locationId) === null,
    },
  })
})

export const PUT = withAuth({ permission: null, location: 'param' }, async ({ user, db, request, locationId }) => {
  const roleGuard = guardMasterOrOwner(user, locationId)
  if (roleGuard) {
    return NextResponse.json({ success: false, error: 'Only owners and masters can change the trial products.' }, { status: 403 })
  }

  const validation = await validateBody(request, BodySchema)
  if (!validation.ok) return validation.response
  const products = validation.data.products

  const catalogue = await readOptions(db, locationId)
  if (!catalogue.ok) return catalogue.response
  const refusal = () => NextResponse.json({ success: false, error: NOT_THIS_STUDIOS }, { status: 400 })
  if (products.some((p) => p.platform !== catalogue.platform)) return refusal()

  // Options carry no platform of their own: they are all the studio's.
  const offered = new Set(catalogue.options.map((o) => trialProductKey({ ...o, platform: catalogue.platform })))
  let foreign = false
  const result = await mergeLocationSettings(db, locationId, (current) => {
    const saved = new Set(parseTrialProducts(current).map(trialProductKey))
    foreign = products.some((p) => !saved.has(trialProductKey(p)) && !offered.has(trialProductKey(p)))
    if (foreign) return null               // nothing written
    return { ...current, trial_products: products }
  }, { scope: MODULE })
  if (!result.ok) return settingsSaveFailure(result)
  if (foreign) return refusal()

  return NextResponse.json({
    success: true,
    data: {
      platform: catalogue.platform,
      products: parseTrialProducts(result.settings),
      options: catalogue.options,
      can_edit: true,
    },
  })
})
