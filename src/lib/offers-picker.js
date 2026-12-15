// offers-picker.js — what the /offers studio picker says (OFFERSPICKER.1).
//
// The picker's hero and tab title were the Black Friday copy, typed into the
// page: in December, with gift cards the only thing on sale at both studios,
// it still read "BLACK FRIDAY HEAD START". It now reads the same rows the
// storefronts list and takes its words from the storefronts' own rule
// (pickerHero, src/lib/offers-storefront.js).
//
// OFFERSPICKER.2 — it also carries the logo for the mark above the headline.
// That mark was the letters "UN1T", typed into the page in the page's display
// type, which is not the studios' logo. The logo is the one in branding
// settings (getLocationBranding): the first storefront studio's that is set.
// Only an https address is used, the same test offersShareMetadata applies to
// a share image; with none, logoUrl is null and the page keeps its typed mark.
//
// OFFERSSNOW.1 — and whether snow is falling: it falls here while any
// storefront studio's snow is on (snowFalling), and stops when theirs does.
//
// Server-only: the studios are read through the service-role client. Only the
// OFFER_STUDIOS locations are read, so another location's offers never show.
// A read that fails is logged and leaves that part out: the picker's job is
// the studio links, and they need nothing from the database.
import { OFFER_STUDIOS, resolveOfferStudio, offersPageCopy } from '@/lib/offer-studios'
import { storefrontOffers, pickerHero, snowFalling } from '@/lib/offers-storefront'
import { getLocationBranding } from '@/lib/location-branding'
import { logWarn } from '@/lib/log'

/** The first of these studios' logos that is set, or null. Never throws. */
async function firstStudioLogo(db, studios) {
  for (const l of studios) {
    const { logoUrl } = await getLocationBranding(db, l.id)
    if (typeof logoUrl === 'string' && logoUrl.startsWith('https://')) return logoUrl
  }
  return null
}

/** The studios' active offer rows; a failed read is logged and reads as none. */
async function activeOfferRows(db, studios) {
  if (studios.length === 0) return []
  const { data, error } = await db
    .from('sale_offers')
    .select('location_id, category, active, starts_at, ends_at')
    .eq('active', true)
    .in('location_id', studios.map((l) => l.id))
  if (error) logWarn('offers', 'sale_offers unreadable for the picker', { code: error.code ?? null })
  return data || []
}

/**
 * @param {object} db  service-role client
 * @param {{ now?: Date }} [opts]
 * @returns {Promise<{ marquee: string, line1: string, line2: string, blurb: string, title: string, logoUrl: string|null, snow: boolean }>}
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

  // The offers and the logo do not depend on each other: read them together.
  const [rows, logoUrl] = await Promise.all([activeOfferRows(db, studios), firstStudioLogo(db, studios)])

  const listed = storefrontOffers(rows, now)
  const pages = studios.map((l) => ({
    copy: offersPageCopy(l),
    offers: listed.filter((o) => o.location_id === l.id),
  }))
  return { ...pickerHero(pages), logoUrl, snow: pages.some((p) => snowFalling(p.copy, now)) }
}
