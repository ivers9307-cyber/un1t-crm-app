// offers-picker.js — what the /offers studio picker says (OFFERSPICKER.1).
//
// The picker's hero and tab title were the Black Friday copy, typed into the
// page: in December, with gift cards the only thing on sale at both studios,
// it still read "BLACK FRIDAY HEAD START". It now reads the same rows the
// storefronts list and takes its words from the storefronts' own rule
// (pickerHero, src/lib/offers-storefront.js).
//
// Server-only: the studios are read through the service-role client. Only the
// OFFER_STUDIOS locations are read, so another location's offers never show.
// A read that fails is logged and leaves that part out: the picker's job is
// the studio links, and they need nothing from the database.
import { OFFER_STUDIOS, resolveOfferStudio, offersPageCopy } from '@/lib/offer-studios'
import { storefrontOffers, pickerHero } from '@/lib/offers-storefront'
import { logWarn } from '@/lib/log'

/**
 * @param {object} db  service-role client
 * @param {{ now?: Date }} [opts]
 * @returns {Promise<{ marquee: string, line1: string, line2: string, blurb: string, title: string }>}
 */
export async function loadPickerHero(db, { now = new Date() } = {}) {
  const studios = []
  for (const studio of Object.values(OFFER_STUDIOS)) {
    try {
      const resolved = await resolveOfferStudio(db, studio.key)
      if (resolved) studios.push(resolved.location)
    } catch (e) {
      logWarn('offers', 'studio unreadable for the picker', { studio: studio.key, code: e?.code ?? null })
    }
  }

  let rows = []
  if (studios.length > 0) {
    const { data, error } = await db
      .from('sale_offers')
      .select('location_id, category, active, starts_at, ends_at')
      .eq('active', true)
      .in('location_id', studios.map((l) => l.id))
    if (error) logWarn('offers', 'sale_offers unreadable for the picker', { code: error.code ?? null })
    rows = data || []
  }

  const listed = storefrontOffers(rows, now)
  return pickerHero(studios.map((l) => ({
    copy: offersPageCopy(l),
    offers: listed.filter((o) => o.location_id === l.id),
  })))
}
