'use client'

// PERF.7 — the public landing page's widgets and edit tools, each in its own
// chunk, so a visitor downloads only what the page renders. These wrappers live
// in a client module because `ssr: false` is only legal in one.
//
// Visitor widgets keep server rendering: their markup is still in the HTML.
// Staff edit tools render only in the editor's preview, so they skip it.
// Import these from here, never statically (tests/landing-page-weight.test.js).

import dynamic from 'next/dynamic'

export const BookingWidget = dynamic(() => import('@/components/BookingWidget'))
export const RaceSignupWidget = dynamic(() => import('@/components/RaceSignupWidget'))
export const WaitlistWidget = dynamic(() => import('@/components/WaitlistWidget'))
export const ClassFunnel = dynamic(() => import('@/components/ClassFunnel'))
export const PaidTrialFunnel = dynamic(() => import('./PaidTrialFunnel'))
export const CampaignFunnel = dynamic(() => import('./CampaignFunnel'))
export const CorpPromoFunnel = dynamic(() => import('./CorpPromoFunnel'))

export const EditModeOverlay = dynamic(() => import('./EditModeOverlay'), { ssr: false })
export const EditableImage = dynamic(() => import('./EditableImage'), { ssr: false })
export const HeroMediaTools = dynamic(() => import('./HeroMediaTools'), { ssr: false })
export const LogoSwapper = dynamic(() => import('./LogoSwapper'), { ssr: false })
