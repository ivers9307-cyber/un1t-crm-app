// CC.2 — the "who they are" rail of the command-centre contact page:
// linked accounts, the Person card (emails/phones, cross-account when
// grouped, plus label and visit origin; CARDLENS.3), the Glofox
// membership card, and marketing preferences. Server component — cards moved verbatim from the old
// Overview / Admin tabs.

import { Mail, Phone } from 'lucide-react'
import { Card, Tag } from '@/components/ui'
import LinkedAccountsCard from '@/components/LinkedAccountsCard'
import ContactMarketingPreferencesCard from '@/components/ContactMarketingPreferencesCard'
import GlofoxProfileCard from './GlofoxProfileCard'
import ContactStudiosCard from './ContactStudiosCard'
import Un1tPaymentsCard from './Un1tPaymentsCard'
import StudioMembershipCard from './StudioMembershipCard'
import ChangePrimaryStudio from './ChangePrimaryStudio'
import StudioConsentCard from './StudioConsentCard'
import { visitOriginLabel } from '@/lib/visit-origin'
import { zoneForStudio } from '@/lib/record-time'
import { Fact } from './profile-ui'

// CONTACTDATES.1 — `zones` (location id → zone, the page's one batched read),
// `timezone` (the contact's home studio zone) and `viewerZone` (the viewer's
// active studio) reach every card here, so each date is on its studio's clock.
export default function ContactWhoRail({ contact, person, identityEmails, identityPhones, canEditPrefs, canLinkAccounts = false, contactStudios = [], canReadStudioCards = false, canRehome = false, un1tBilling = { studios: [] }, glofoxMode, memberships = [], actingId = null, lensAll = false, studioConsent = null, zones = null, timezone = null, viewerZone = null }) {
  // CARDLENS.8 — a person at two or more studios gets one membership card per
  // studio (the acting one, or every one under All studios) in place of the
  // Studios, un1t.online payments and Glofox cards; the strip above the page
  // lists the studios. A one-studio person keeps the old cards.
  const multi = Array.isArray(memberships) && memberships.length >= 2
  const acting = memberships.find((m) => m.locationId === actingId)
  const shown = lensAll || !acting ? memberships : [acting]
  const billingByLoc = new Map((un1tBilling?.studios || []).map((b) => [b.locationId, b]))

  return (
    <>
      {/* PERSON-LINK.1 — linked accounts (or "not linked" CTA when single). */}
      <LinkedAccountsCard person={person} contactId={contact.id} locationId={contact.location_id} canManage={canLinkAccounts} zones={zones} timezone={timezone} />

      {/* CARDLENS.3 — one Person card: emails + phones (deduped across the
          group when linked), then the CRM-native rows the header does not
          already carry (source and created date live in the header line). */}
      <Card title="Person">
        <div className="space-y-2">
          {identityEmails.length === 0 && identityPhones.length === 0 && (
            <p className="text-sm text-un1t-subtle">No contact details</p>
          )}
          {identityEmails.map((e) => (
            <div key={`em-${e.value}`} className="flex items-center gap-2 text-sm text-un1t-text">
              <Mail size={14} aria-hidden="true" className="shrink-0 text-un1t-subtle" />
              <span className="min-w-0 truncate" title={e.value}>{e.value}</span>
              {e.contactable === false && (
                <Tag tone="rose" className="shrink-0">Not contactable</Tag>
              )}
            </div>
          ))}
          {identityPhones.map((p) => (
            <div key={`ph-${p.value}`} className="flex items-center gap-2 text-sm text-un1t-text">
              <Phone size={14} aria-hidden="true" className="shrink-0 text-un1t-subtle" />
              <span className="truncate">{p.value}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-1.5 border-t border-un1t-border pt-3">
          {/* VISIT-ORIGIN.1 — only when something is known; no "unknown" row. */}
          {visitOriginLabel(contact) && <Fact label="Came via" value={visitOriginLabel(contact)} />}
          <Fact label="Label" value={contact.label || '—'} />
        </div>
      </Card>

      {multi ? (
        <>
          {canRehome && contact?.id && contactStudios.some((r) => r?.location_id && r.location_id !== contact.location_id
            && r.location?.active !== false && r.location?.is_host_anchor !== true) && (
            <Card>
              <ChangePrimaryStudio contactId={contact.id} currentLocationId={contact.location_id} studios={contactStudios} />
            </Card>
          )}
          {shown.map((m) => (
            <StudioMembershipCard
              key={m.locationId}
              membership={m}
              contact={contact}
              glofoxMode={glofoxMode}
              un1tStudio={billingByLoc.get(m.locationId) || null}
              zone={zoneForStudio(zones, m.locationId, timezone)}
              viewerZone={viewerZone}
            />
          ))}
        </>
      ) : (
        <>
          {/* ORGCONTACTS.2 — every studio the person has a relationship with (the
              memberships card it replaced went with ORGCONTACTS.5). */}
          <ContactStudiosCard studios={contactStudios} primaryLocationId={contact?.location_id ?? null} canRehome={canRehome} contactId={contact?.id ?? null} zones={zones} timezone={timezone} />

          {/* HATCHPIPE.2 — what un1t.online says this contact owes and has paid. */}
          <Un1tPaymentsCard studios={un1tBilling?.studios} zones={zones} timezone={timezone} />

          {/* CARDLENS.1 — the page's glofoxCardMode: hidden at a studio that does not use Glofox. */}
          <GlofoxProfileCard contact={contact} mode={glofoxMode} timezone={timezone} viewerZone={viewerZone} />
        </>
      )}

      {/* CONSENT.1 — operator toggles for marketing email / SMS /
          WhatsApp. Transactional sends stay on regardless. Members of the
          contact's studio only (contactWorkGates.canReadStudioCards): the
          route 404s anyone else, e.g. a crossover viewer. */}
      {canReadStudioCards && (
        <ContactMarketingPreferencesCard
          contactId={contact.id}
          canEdit={canEditPrefs}
          glofoxMembershipStatus={contact.glofox_membership_status}
        />
      )}

      {/* CARDLENS.10 — marketing consent per studio (read-only); the page
          builds it only for a person at two or more studios the viewer can
          act at. */}
      {studioConsent && <StudioConsentCard studios={studioConsent.studios} rows={studioConsent.rows} />}
    </>
  )
}
