// /offers — the studio picker (BLACKFRIDAY.3). Each studio has its own
// storefront at /offers/<studio> (src/lib/offer-studios.js); this page only
// points at them.
//
// OFFERSPICKER.1 — the hero and the tab title follow what the storefronts are
// selling (loadPickerHero, src/lib/offers-picker.js): gift cards alone get the
// gift hero, a sale its studio's own sale copy. They were the Black Friday
// copy, typed in here, so the page still said "BLACK FRIDAY HEAD START" in
// December with only gift cards on sale.
//
// OFFERSPICKER.2 — the mark above the headline is the studios' logo from
// branding settings (hero.logoUrl), drawn white by .ofr-logo in offers.css.
// It was the letters "UN1T" typed here; they stay only for when no logo is set.
//
// OFFERSSNOW.1 — snow falls here while a studio's snow is on (hero.snow).
import { cache } from 'react'
import Link from 'next/link'
import { createServerClient } from '@/lib/supabase'
import { OFFER_STUDIOS } from '@/lib/offer-studios'
import { offersShareMetadata } from '@/lib/offers-storefront'
import { loadPickerHero } from '@/lib/offers-picker'
import OfferMarquee from '@/components/offers/OfferMarquee'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One read per request, shared by the tab title and the page.
const pickerHero = cache(() => loadPickerHero(createServerClient()))

export async function generateMetadata() {
  const hero = await pickerHero()
  return offersShareMetadata({ title: hero.title, description: hero.blurb, siteName: 'UN1T' })
}

export default async function OffersPickerPage() {
  const hero = await pickerHero()
  const studios = Object.values(OFFER_STUDIOS)
  return (
    <main>
      <OfferMarquee text={hero.marquee.repeat(4)} snow={hero.snow} />

      <header style={{ padding: '72px 32px 56px', borderBottom: '1px solid var(--ofr-line)' }}>
        {hero.logoUrl
          ? <img src={hero.logoUrl} alt="UN1T" className="ofr-logo" decoding="async" />
          : <p className="ofr-display" style={{ fontSize: 15, letterSpacing: '.55em', marginBottom: 52 }}>UN1T</p>}
        <h1 className="ofr-display" style={{ fontSize: 'clamp(52px,9vw,104px)', lineHeight: .92, letterSpacing: '-.01em' }}>
          {hero.line1}<br /><span className="ofr-outline">{hero.line2}</span>
        </h1>
        <p style={{ marginTop: 26, maxWidth: '52ch', color: '#b5b5b5', fontSize: 16, lineHeight: 1.6 }}>
          {hero.blurb}
        </p>
      </header>

      <div style={{ padding: '48px 32px 24px' }}>
        <p className="ofr-label">Choose your studio</p>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', borderTop: '1px solid var(--ofr-line)' }}>
        {studios.map((s) => (
          <Link
            key={s.key}
            href={`/offers/${s.key}`}
            className="ofr-card"
            style={{ minHeight: 260, borderRight: '1px solid var(--ofr-line-soft)', justifyContent: 'space-between' }}
          >
            <span className="ofr-display" style={{ fontSize: 'clamp(36px,4.6vw,56px)', lineHeight: .95 }}>{s.label}</span>
            <span className="ofr-go">See the offers</span>
          </Link>
        ))}
      </div>
    </main>
  )
}
