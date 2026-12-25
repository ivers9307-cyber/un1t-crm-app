'use client'
import { DoorOpen, Snowflake, CreditCard, FileCheck, Activity } from 'lucide-react'
import { StatusChip, worstOf, isUnread, UnreadableNote, linkBtn, HubCard, SectionHead, HubActions, FACTS, CARD_GRID } from './parts'

export default function MasterCards({ rows, nameById, scopeTag, connTag, onManage: setManaging }) {
  const { unifi, climate, bca } = rows
  return (
    <>
      {/* ══ Tier 3 — Master view (hidden from tenants) ══
          B4: the hub is now owner-visible, so this master-only tier —
          UN1T studio customisation (UniFi/Climate) + org-gated/excluded
          cards — is rendered ONLY for masters. Without this gate an
          owner would see a section literally headed "Only you see this
          section". Data is org-scoped upstream regardless. */}
      <SectionHead
        title="Master view · hidden from tenants"
        hidden
        sub="Org-gated, excluded, or UN1T studio customisation. Tenants never see these cards; platform OAuth apps (Garmin, Apple Health) stay in /settings/service-credentials."
      />
      <div className={CARD_GRID}>

        {/* UniFi Access */}
        <HubCard
          icon={DoorOpen}
          title="UniFi Access"
          locTag={connTag(unifi, isUnread(unifi) ? scopeTag(unifi) : null)}
          provider="Door access · gym entry"
          chip={<StatusChip status={worstOf(unifi.map((r) => r.status))} />}
        >
          {isUnread(unifi) ? (
            <UnreadableNote what="UniFi Access" />
          ) : (
          <>
          <div className={FACTS}>
            <p>UN1T studio customisation · not offered to tenants</p>
            {unifi.map((r) => r.lastError && <p key={r.locationId} className="text-un1t-danger">{r.lastError}</p>)}
          </div>
          <HubActions>
            {unifi.slice(0, 1).map((r) => (
              <button
                key={r.locationId}
                type="button"
                onClick={() => setManaging({ cardKey: 'unifi', locationId: r.locationId })}
                className={linkBtn()}
              >
                Manage
              </button>
            ))}
          </HubActions>
          </>
          )}
        </HubCard>

        {/* Climate devices */}
        <HubCard
          icon={Snowflake}
          title="Climate devices"
          locTag={climate.length ? nameById[climate[0].locationId] : null}
          provider={climate[0]?.vendors?.map((v) => (v.vendor === 'thinq' ? 'LG ThinQ' : 'Sensibo')).join(' + ') || 'Sensibo · LG ThinQ'}
          chip={<StatusChip status={worstOf(climate.map((r) => r.status))} />}
        >
          {isUnread(climate) ? (
            <UnreadableNote what="climate devices" />
          ) : (
          <>
          <div className={FACTS}>
            <p>UN1T studio customisation · not offered to tenants</p>
            {climate.flatMap((r) => r.vendors.filter((v) => v.lastError).map((v) => (
              <p key={`${r.locationId}-${v.vendor}`} className="text-un1t-danger">{v.lastError}</p>
            )))}
          </div>
          <HubActions>
            {climate.slice(0, 1).map((r) => (
              <button
                key={r.locationId}
                type="button"
                onClick={() => setManaging({ cardKey: 'climate', locationId: r.locationId })}
                className={linkBtn()}
              >
                Manage
              </button>
            ))}
          </HubActions>
          </>
          )}
        </HubCard>

        {/* Revolut Merchant — org-gated, static */}
        <HubCard
          icon={CreditCard}
          title="Revolut Merchant"
          provider="Car deposits · pay.ccfautos.com"
          chip={<StatusChip status="not_connected" label="CCF Autos only" />}
        >
          <p className={FACTS}>Org-gated to CCF Autos. Not offered to gym tenants.</p>
        </HubCard>

        {/* BCA Submit */}
        <HubCard
          icon={FileCheck}
          title="BCA Submit"
          provider="Vehicle auction submissions"
          chip={bca.length
            ? <StatusChip status={worstOf(bca.map((r) => r.status))} />
            : <StatusChip status="not_connected" label="CCF Autos only" />}
        >
          {isUnread(bca) ? (
            <UnreadableNote what="BCA Submit" />
          ) : (
          <>
          <p className={FACTS}>Org-gated to CCF Autos. Not offered to gym tenants.</p>
          {bca.length > 0 && (
            <HubActions>
              <button
                type="button"
                onClick={() => setManaging({ cardKey: 'bca', locationId: bca[0].locationId })}
                className={linkBtn()}
              >
                Manage
              </button>
            </HubActions>
          )}
          </>
          )}
        </HubCard>

        {/* Strava — excluded from SaaS, static */}
        <HubCard
          icon={Activity}
          title="Strava"
          provider="Workout export for members"
          chip={<StatusChip status="not_connected" label="Excluded from SaaS" />}
        >
          <p className={FACTS}>
            Strava&apos;s API terms are personal-scope only; can&apos;t be resold to tenants. Stays on for UN1T&apos;s own members.
          </p>
        </HubCard>
      </div>
    </>
  )
}
