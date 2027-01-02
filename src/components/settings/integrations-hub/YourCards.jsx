'use client'
import Link from 'next/link'
import { Zap, MessageCircle, Landmark, Megaphone, Plug, Music2, Activity, Users, Wallet } from 'lucide-react'
import { Instagram as InstagramIcon } from '@/components/icons/InstagramIcon'
import AgentAccessCard from '../AgentAccessCard'
import { StatusChip, worstOf, isUnread, RetryButton, UnreadableNote, fmtDate, Meter, linkBtn, HubCard, SectionHead, HubRows, HubRow, HubProblem, HubActions, FACTS, CARD_GRID } from './parts'
import { shellyDetail, shellyContext, MEMBERSHIP_CHIP_LABELS, membershipDetail, paymentsDetail } from './details'

export default function YourCards({ rows, data, scope, locations, nameById, scopeTag, connTag, numberOrgs, managedOrgs, onManage: setManaging }) {
  const { membershipSource, glofox, un1tOnline, whatsapp, instagram, xero, payments, ads, shelly } = rows
  return (
    <>
      {/* ══ Tier 1 — Your integrations ══ */}
      <SectionHead
        title="Your integrations"
        sub="Connect, test and disconnect these yourself. Connecting is owner-only; other staff see read-only health. Anything that needs you shows up in the strip above."
      />
      <div className={CARD_GRID}>

        {/* Membership source (INTEGONE.1) — which system holds memberships at
            each location. First: Glofox and un1t.online hang off it. */}
        {membershipSource.length > 0 && (
          <HubCard
            icon={Users}
            title="Membership source"
            locTag={scopeTag(membershipSource)}
            provider="Where memberships, credits and bookings are read from"
            chip={(() => {
              const s = worstOf(membershipSource.map((r) => r.status))
              return <StatusChip status={s} label={MEMBERSHIP_CHIP_LABELS[s]} />
            })()}
          >
            <HubRows>
              {membershipSource.map((r) => (
                <HubRow
                  key={r.locationId}
                  name={nameById[r.locationId]}
                  detail={membershipDetail(r)}
                  tone={r.status === 'unknown' || r.status === 'action_needed' ? 'look' : undefined}
                >
                  {r.status === 'unknown' ? (
                    <RetryButton id={`membership-source-${r.locationId}`} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setManaging({ cardKey: 'membership-source', locationId: r.locationId })}
                      className={linkBtn(r.status === 'action_needed')}
                    >
                      Manage
                    </button>
                  )}
                </HubRow>
              ))}
            </HubRows>
          </HubCard>
        )}

        {/* Glofox — per-location rows */}
        <HubCard
          icon={Zap}
          title="Glofox"
          locTag={scopeTag(glofox)}
          provider="Bookings, members & payments sync"
          chip={<StatusChip status={worstOf(glofox.map((r) => r.status))} />}
        >
          {isUnread(glofox) ? (
            <UnreadableNote what="Glofox" />
          ) : (
          <HubRows>
            {glofox.map((r) => (
              <HubRow
                key={r.locationId}
                name={nameById[r.locationId]}
                detail={r.status === 'not_connected'
                  ? 'Not connected'
                  : <>Branch {r.branchId ? `${String(r.branchId).slice(0, 6)}…${String(r.branchId).slice(-4)}` : '—'}{r.lastOkAt ? ` · last OK ${fmtDate(r.lastOkAt)}` : ''}</>}
              >
                <button
                  type="button"
                  onClick={() => setManaging({ cardKey: 'glofox', locationId: r.locationId })}
                  className={linkBtn()}
                >
                  {r.status === 'not_connected' ? 'Connect' : 'Manage'}
                </button>
              </HubRow>
            ))}
          </HubRows>
          )}
        </HubCard>

        {/* un1t.online — Hatch Street's gym platform; a read-only sync with an
            API token pasted in its Manage drawer (INTEGONE.1: the drawer hosts
            the location's un1t.online tab) */}
        {un1tOnline.length > 0 && (
          <HubCard
            icon={Activity}
            title="un1t.online"
            locTag={scopeTag(un1tOnline)}
            provider="Members, subscriptions, payments & bookings (read-only)"
            chip={<StatusChip status={worstOf(un1tOnline.map((r) => r.status))} />}
          >
            <HubRows>
              {un1tOnline.map((r) => (
                <HubRow
                  key={r.locationId}
                  name={nameById[r.locationId]}
                  detail={r.status === 'not_connected' ? 'Not connected' : (
                      <>
                        {r.studioTitle ? `${r.studioTitle}` : 'Connected'}
                        {r.lastOkAt ? ` · last OK ${fmtDate(r.lastOkAt)}` : ''}
                        {r.tokenExpiresAt ? ` · token expires ${fmtDate(r.tokenExpiresAt)}` : ''}
                        {r.lastError ? ` · ${r.lastError}` : ''}
                      </>
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setManaging({ cardKey: 'un1t-online', locationId: r.locationId })}
                    className={linkBtn()}
                  >
                    {r.status === 'not_connected' ? 'Connect' : 'Manage'}
                  </button>
                </HubRow>
              ))}
            </HubRows>
          </HubCard>
        )}

        {/* WhatsApp — per-location numbers + tier budget meter */}
        <HubCard
          icon={MessageCircle}
          title="WhatsApp"
          locTag={scopeTag(whatsapp)}
          provider="Meta Cloud API · Embedded Signup"
          chip={<StatusChip status={worstOf(whatsapp.map((r) => r.status))} />}
          action={numberOrgs.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {numberOrgs.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setManaging({ cardKey: 'whatsapp-numbers', orgId: o.id })}
                  // A long company name wraps on a phone, it does not widen the page.
                  className={`${linkBtn()} max-md:h-auto max-md:max-w-full max-md:shrink max-md:whitespace-normal max-md:py-2 max-md:text-left`}
                >
                  {managedOrgs.length > 1 && o.name ? `Organisation numbers · ${o.name}` : 'Organisation numbers'}
                </button>
              ))}
            </div>
          ) : null}
        >
          {isUnread(whatsapp) ? (
            <UnreadableNote what="WhatsApp" />
          ) : (
          <HubRows>
            {whatsapp.map((r) => (
              <HubRow
                key={r.locationId}
                name={nameById[r.locationId]}
                detail={r.numbers.length === 0
                  ? 'No number yet'
                  : r.numbers.map((n) => (n.displayPhone ? `${n.displayPhone} “${n.label}”` : n.label)).join(' · ')}
                below={(
                  <>
                    {r.numbers.filter((n) => n.message).map((n) => <HubProblem key={n.id}>{n.message}</HubProblem>)}
                    {r.budget && (
                      <Meter
                        label={`Business-initiated conversations · rolling 24h (${(r.budget.tier || '').replace('TIER_', 'Tier ')})`}
                        value={r.budget.used}
                        max={r.budget.limit}
                        warn={r.budget.remaining / Math.max(1, r.budget.limit) < 0.2}
                      />
                    )}
                  </>
                )}
              >
                <button
                  type="button"
                  onClick={() => setManaging({ cardKey: 'whatsapp', locationId: r.locationId })}
                  className={linkBtn()}
                >
                  {r.numbers.length === 0 ? 'Connect' : 'Manage'}
                </button>
              </HubRow>
            ))}
          </HubRows>
          )}
        </HubCard>

        {/* MCP.1 — Agent access: the organisation's MCP switch, one card per
            organisation the viewer administers (managedOrgs). Page-supplied
            `mcp` is undefined for a caller that did not load it: no card. */}
        {numberOrgs.filter((o) => o.mcp !== undefined).map((o) => (
          <AgentAccessCard key={`agent-access-${o.id}`} organization={o} mcp={o.mcp} agents={o.agents} canManage />
        ))}

        {/* Instagram */}
        <HubCard
          icon={InstagramIcon}
          title="Instagram"
          locTag={connTag(instagram, scopeTag(instagram))}
          provider={instagram[0]?.displayName ? `${instagram[0].displayName} · Instagram DMs` : 'Instagram DMs'}
          chip={<StatusChip status={worstOf(instagram.map((r) => r.status))} />}
        >
          {isUnread(instagram) ? (
            <UnreadableNote what="Instagram" />
          ) : instagram.length === 0 ? (
            <>
              <p className={FACTS}>No Instagram connection{scope === 'all' ? '' : ' at this location'} yet.</p>
              <HubActions>
                {(scope === 'all' ? locations : locations.filter((l) => l.id === scope)).slice(0, 1).map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setManaging({ cardKey: 'instagram', locationId: l.id })}
                    className={linkBtn(true)}
                  >
                    Connect
                  </button>
                ))}
              </HubActions>
            </>
          ) : instagram.map((r) => (
            <div key={r.locationId} className="space-y-2">
              <div className={FACTS}>
                {r.lastOkAt && <p>Last activity {fmtDate(r.lastOkAt)}</p>}
                {r.lastError && <p className="text-un1t-danger">{r.lastError}</p>}
              </div>
              {r.tokenDaysLeft != null && (
                <Meter
                  label="Token lifetime (60 days)"
                  value={Math.max(0, 60 - Math.max(0, r.tokenDaysLeft))}
                  max={60}
                  warn={r.tokenDaysLeft <= data.expirySoonDays}
                />
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setManaging({ cardKey: 'instagram', locationId: r.locationId })}
                  className={linkBtn(r.status !== 'connected')}
                >
                  {r.status === 'connected' ? 'Manage' : 'Reconnect'}
                </button>
              </div>
            </div>
          ))}
        </HubCard>

        {/* Xero */}
        <HubCard
          icon={Landmark}
          title="Xero"
          locTag={connTag(xero, scopeTag(xero))}
          provider="Accounting — invoices & bills"
          chip={<StatusChip status={worstOf(xero.map((r) => r.status))} />}
        >
          {isUnread(xero) ? (
            <UnreadableNote what="Xero" />
          ) : xero.length === 0 ? (
            <>
              <p className={FACTS}>No Xero organisation connected{scope === 'all' ? '' : ' at this location'}.</p>
              <HubActions>
                {(scope === 'all' ? locations : locations.filter((l) => l.id === scope)).slice(0, 1).map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setManaging({ cardKey: 'xero', locationId: l.id })}
                    className={linkBtn(true)}
                  >
                    Connect
                  </button>
                ))}
              </HubActions>
            </>
          ) : xero.map((r) => (
            <div key={r.locationId} className="space-y-2">
              <div className={FACTS}>
                <p>Connected to <span className="text-un1t-text font-medium">{r.tenantName}</span></p>
                {r.connectedAt && <p>Linked {fmtDate(r.connectedAt)}{r.lastRefreshedAt ? ` · refreshed ${fmtDate(r.lastRefreshedAt)}` : ''}</p>}
                {r.scopes?.length > 0 && <p title={r.scopes.join(' ')}>{r.scopes.length} scopes granted</p>}
              </div>
              {r.message && (
                <HubProblem>{r.message}</HubProblem>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setManaging({ cardKey: 'xero', locationId: r.locationId })}
                  className={linkBtn(r.status === 'error')}
                >
                  {r.status === 'error' ? 'Reconnect' : 'Manage'}
                </button>
              </div>
            </div>
          ))}
        </HubCard>

        {/* Payments (INTEGONE.1) — the class-funnel intro-offer rail per location */}
        {payments.length > 0 && (
          <HubCard
            icon={Wallet}
            title="Payments"
            locTag={scopeTag(payments)}
            provider="Class-funnel intro offer · Revolut or Stripe Connect"
            chip={<StatusChip status={worstOf(payments.map((r) => r.status))} />}
          >
            <HubRows>
              {payments.map((r) => (
                <HubRow key={r.locationId} name={nameById[r.locationId]} detail={paymentsDetail(r)}>
                  <button
                    type="button"
                    onClick={() => setManaging({ cardKey: 'payments', locationId: r.locationId })}
                    className={linkBtn()}
                  >
                    Manage
                  </button>
                </HubRow>
              ))}
            </HubRows>
          </HubCard>
        )}

        {/* Meta Ads */}
        <HubCard
          icon={Megaphone}
          title="Meta Ads"
          locTag={connTag(ads, scopeTag(ads))}
          provider={ads[0]?.externalAccountId ? `Ad account ${ads[0].externalAccountId}` : 'Spend & attribution reporting'}
          chip={<StatusChip status={worstOf(ads.map((r) => r.status))} />}
        >
          {isUnread(ads) ? (
            <UnreadableNote what="Meta Ads" />
          ) : (
          <>
          {ads.length === 0 ? (
            <p className={FACTS}>No ad account connected{scope === 'all' ? '' : ' at this location'} yet.</p>
          ) : (
            <div className={FACTS}>
              {ads.map((r) => (
                <p key={`${r.locationId}-${r.externalAccountId}`}>
                  {nameById[r.locationId]}: {r.displayName || r.externalAccountId}
                </p>
              ))}
              <p>Spend & attribution sync nightly</p>
            </div>
          )}
          <HubActions>
            {(ads[0]
              ? [{ id: ads[0].locationId }]
              : (scope === 'all' ? locations : locations.filter((l) => l.id === scope)).slice(0, 1)
            ).map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setManaging({ cardKey: 'ads', locationId: l.id })}
                className={linkBtn(ads.length === 0)}
              >
                {ads.length === 0 ? 'Connect' : 'Manage'}
              </button>
            ))}
          </HubActions>
          </>
          )}
        </HubCard>

        {/* Shelly plugs — per-location connection grade + adopted device counts */}
        <HubCard
          icon={Plug}
          title="Shelly plugs"
          locTag={scopeTag(shelly)}
          provider="Lighting control — power schedules, live toggle & energy"
          chip={<StatusChip status={worstOf(shelly.map((r) => r.status))} />}
        >
          {shelly.length === 0 ? (
            <p className={FACTS}>Nothing to show for this location scope.</p>
          ) : (
            <HubRows>
              {shelly.map((r) => {
                const detail = shellyDetail(r, data.generatedAt)
                const context = shellyContext(r, data.generatedAt)
                return (
                  <HubRow
                    key={r.locationId}
                    name={nameById[r.locationId] || r.locationName}
                    detail={detail}
                    tone={r.status === 'error' ? 'bad' : r.status === 'action_needed' ? 'look' : undefined}
                    below={context && <p className="break-words text-sm text-un1t-subtle">{context}</p>}
                  >
                    {/* Deep link, not a drawer, and the label is "Open" for
                        every row: the destination is the ACTIVE-location
                        page, so "Connect" would over-promise on a row for
                        some other studio — you land on the page for whichever
                        location you are currently in. */}
                    <Link href={r.href || '/automations/shelly'} className={linkBtn()}>Open</Link>
                  </HubRow>
                )
              })}
            </HubRows>
          )}
        </HubCard>

        {/* TikTok Ads — static coming soon */}
        <HubCard
          icon={Music2}
          title="TikTok Ads"
          provider="Spend & attribution reporting"
          chip={<StatusChip status="coming_soon" />}
        >
          <p className={FACTS}>On the roadmap. Tell us if you need it sooner.</p>
        </HubCard>
      </div>
    </>
  )
}
