// CC-M.1 — mobile Glofox membership card, the phone-sized mirror of the
// web command-centre's GlofoxProfileCard: status + live-state chips (the
// state chip carries the arrears signal — Glofox 'locked' renders as
// "Overdue"), plan + billing + renewal, tenure/engagement strip, and the
// Glofox class bookings (upcoming/recent) from the denormalised
// contacts.recent_bookings JSONB. Read-only: linking a contact to Glofox
// stays a web action, so the unlinked state is just a hint here.
// CARDLENS-M.2 — `view` (glofoxCardView) decides whether the card shows at
// all, names its studio, and words the unlinked hint; a person with no Glofox
// account at a un1t.online studio gets no card.
import { View } from 'react-native'
import { Text } from './ui/Text'
import ContactChip from './ContactChip'
import {
  glofoxStatusMeta, glofoxStateMeta, glofoxPauseResumeLabel, formatTenure, relativeTime,
  formatMoney, formatShortDate, billingLine,
  splitGlofoxBookings, glofoxBookingBadge, formatGlofoxBookingTime,
} from '../lib/contact-command-centre'

function GlofoxBookingRow({ b, when }) {
  const badge = glofoxBookingBadge(b, when)
  const cancelled = badge?.label === 'Cancelled'
  return (
    <View className="flex-row items-center justify-between gap-3 border-t border-un1t-border py-2.5">
      <View className="flex-1 min-w-0">
        <Text
          className={`text-row font-medium ${cancelled ? 'text-un1t-subtle line-through' : 'text-un1t-text'}`}
          numberOfLines={2}
        >
          {b.event_name || b.model_name || 'Class'}
        </Text>
        <Text className="text-[15px] text-un1t-subtle">{formatGlofoxBookingTime(b.time_start)}</Text>
      </View>
      <ContactChip meta={badge} />
    </View>
  )
}

export default function ContactGlofoxCard({ contact, view }) {
  const linked = view ? view.linked : Boolean(contact?.glofox_member_id)
  const statusMeta = glofoxStatusMeta(contact?.glofox_membership_status)
  const stateMeta = glofoxStateMeta(contact?.glofox_membership_state)
  // GLOFOX-REACTIVE — append "· resumes {date}" to the paused chip and
  // show a "Paused since …" line (parity with the web card).
  const pauseResume = glofoxPauseResumeLabel(contact)
  const pausedSince = contact?.glofox_membership_state === 'paused'
    ? formatShortDate(contact?.glofox_membership_paused_at)
    : null
  const stateMetaDisplay = stateMeta && pauseResume
    ? { ...stateMeta, label: `${stateMeta.label} · resumes ${pauseResume}` }
    : stateMeta
  const tenure = formatTenure(contact?.joined_at)
  const lastAttended = relativeTime(contact?.last_attended_at)
  const lastPayment = relativeTime(contact?.last_payment_at)
  const ltv = Number.isFinite(contact?.lifetime_value_cents) && contact.lifetime_value_cents > 0
    ? formatMoney(contact.lifetime_value_cents, contact.lifetime_currency)
    : null
  const credits = contact?.trial_credits_remaining
  const billing = billingLine(contact)
  const expiryDate = formatShortDate(contact?.glofox_membership_expiry)
  const expiryRel = relativeTime(contact?.glofox_membership_expiry)
  const expiryPast = contact?.glofox_membership_expiry
    ? new Date(contact.glofox_membership_expiry).getTime() < Date.now()
    : false
  const { upcoming, past } = splitGlofoxBookings(contact?.recent_bookings, Math.floor(Date.now() / 1000))

  if (view && !view.show) return null
  return (
    <View className="mt-5 rounded-2xl bg-un1t-surface p-4">
      <View className="mb-3 flex-row flex-wrap items-center justify-between gap-x-3">
        <Text className="text-section font-semibold text-un1t-text" accessibilityRole="header">
          {view?.title || 'Glofox membership'}
        </Text>
        {linked && (
          <Text className="text-[13px] text-un1t-subtle">
            Synced {contact.glofox_synced_at ? relativeTime(contact.glofox_synced_at) : 'never'}
          </Text>
        )}
      </View>

      {!linked ? (
        <Text className="text-[15px] text-un1t-subtle">
          {view?.unlinkedHint || 'Not linked to Glofox yet. Link this contact from the web CRM.'}
        </Text>
      ) : (
        <View>
          {/* Status row — lead status + live membership state (Overdue =
              the arrears signal) + headline numbers */}
          <View className="flex-row flex-wrap items-center gap-2">
            <ContactChip meta={statusMeta || { label: 'Unknown', cls: 'bg-tone-neutral', text: 'text-un1t-subtle' }} />
            <ContactChip meta={stateMetaDisplay} />
            {credits != null && (
              <Text className="text-[15px] text-un1t-subtle">{credits} credit{credits === 1 ? '' : 's'}</Text>
            )}
            {ltv && <Text className="text-[15px] text-un1t-subtle">{ltv} LTV</Text>}
          </View>

          {/* Plan */}
          {contact.glofox_membership_plan && (
            <View className="mt-3">
              <Text className="text-section font-semibold text-un1t-text">{contact.glofox_membership_plan}</Text>
              {contact.glofox_membership_plan_full
                && contact.glofox_membership_plan_full !== contact.glofox_membership_plan && (
                <Text className="mt-0.5 text-[15px] text-un1t-subtle">{contact.glofox_membership_plan_full}</Text>
              )}
            </View>
          )}

          {/* Billing + renewal */}
          {!!billing && <Text className="mt-1 text-[15px] text-un1t-subtle">{billing}</Text>}
          {expiryDate && (
            <Text className={`mt-1 text-[15px] ${expiryPast ? 'text-tone-rose-ink' : 'text-un1t-subtle'}`}>
              {expiryPast ? 'Expired' : 'Renews'} {expiryDate}
              {expiryRel ? ` (${expiryRel})` : ''}
            </Text>
          )}
          {/* GLOFOX-REACTIVE — pause detail (parity with the web card) */}
          {pausedSince && (
            <Text className="mt-1 text-[15px] text-tone-apricot-ink">
              Paused since {pausedSince}{pauseResume ? ` · resumes ${pauseResume}` : ''}
            </Text>
          )}

          {/* Tenure + engagement strip */}
          {(tenure || lastAttended || Number(contact.total_attended_30d) > 0 || lastPayment) && (
            <View className="mt-3 border-t border-un1t-border pt-3">
              {tenure && <Text className="text-[15px] text-un1t-subtle">{tenure}</Text>}
              {lastAttended && <Text className="mt-0.5 text-[15px] text-un1t-subtle">Last attended {lastAttended}</Text>}
              {Number(contact.total_attended_30d) > 0 && (
                <Text className="mt-0.5 text-[15px] text-un1t-subtle">
                  {contact.total_attended_30d} attended in last 30d
                  {Number(contact.total_noshow_30d) > 0
                    ? ` (${contact.total_noshow_30d} no-show${contact.total_noshow_30d === 1 ? '' : 's'})`
                    : ''}
                </Text>
              )}
              {lastPayment && contact.lifetime_transaction_count > 0 && (
                <Text className="mt-0.5 text-[15px] text-un1t-subtle">
                  Last paid {lastPayment} · {contact.lifetime_transaction_count} payment{contact.lifetime_transaction_count === 1 ? '' : 's'} total
                </Text>
              )}
            </View>
          )}

          {/* Glofox class bookings (denormalised recent_bookings) */}
          {upcoming.length > 0 && (
            <View className="mt-3 border-t border-un1t-border pt-3">
              <Text className="mb-2 text-[13px] font-medium text-un1t-subtle">Upcoming classes</Text>
              {upcoming.map((b) => (
                <GlofoxBookingRow key={b.glofox_id || String(b.time_start)} b={b} when="future" />
              ))}
            </View>
          )}
          {past.length > 0 && (
            <View className="mt-3 border-t border-un1t-border pt-3">
              <Text className="mb-2 text-[13px] font-medium text-un1t-subtle">Recent classes</Text>
              {past.map((b) => (
                <GlofoxBookingRow key={b.glofox_id || String(b.time_start)} b={b} when="past" />
              ))}
            </View>
          )}
        </View>
      )}
    </View>
  )
}
