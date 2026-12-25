'use client'
import Link from 'next/link'
import { Bot, Mail, Bell } from 'lucide-react'
import { CHIP_LABELS, StatusChip, isUnread, UnreadableNote, linkBtn, HubCard, SectionHead, HubRows, HubProblem, HubActions, FACTS, CARD_GRID } from './parts'
import { EMAIL_CHIP_LABELS, emailCardStatus, emailDetail } from './details'

export default function PlatformCards({ agent, email, nameById }) {
  return (
    <>
      {/* ══ Tier 2 — Managed by the platform ══ */}
      <SectionHead
        title="Managed by the platform"
        sub="These run for every gym out of the box. Nothing to connect; shown here so you can see health at a glance."
      />
      <div className={CARD_GRID}>

        {/* AI agent */}
        <HubCard
          icon={Bot}
          title="AI agent"
          provider="Answers WhatsApp & Instagram, books classes"
          chip={<StatusChip status="platform" />}
        >
          <div className={FACTS}>
            {agent.map((r) => (
              <p key={r.locationId}>
                {nameById[r.locationId]}:{' '}
                {r.mode === 'live' && <span className="font-medium text-tone-mint-ink">live{r.agentName ? ` as ${r.agentName}` : ''}</span>}
                {r.mode === 'test' && <span className="font-medium text-tone-apricot-ink">test mode (allow-list only)</span>}
                {r.mode === 'off' && 'off'}
              </p>
            ))}
          </div>
          <HubActions>
            <Link href="/settings/customer-agent" className={linkBtn()}>Agent settings</Link>
            <Link href="/communications/inbox" className={linkBtn()}>Conversations</Link>
          </HubActions>
        </HubCard>

        {/* Email delivery — reflects each org's tenant sending-domain state (INTEG-B3) */}
        <HubCard
          icon={Mail}
          title="Email delivery"
          provider="Receipts, confirmations, campaigns"
          chip={<StatusChip status={emailCardStatus(email)} label={email.length === 0 ? CHIP_LABELS.platform : EMAIL_CHIP_LABELS[emailCardStatus(email)]} />}
        >
          {isUnread(email) ? (
            <UnreadableNote what="email delivery" />
          ) : email.length === 0 ? (
            <p className={FACTS}>Sending via the platform email account</p>
          ) : (
            <HubRows>
              {email.map((e) => {
                const showOrg = email.length > 1 && e.orgName
                const attention = e.status === 'error' || e.status === 'action_needed'
                return (
                  <div key={e.organizationId} className="space-y-2 py-2.5 last:pb-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {showOrg && <span className="font-semibold text-un1t-text">{e.orgName}</span>}
                      <span className="min-w-0 flex-[1_1_170px] break-words text-un1t-subtle">{emailDetail(e)}</span>
                      <StatusChip status={e.status} label={EMAIL_CHIP_LABELS[e.status]} />
                    </div>
                    {e.status === 'error' && e.lastError && (
                      <HubProblem>{e.lastError}</HubProblem>
                    )}
                    <div className="flex gap-2">
                      <Link href={e.href} className={linkBtn(attention)}>
                        {e.status === 'platform' ? 'Set up domain' : 'Open'}
                      </Link>
                    </div>
                  </div>
                )
              })}
            </HubRows>
          )}
        </HubCard>

        {/* Push notifications */}
        <HubCard
          icon={Bell}
          title="Push notifications"
          provider="Staff app & member app"
          chip={<StatusChip status="platform" />}
        >
          <p className={FACTS}>Delivered via the platform&apos;s push service</p>
        </HubCard>
      </div>
    </>
  )
}
