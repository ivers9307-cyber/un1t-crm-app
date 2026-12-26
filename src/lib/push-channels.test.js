import { describe, it, expect } from 'vitest'
import { ANDROID_CHANNELS, androidChannelId } from '@shared/push-channels'
import {
  CUSTOMER_ANDROID_CHANNELS,
  customerAndroidChannelId,
  LEGACY_CHANNEL_ALIASES,
} from '@shared/customer-push-channels'
import { NOTIFICATION_CATEGORIES } from './notifications-registry'

// The data.type values the mobile router knows (mobile/lib/notification-nav.js
// is the payload owner's canonical list) — every one must resolve to a channel
// that the registrar actually creates, or Android auto-creates a system
// "Miscellaneous" channel for the unknown id.
const STAFF_TYPES = [
  'task_reminder', 'booking_reminder',
  'swap_inbound', 'swap_claimed', 'swap_accepted', 'swap_withdrawn',
  'swap_declined', 'swap_open', 'swap_awaiting', 'swap_decision',
  'time_off_inbound', 'time_off_decision',
  'schedule_published', 'schedule_updated', 'shift_adjusted', 'shift_reminder',
  'lead_new', 'sale_new', 'whatsapp_inbound', 'whatsapp_agent_handoff',
  'instagram_inbound', 'instagram_agent_handoff',
  'invoice_approved', 'invoice_declined',
  'expense_submitted', 'expense_approved', 'expense_declined',
  'contract_issued', 'checklist_overdue', 'checklist_compliance',
  'roster_runway', // RUNWAY.1 — rides category 'schedule'
  'availability_changed', // AVAIL.1 — rides category 'availability_change'
  'qualification_digest', // QUALS.1 — rides category 'qualification_expiry'
  'issue_submitted', 'issue_resolved',
  'wa_quality', 'number_health', 'flow_health', 'template_status',
  'email_inbound',
  'shift_offer', 'shift_offer_taken', // REPLACE.1b — ride category 'swap'
  'shelly_alert', // SHELLYALERTS.3 — rides category 'shelly_alert'
  'brief_ready', // MCPAGENT.4 — rides category 'brief_ready'
  'trial_needs_hand', // TRIALHAND.1 — rides category 'agent_handoff'
]

const CUSTOMER_TYPES = [
  'class_reminder', 'friend_request', 'feed',
  'session_report', 'achievement', 'goal', 'tier_up',
  'monthly_target_hit', 'streak_at_risk', 'winback', 'challenge',
  'onboarding_pace', 'event_reminder',
]

describe('staff push channels (shared/push-channels)', () => {
  it('every resolved channel id is a channel the registrar creates', () => {
    const known = Object.keys(ANDROID_CHANNELS)
    for (const category of NOTIFICATION_CATEGORIES) {
      expect(known).toContain(androidChannelId({ category }))
    }
    for (const type of STAFF_TYPES) {
      expect(known).toContain(androidChannelId({ type }))
    }
  })

  it('keeps the legacy default channel for unknown payloads', () => {
    expect(ANDROID_CHANNELS.default).toBeDefined()
    expect(androidChannelId({})).toBe('default')
    expect(androidChannelId()).toBe('default')
    expect(androidChannelId({ category: 'nope', type: 'nope' })).toBe('default')
  })

  it('routes chat to messages and decision queues to approvals', () => {
    expect(androidChannelId({ category: 'whatsapp' })).toBe('messages')
    // SALEALERT.1 — rides 'reminders' until the dedicated 'sales' channel ships with its sound.
    expect(androidChannelId({ category: 'sale' })).toBe('reminders')
    expect(NOTIFICATION_CATEGORIES).toContain('sale')
    expect(androidChannelId({ category: 'instagram' })).toBe('messages')
    // MCPAGENT.4 — a brief is an FYI: the default chime, no channel of its own.
    expect(androidChannelId({ category: 'brief_ready', type: 'brief_ready' })).toBe('updates')
    expect(NOTIFICATION_CATEGORIES).toContain('brief_ready')
    // TRIALHAND.1 — a paid buyer waiting on a person is a handoff: heads-up.
    expect(androidChannelId({ category: 'agent_handoff', type: 'trial_needs_hand' })).toBe('messages')
    expect(androidChannelId({ category: 'swap' })).toBe('approvals')
    expect(androidChannelId({ category: 'time_off' })).toBe('approvals')
    expect(androidChannelId({ category: 'expense_submitted' })).toBe('approvals')
  })

  // EMAIL-INBOUND-PUSH.1 — email rides its own channel, not 'messages':
  // inbound tickets are asynchronous (heads-up but not max), and a user
  // muting live-chat noise must not silently mute their mailbox too.
  it('email gets its own channel', () => {
    expect(ANDROID_CHANNELS.email).toBeDefined()
    expect(androidChannelId({ category: 'email' })).toBe('email')
  })

  it('type overrides demote FYI outcomes and WA health alerts', () => {
    // swap outcomes are FYIs even though category swap = approvals
    expect(androidChannelId({ category: 'swap', type: 'swap_decision' })).toBe('updates')
    expect(androidChannelId({ category: 'swap', type: 'swap_claimed' })).toBe('updates')
    // but the inbound/awaiting decision types stay on approvals
    expect(androidChannelId({ category: 'swap', type: 'swap_awaiting' })).toBe('approvals')
    // REPLACE.1b — the offer broadcast is a call to act; "taken" is an FYI
    expect(androidChannelId({ category: 'swap', type: 'shift_offer' })).toBe('approvals')
    expect(androidChannelId({ category: 'swap', type: 'shift_offer_taken' })).toBe('updates')
    // WA health rides category whatsapp but is an ops alert, not chat
    expect(androidChannelId({ category: 'whatsapp', type: 'number_health' })).toBe('alerts')
    expect(androidChannelId({ category: 'whatsapp', type: 'whatsapp_inbound' })).toBe('messages')
  })

  it('channel specs use only importance keys the registrar can map', () => {
    for (const spec of Object.values(ANDROID_CHANNELS)) {
      expect(['max', 'high', 'default']).toContain(spec.importance)
      expect(spec.name).toBeTruthy()
    }
  })
})

describe('customer push channels (shared/customer-push-channels)', () => {
  it('every known data.type resolves to a created channel', () => {
    const known = Object.keys(CUSTOMER_ANDROID_CHANNELS)
    for (const type of CUSTOMER_TYPES) {
      expect(known).toContain(customerAndroidChannelId(type))
    }
  })

  it('class reminders are the only high-importance customer channel', () => {
    expect(customerAndroidChannelId('class_reminder')).toBe('class_reminders')
    expect(CUSTOMER_ANDROID_CHANNELS.class_reminders.importance).toBe('high')
    const others = Object.entries(CUSTOMER_ANDROID_CHANNELS)
      .filter(([id]) => id !== 'class_reminders')
    for (const [, spec] of others) {
      expect(spec.importance).toBe('default')
    }
  })

  it('unknown/missing types fall back to the legacy default channel', () => {
    expect(CUSTOMER_ANDROID_CHANNELS.default).toBeDefined()
    expect(customerAndroidChannelId('nope')).toBe('default')
    expect(customerAndroidChannelId()).toBe('default')
  })

  it('event_reminder rides the class_reminders channel, not default (was silently unmapped)', () => {
    expect(customerAndroidChannelId('event_reminder')).toBe('class_reminders')
  })

  // The P3 collision this rename fixes: the merged Repset binary registers
  // BOTH channel sets, and both maps owned a 'reminders' id with different
  // display names. Only the shared legacy 'default' id may overlap.
  it('no customer channel id collides with a staff channel id except the shared legacy default', () => {
    const staff = new Set(Object.keys(ANDROID_CHANNELS))
    const collisions = Object.keys(CUSTOMER_ANDROID_CHANNELS).filter((id) => staff.has(id))
    expect(collisions).toEqual(['default'])
  })

  it('legacy aliases cover the retired reminders pref key and never shadow a live channel id', () => {
    expect(LEGACY_CHANNEL_ALIASES.class_reminders).toEqual(['reminders'])
    const live = Object.keys(CUSTOMER_ANDROID_CHANNELS)
    for (const [current, aliases] of Object.entries(LEGACY_CHANNEL_ALIASES)) {
      expect(live).toContain(current)
      for (const alias of aliases) expect(live).not.toContain(alias)
    }
  })
})
