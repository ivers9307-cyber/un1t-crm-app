// AudienceBuilder's fields: what can be filtered on, how each is labelled, and
// the pure helpers that turn a choice into a stored row. No JSX.

import { DEFAULT_LEAD_SOURCES, LEAD_SOURCE_LABELS } from '@/lib/lead-source-vocabulary'
// COMMSFIX.B.3 — the server-side allowlist is the single source of truth for
// which ops a field supports. The per-type op lists below are filtered
// against it so the UI can never build a row the count/populate side 400s on
// (e.g. is_null on email_status, which is eq/neq-only server-side).
import { AUDIENCE_FIELDS } from '@/lib/audience-filter'
// FILTER-P1.4 — a seeded date must be the operator's business today, not a
// UTC one; `new Date().toISOString().split('T')[0]` is lint-banned for this.
import { todayStrIn, resolveZone, addDaysIn } from '@shared/zoned-time'

// FILTER-A.2 — the groups an operator thinks in, in the order they think of
// them. Rendered as <optgroup>s; every FIELD_OPTIONS entry must name one (the
// fields test enforces it), so a new field cannot land ungrouped at the bottom
// of a wall of 39 options the way the old DB-column ordering let it.
export const FIELD_GROUPS = Object.freeze([
  'Funnel',
  'Membership & billing',
  'Attendance',
  'Money',
  'Email behaviour',
  'Tags & labels',
  'Events',
  // LISTFILTER.1 — its own group rather than folded into Tags & labels: a
  // studio-list row is membership of another location's comms list, not a
  // label someone applied, and burying it would leave the only answer to
  // "who is on the Hatch list" undiscoverable.
  'Studios',
  'Dates & tenure',
  'Profile & data quality',
])

// AUDFACTS.1 — the windows the bought-within filters accept (PURCHASE_DAYS in
// src/lib/audience-fact-loaders.js; the fields test pins the two together).
const PURCHASE_DAY_OPTIONS = ['7', '14', '21', '30', '60', '90']
const PURCHASE_DAY_LABELS = { 7: '7 days', 14: '14 days', 21: '21 days', 30: '30 days', 60: '60 days', 90: '90 days' }

// FILTER-A.2 — funnel slugs are stored raw and used to be rendered by
// `replace(/_/g,' ')`, which produced "classpass" and "pack member". Display
// names are explicit so ClassPass keeps its capitals and a retired slug that
// is NOT in this map is detectable (see the saved-value warning below —
// three live campaigns still carry `active_member`).
export const STAGE_LABELS = Object.freeze({
  new_lead: 'New lead',
  rebook: 'Rebook (booked, never came)',
  first_class: 'First class',
  second_class: 'Second class',
  trial_done: 'Trial done',
  converted: 'Converted',
  member: 'Member',
  pack_member: 'Pack member',
  classpass: 'ClassPass',
  cold_lead: 'Cold lead',
  dormant: 'Dormant',
  // PIPE3 — the €39 Trial and Programmes boards (Stillorgan). A person on one
  // of them carries its slug in pipeline_stage_slug (mig 736's fallback), so an
  // audience can target "everyone at Day 7".
  paid_trial_new_lead: '€39 trial: new lead',
  paid_trial_first_class: '€39 trial: 1st class',
  paid_trial_day_7: '€39 trial: day 7',
  paid_trial_done: '€39 trial: done',
  paid_trial_converted: '€39 trial: converted',
  programme_lead: 'Programme: lead',
  programme_first_class: 'Programme: 1st class done',
  programme_converted: 'Programme: converted',
})

export const FIELD_OPTIONS = [
  // ── Funnel ──────────────────────────────────────────────────────
  // FUNNEL.1 — primary funnel-stage filter (canonical funnel slugs,
  // mig 350). Denormalised onto contacts.pipeline_stage_slug (originally
  // mig 155, synced from deals.stage_id via trigger). Stage placement is
  // classifier-derived (webhook + nightly cron) — operators never write
  // it. It replaced the legacy "Lead Status" filter that was effectively
  // dead (>99% defaulted on import and was never reliably updated).
  // ORGCONTACTS.4 (decision 3) — the stage AT THIS STUDIO (contact_studios,
  // read as studio_stage_slug on the audience view): a Stillorgan member who
  // is a lead at Hatch is a lead in Hatch's audiences. "is empty" = no stage
  // at this studio (on the list, no relationship here).
  { value: 'pipeline_stage_slug',   label: 'Pipeline stage (at this studio)', type: 'select',
    group: 'Funnel',
    hint: 'Where our funnel classifier places them at this studio. This is the one to use — Membership Status below is the raw vendor field it reads. "Is empty" means no stage here yet.',
    options: ['new_lead', 'rebook', 'first_class', 'second_class', 'trial_done',
              'converted', 'member', 'pack_member', 'classpass', 'cold_lead', 'dormant'],
    valueLabels: STAGE_LABELS },
  { value: 'lead_source',           label: 'Lead Source',           type: 'select',
    group: 'Funnel',
    // WAYSIN.5 — the nine defaults; the studio's vocabulary (its own list and
    // values seen on its contacts) is added once fetched (withLeadSources).
    options: [...DEFAULT_LEAD_SOURCES],
    valueLabels: { ...LEAD_SOURCE_LABELS } },
  { value: 'glofox_source',         label: 'Signup Source',         type: 'text',
    group: 'Funnel',
    hint: 'How the booking system recorded the signup. Lead Source above is ours and is the one campaigns normally use.' },
  // GLOFOX2.1.8 — Glofox-side raw membership status. This is what the
  // pipeline classifier reads — most operators should filter on
  // "Stage" above instead. Kept as an advanced filter for power users
  // (credit_member upsells, classpass_payg cohorts).
  { value: 'glofox_membership_status', label: 'Membership Status (advanced)', type: 'select',
    group: 'Membership & billing',
    hint: 'Raw status from the booking system — the input our Stage classifier reads. Prefer Stage unless you specifically need a raw value.',
    options: ['cold', 'tour', 'no_sale_tour', 'trial', 'no_sale_trial',
              'member', 'credit_member', 'classpass_payg', 'ex_member', 'lead'],
    valueLabels: { no_sale_tour: 'Tour, no sale', no_sale_trial: 'Trial, no sale',
                   credit_member: 'Credit member', classpass_payg: 'ClassPass / PAYG', ex_member: 'Ex-member' } },
  // CHURN-PREP.2 — current Glofox membership plan. The plan list is
  // operator-defined (not a fixed enum), so the value dropdown is
  // loaded dynamically from /api/contacts/membership-plans at mount.
  { value: 'glofox_membership_plan', label: 'Membership Plan',      type: 'plan-select',
    group: 'Membership & billing',
    hint: 'The named plan they are on ("3 Month Membership"). Membership Type below is the shape of it (recurring / pack / pay-as-you-go).' },
  // GLOFOX-PROFILE (mig 196) — wider Glofox membership profile,
  // synced nightly. Lets campaigns target billing structure and
  // member attributes alongside plan / status.
  //
  // FILTER-A.2 — `time` reads as a date field and means monthly recurring.
  // That mistranslation is exactly what the 8-Aug sale email turned on, so
  // the raw values are never shown to an operator again.
  { value: 'glofox_membership_type', label: 'Membership Type',      type: 'select',
    group: 'Membership & billing',
    hint: 'The billing shape. "Monthly recurring" is the group a sale email normally excludes.',
    options: ['time', 'num_classes', 'payg'],
    valueLabels: { time: 'Monthly recurring', num_classes: 'Class pack', payg: 'Pay as you go' } },
  // 'locked' = a membership in payment arrears (the radar's Overdue
  // tab). Pick it to build an overdue segment for a dunning sequence.
  // AUDFACTS.1 — virtual fields (src/lib/audience-fact-loaders.js). The one
  // membership question that is right at EVERY studio: Glofox for Stillorgan,
  // un1t.online for Hatch Street, and across both for "any studio".
  { value: 'current_member',        label: 'Current member',        type: 'select',
    group: 'Membership & billing',
    hint: 'A recurring membership, at this studio or at any of your studios. Paused and overdue members still count. A class pack, a trial or ClassPass is not a membership. "is not" keeps everyone else.',
    options: ['here', 'anywhere'],
    valueLabels: { here: 'at this studio', anywhere: 'at any of our studios' } },
  // PACKHOLD.1 — unused credits from a paid class pack, and no membership.
  { value: 'class_pack_holder',     label: 'Has class credits left', type: 'select',
    group: 'Membership & billing',
    hint: 'Holds unused credits from a paid class pack, at this studio or at any of your studios, and is not a member. Trial and free credits do not count. "is not" keeps everyone else.',
    options: ['here', 'anywhere'],
    valueLabels: { here: 'at this studio', anywhere: 'at any of our studios' } },
  { value: 'glofox_membership_state', label: 'Membership State',    type: 'select',
    group: 'Membership & billing',
    hint: '"Locked" means the membership is in payment arrears — that is the overdue / dunning audience.',
    options: ['active', 'paused', 'locked'],
    valueLabels: { active: 'Active', paused: 'Paused', locked: 'Locked (in arrears)' } },
  { value: 'glofox_membership_expiry', label: 'Membership Renews/Expires', type: 'date',
    group: 'Membership & billing' },
  { value: 'glofox_billing_interval', label: 'Billing Interval',    type: 'text',
    group: 'Membership & billing' },
  { value: 'glofox_payment_method',  label: 'Payment Method',       type: 'text',
    group: 'Membership & billing' },
  { value: 'glofox_roaming_enabled', label: 'Roaming Enabled',      type: 'boolean',
    group: 'Membership & billing' },
  { value: 'glofox_account_active',  label: 'Booking Account Active', type: 'boolean',
    group: 'Membership & billing' },
  // ── Attendance ──────────────────────────────────────────────────
  // GLOFOX2.1.14 — booking-engagement aggregates from Glofox sync.
  // Powers re-engagement audiences ("haven't attended in 14 days"),
  // welcome sequences ("first attendance"), and high-engagement
  // segmentation ("attended >8 classes this month").
  // STUDIOATTEND.1 — Last Attended, Attended (30d) and No-shows (30d) are
  // read AT this studio (mig 884), from Glofox or un1t.online, whichever the
  // studio runs on. Last Booked and Bookings (30d) are still the Glofox
  // values: un1t.online reports no equivalent.
  { value: 'last_attended_at',      label: 'Last Attended',          type: 'date',
    group: 'Attendance',
    hint: 'Last class they turned up to at this studio. "is empty" means they have never attended here. A no-show moves Last Booked but not this.' },
  { value: 'last_booked_at',        label: 'Last Booked',            type: 'date',
    group: 'Attendance',
    hint: 'Last class they booked, whether or not they showed up. A no-show updates this and not Last Attended. Glofox studios only: it is empty for bookings made through un1t.online.' },
  { value: 'total_attended_30d',    label: 'Attended (30d)',         type: 'number', group: 'Attendance',
    hint: 'Classes attended at this studio in the last 30 days.' },
  { value: 'total_bookings_30d',    label: 'Bookings (30d)',         type: 'number', group: 'Attendance',
    hint: 'Glofox studios only: bookings made through un1t.online are not counted.' },
  { value: 'total_noshow_30d',      label: 'No-shows (30d)',         type: 'number', group: 'Attendance',
    hint: 'Classes booked and missed at this studio in the last 30 days.' },
  { value: 'trial_credits_remaining', label: 'Trial Credits Left',   type: 'number', group: 'Attendance' },
  // ── Money ───────────────────────────────────────────────────────
  // GLOFOX2.1.20 — Lifetime Value from invoice webhook. Powers VIP
  // segmentation, at-risk audiences, and revenue-cohort analysis.
  //
  // FILTER-A.2 — stored in cents for precision; the operator types EUROS
  // and the builder converts. "Lifetime Value (cents) > 50000" asked an
  // operator to do arithmetic to express €500, and getting it wrong is
  // silent — the filter still resolves, just against the wrong cohort.
  { value: 'lifetime_value_cents',       label: 'Lifetime Value (€)',    type: 'money', group: 'Money' },
  { value: 'glofox_membership_price_cents', label: 'Membership Price (€)', type: 'money', group: 'Money' },
  { value: 'lifetime_transaction_count', label: 'Lifetime Payments',     type: 'number', group: 'Money' },
  { value: 'last_payment_at',            label: 'Last Payment',          type: 'date',
    group: 'Money',
    hint: 'Last payment that actually succeeded. Last Invoice below counts attempts too.' },
  { value: 'last_invoice_at',            label: 'Last Invoice (any status)', type: 'date',
    group: 'Money',
    hint: 'Any invoice, paid or not — and the invoice table is stale, so treat this as a weak signal and never as "what they owe".' },
  // ── Email behaviour ─────────────────────────────────────────────
  // COMMSFIX.B.3 — 'unsubscribed' removed: mig 501 CHECK-bans the value
  // (email_status is reputation-only; consent lives per-location in
  // contact_location_preferences), so the option could never match a row.
  { value: 'email_status',          label: 'Email Status',          type: 'select',
    group: 'Email behaviour',
    hint: 'Deliverability only (bounces, complaints). Marketing consent is applied automatically by the send and is not a filter.',
    options: ['active', 'bounced', 'complained'] },
  { value: 'total_emails_sent',     label: 'Emails Sent',           type: 'number', group: 'Email behaviour' },
  { value: 'total_emails_opened',   label: 'Emails Opened',         type: 'number', group: 'Email behaviour' },
  // GAPS-P1.3 — server-allowlisted since mig 005 and backfilled by mig 508,
  // but never offered here while its sibling above was. An operator could
  // build "opened > 0" and not "clicked > 0".
  { value: 'total_emails_clicked',  label: 'Emails Clicked',        type: 'number', group: 'Email behaviour' },
  { value: 'last_emailed_at',       label: 'Last Emailed',          type: 'date',
    group: 'Email behaviour',
    hint: 'When WE last emailed them. The two below are whether THEY engaged.' },
  // GAPS-P1.3 — engagement RECENCY (mig 511). "Last Emailed" says whether WE
  // emailed them; these say whether they engaged. Pair either with the date
  // type's days_since ops for "opened in the last 30 days".
  { value: 'last_email_open_at',    label: 'Last Email Open',       type: 'date', group: 'Email behaviour' },
  { value: 'last_email_click_at',   label: 'Last Email Click',      type: 'date', group: 'Email behaviour' },
  // ── Tags & labels ───────────────────────────────────────────────
  // FILTER-P1.3 — contacts.tags is TEXT[], not text. Its own builder type so
  // it stops borrowing the scalar text op list, which offered "contains" (an
  // exact element match here, so typing PT never found PTC — the same
  // operation as "equals" under a second name) and is-empty/is-not-empty
  // NULL tests that were meaningless against a DEFAULT '{}' column.
  //
  // FILTER-A.3 — "Free-text tag" vs "Segment tag" told an operator nothing
  // about which of the two they wanted. They CANNOT honestly be collapsed
  // into one field: they are different columns with different writers
  // (contacts.tags TEXT[] vs the contact_tags table), and a single field that
  // matched either would need applyAudienceFilter to OR across both storages
  // — a query-layer change this work is explicitly not making. So the split
  // stays, named by the only thing an operator actually needs to decide
  // between them: HOW the tag got there. Adjacent in the same group so the
  // choice is presented rather than stumbled into.
  { value: 'tags',                  label: 'Manual tag',            type: 'tag-array', group: 'Tags & labels',
    hint: 'Typed onto the contact by staff, or set during an import. Free text — spell it exactly as it was entered.' },
  // Phase 3 (mig 085): machine-derived retargeting tags. Resolved
  // server-side via contact_tags. The select options are loaded
  // dynamically from /api/segments at mount time.
  { value: 'tag',                   label: 'Behaviour tag',         type: 'tag-select', group: 'Tags & labels',
    hint: 'Applied automatically by the platform and by sequences (first booking, trial running low, race finished). Pick from the list.' },
  { value: 'label',                 label: 'Label',                 type: 'text', group: 'Tags & labels' },
  // ── Events ──────────────────────────────────────────────────────
  // EVENT-FILTER — virtual field. Resolved server-side via
  // resolveEventFilters (race_registrations → contacts.id). Options load
  // dynamically from /api/communications/events. Value is a race_events id.
  { value: 'event_registration',    label: 'Registered for event',  type: 'event-select', group: 'Events' },
  // CAMPFILTER.1 — virtual fields over campaign_recipients, resolved
  // server-side; options are this studio's sent campaigns.
  { value: 'campaign_clicked',      label: 'Clicked a campaign',    type: 'campaign-click-select', group: 'Email behaviour',
    hint: 'People who clicked a link in that campaign. The firmer of the two signals.' },
  { value: 'campaign_opened',       label: 'Opened a campaign',     type: 'campaign-open-select', group: 'Email behaviour',
    hint: 'Includes opens recorded by mail apps rather than people (Apple Mail Privacy Protection), so it overstates who read it. Prefer Clicked where you can.' },
  // LISTFILTER.1 — virtual field. Resolved server-side via
  // resolveLocationListFilters (contact_location_preferences → contacts.id).
  // Options load from /api/locations. Value is a locations id.
  { value: 'location_list',         label: "On another studio's list", type: 'location-select', group: 'Studios',
    hint: 'Who holds a comms record at that studio — a waitlist or registered-interest roll-call, not a send estimate. Consent is applied separately by the send itself.' },
  // HATCHVISIT.1 — virtual field, resolved server-side from un1t_clients at
  // THIS studio. For studios on un1t.online (Hatch Street), whose visits are
  // not on the contact record.
  { value: 'un1t_visited_within',   label: 'Visited here in the last (un1t.online)', type: 'select', group: 'Studios',
    hint: 'Visits recorded by un1t.online at this studio. "is" keeps people who came in within that many days; "is not" keeps everyone else, including people who never came. Last Attended now answers the same question at every studio.',
    options: ['30', '60', '90', '180', '365'],
    valueLabels: { 30: '30 days', 60: '60 days', 90: '90 days', 180: '180 days', 365: '365 days' } },
  // AUDFACTS.1 — purchases at ANY of the organisation's studios, from Glofox,
  // un1t.online and the offers page. A renewal is never a purchase.
  { value: 'bought_membership_within', label: 'Bought a membership in the last', type: 'select', group: 'Money',
    hint: 'A new membership paid for at any of your studios (Glofox, un1t.online or the offers page). Renewals do not count. "is not" keeps everyone who did not.',
    options: PURCHASE_DAY_OPTIONS, valueLabels: PURCHASE_DAY_LABELS },
  { value: 'bought_class_pack_within', label: 'Bought a class pack in the last', type: 'select', group: 'Money',
    hint: 'A paid class pack of 5 classes or more at any of your studios. A single class credit or a trial is not a class pack (use "Bought anything" to include those).',
    options: PURCHASE_DAY_OPTIONS, valueLabels: PURCHASE_DAY_LABELS },
  { value: 'bought_anything_within', label: 'Bought anything in the last', type: 'select', group: 'Money',
    hint: 'Any paid purchase at any of your studios: a membership, a class pack, a paid trial, a drop-in class or a gift card. Renewals and fees do not count.',
    options: PURCHASE_DAY_OPTIONS, valueLabels: PURCHASE_DAY_LABELS },
  { value: 'attended_between',      label: 'Attended a class between', type: 'date-range', group: 'Attendance',
    hint: 'Marked as attended at a class at this studio on any day from the first date to the last, both included. Works for Glofox and un1t.online studios.' },
  // AUDLISTS.1 — one of this studio's saved lists (/api/contacts/lists).
  { value: 'contact_list',          label: 'On a saved list',       type: 'list-select', group: 'Tags & labels',
    hint: 'A fixed set of people saved earlier with "Save as list". "not on the list" keeps everyone else. A list holds people, not consent: a send still reaches only people who can be contacted.' },
  { value: 'campaign_sent',         label: 'Was sent a campaign',   type: 'campaign-sent-select', group: 'Email behaviour',
    hint: 'People one of this studio\'s email campaigns went to. Use "was not sent" to avoid emailing the same people twice.' },
  { value: 'broadcast_sent',        label: 'Was sent a WhatsApp broadcast', type: 'broadcast-sent-select', group: 'Email behaviour',
    hint: 'People one of this studio\'s WhatsApp broadcasts went to. Use "was not sent" to avoid messaging the same people twice.' },
  // ── Dates & tenure ──────────────────────────────────────────────
  { value: 'created_at',            label: 'Contact Created',       type: 'date',
    group: 'Dates & tenure',
    hint: 'When the contact row appeared in the CRM — an import date as often as a real first-touch date.' },
  { value: 'lead_created_at',       label: 'Lead Created',          type: 'date',
    group: 'Dates & tenure',
    hint: 'Known unreliable — lead_created_at was poisoned by a historical backfill. Do not trust it for cohort dates; use Joined or Contact Created.' },
  // GLOFOX2.1.13 — Glofox-side tenure date (joined_at preferred,
  // falls back to created). Powers "Members > 6 months" anniversary
  // campaigns + cohort analysis.
  { value: 'joined_at',             label: 'Joined',                type: 'date',
    group: 'Dates & tenure',
    hint: 'Membership start date — the trustworthy one for tenure and anniversary campaigns.' },
  // ── Profile & data quality ──────────────────────────────────────
  { value: 'gender',                 label: 'Gender',               type: 'select',
    group: 'Profile & data quality',
    options: ['male', 'female', 'other'],
    valueLabels: { male: 'Male', female: 'Female', other: 'Other' } },
  { value: 'emergency_contact',      label: 'Has Emergency Contact', type: 'exists', group: 'Profile & data quality' },
  { value: 'glofox_member_id',      label: 'Linked to Booking System', type: 'exists', group: 'Profile & data quality' },
  { value: 'gympass_member_id',     label: 'Gympass Member',        type: 'exists', group: 'Profile & data quality' },
  { value: 'phone',                 label: 'Has Phone',             type: 'exists', group: 'Profile & data quality' },
]

const OPS_BY_TYPE = {
  // COMMSFIX.B.3 — is empty / is not empty added to select, text and number
  // types (the library has supported is_null/not_null on most of these
  // fields all along; the UI hid them, which is what made the NULL-dropping
  // "is not X" incident unbuildable-around). opsForField() intersects each
  // list with the server allowlist, so fields like email_status that are
  // eq/neq-only server-side never show the null ops.
  select:  [
    { value: 'eq',  label: 'is' },
    { value: 'neq', label: 'is not' },
    { value: 'is_null',  label: 'is empty' },
    { value: 'not_null', label: 'is not empty' },
  ],
  // tag-select uses the same eq/neq semantics as select but pulls
  // its options dynamically from /api/segments.
  'tag-select': [
    { value: 'eq',  label: 'has tag' },
    { value: 'neq', label: 'does not have tag' },
  ],
  // event-select — registered / not registered for a specific event.
  'event-select': [
    { value: 'eq',  label: 'registered for' },
    { value: 'neq', label: 'not registered for' },
  ],
  // CAMPFILTER.1 — opened / clicked one of this studio's sent campaigns.
  'campaign-open-select': [
    { value: 'eq',  label: 'opened' },
    { value: 'neq', label: 'did not open' },
  ],
  'campaign-click-select': [
    { value: 'eq',  label: 'clicked' },
    { value: 'neq', label: 'did not click' },
  ],
  // AUDFACTS.1 — sent / not sent one of this studio's campaigns or broadcasts.
  'campaign-sent-select': [
    { value: 'eq',  label: 'was sent' },
    { value: 'neq', label: 'was not sent' },
  ],
  'broadcast-sent-select': [
    { value: 'eq',  label: 'was sent' },
    { value: 'neq', label: 'was not sent' },
  ],
  // AUDLISTS.1 — on / not on one of this studio's saved lists.
  'list-select': [
    { value: 'eq',  label: 'on the list' },
    { value: 'neq', label: 'not on the list' },
  ],
  // AUDFACTS.1 — attended / did not attend between two dates.
  'date-range': [
    { value: 'eq',  label: 'yes' },
    { value: 'neq', label: 'no' },
  ],
  // location-select — on / not on a given studio's list.
  'location-select': [
    { value: 'eq',  label: 'on the list for' },
    { value: 'neq', label: 'not on the list for' },
  ],
  // plan-select — dynamic membership-plan dropdown. is_null / not_null
  // need no value (the value selector hides via needsValue()).
  'plan-select': [
    { value: 'eq',       label: 'is' },
    { value: 'neq',      label: 'is not' },
    { value: 'not_null', label: 'has any plan' },
    { value: 'is_null',  label: 'has no plan' },
  ],
  // FILTER-P1.3 — the array tag field. Four ops, each one distinct:
  // membership (cs) in both directions, and REAL emptiness (contained-by
  // '{}') rather than a NULL test the column's '{}' default made useless.
  'tag-array': [
    { value: 'eq',       label: 'has tag' },
    { value: 'neq',      label: 'does not have tag' },
    { value: 'not_null', label: 'has any tag' },
    { value: 'is_null',  label: 'has no tags' },
  ],
  text:    [
    { value: 'eq',           label: 'equals' },
    { value: 'neq',          label: 'does not equal' },
    { value: 'contains',     label: 'contains' },
    { value: 'not_contains', label: 'does not contain' },
    { value: 'is_null',      label: 'is empty' },
    { value: 'not_null',     label: 'is not empty' },
  ],
  number:  [
    { value: 'eq',  label: 'equals' },
    { value: 'neq', label: 'is not' },
    { value: 'gt',  label: 'greater than' },
    { value: 'lt',  label: 'less than' },
    { value: 'gte', label: 'at least' },
    { value: 'lte', label: 'at most' },
    { value: 'is_null',  label: 'is empty' },
    { value: 'not_null', label: 'is not empty' },
  ],
  // FILTER-A.2 — money is number semantics with a euro↔cent display shim.
  // The stored value stays cents, so nothing downstream changes.
  money:   [
    { value: 'eq',  label: 'equals' },
    { value: 'neq', label: 'is not' },
    { value: 'gt',  label: 'greater than' },
    { value: 'lt',  label: 'less than' },
    { value: 'gte', label: 'at least' },
    { value: 'lte', label: 'at most' },
    { value: 'is_null',  label: 'is empty' },
    { value: 'not_null', label: 'is not empty' },
  ],
  date:    [
    { value: 'gt',       label: 'after' },
    { value: 'lt',       label: 'before' },
    { value: 'is_null',  label: 'has no value' },
    { value: 'not_null', label: 'has a value' },
    { value: 'days_since_gt', label: 'more than X days ago' },
    { value: 'days_since_lt', label: 'less than X days ago' },
  ],
  exists:  [
    { value: 'not_null', label: 'exists' },
    { value: 'is_null',  label: 'does not exist' },
  ],
  // boolean — Glofox true/false flags. eq carries a Yes/No value;
  // is_null / not_null need none (handled by needsValue()).
  boolean: [
    { value: 'eq',       label: 'is' },
    { value: 'not_null', label: 'has a value' },
    { value: 'is_null',  label: 'has no value' },
  ],
}

// COMMSFIX.B.3 — returns null for a field not in FIELD_OPTIONS. The old
// FIELD_OPTIONS[0] fallback made a saved legacy filter (e.g. pre-FUNNEL.1
// lead_status) silently masquerade as a 'Stage' row: the display bore no
// relation to what was saved, and touching the op wrote Stage-ops onto the
// foreign field. Unknown fields now render an inert warning row instead.
export function baseFieldConfig(fieldValue) {
  return FIELD_OPTIONS.find(f => f.value === fieldValue) || null
}

// PIPEBUILD.2d — today's 11 stage slugs first, then every studio stage the map
// doesn't list, labelled "<board>: <stage>". No studio stages loaded (no
// studio id, loading, failed) = exactly the static field.
export function withStudioStages(cfg, stages) {
  if (!cfg || cfg.value !== 'pipeline_stage_slug' || !Array.isArray(stages)) return cfg
  const options = [...cfg.options]
  const valueLabels = { ...cfg.valueLabels }
  for (const st of stages) {
    if (options.includes(st.slug)) continue
    options.push(st.slug)
    valueLabels[st.slug] ??= `${st.board_name ? `${st.board_name}: ` : ''}${st.name}`
  }
  return { ...cfg, options, valueLabels }
}

// WAYSIN.5 — the nine defaults first, then every other value in the studio's
// lead-source vocabulary (GET /api/locations/[id]/lead-sources). Nothing
// loaded (no studio id, loading, failed) = exactly the static field.
export function withLeadSources(cfg, sources) {
  if (!cfg || cfg.value !== 'lead_source' || !Array.isArray(sources)) return cfg
  const options = [...cfg.options]
  const valueLabels = { ...cfg.valueLabels }
  for (const s of sources) {
    if (!s?.value || options.includes(s.value)) continue
    options.push(s.value)
    valueLabels[s.value] ??= s.label || s.value
  }
  return { ...cfg, options, valueLabels }
}

// The ops offered for a row = the per-type list ∩ the server allowlist for
// that specific field. Keeps the UI unable to build a row the count/populate
// side rejects (the composer used to swallow that 400 silently).
export function opsForField(fieldConfig) {
  const base = OPS_BY_TYPE[fieldConfig.type] || []
  const allowed = AUDIENCE_FIELDS[fieldConfig.value]?.ops
  return allowed ? base.filter(op => allowed.includes(op.value)) : base
}

export function needsValue(op) {
  return !['is_null', 'not_null'].includes(op)
}

// AUDFACTS.1 — the attended-between value: 'YYYY-MM-DD..YYYY-MM-DD'.
export function dateRangeParts(value) {
  const [from = '', to = ''] = String(value ?? '').split('..')
  return { from, to }
}
/** The last seven days up to the studio's today, as a range value. */
export function defaultDateRange(timeZone) {
  const zone = resolveZone(timeZone)
  const today = todayStrIn(zone)
  return `${addDaysIn(today, -6, zone)}..${today}`
}

// FILTER-P1.4 — a date row must be born with a value the server will accept.
// The old default ('after' + '') validated fine, persisted, and only failed at
// SEND time as a raw Postgres `invalid input syntax for type timestamp`. The
// two shapes a date row can hold are NOT interchangeable, so switching between
// them has to swap the value as well as the op: a date compare wants an ISO
// day, a days_since op wants a day COUNT.
export const DAYS_SINCE_OPS = ['days_since_gt', 'days_since_lt']
const DEFAULT_DAY_COUNT = '30'

// TZ.4 — "today" is the studio's calendar day (`zone`: the host passes the
// location's timezone as the `timeZone` prop; omitted, Europe/Dublin).
export function defaultValueForDateOp(op, zone) {
  return DAYS_SINCE_OPS.includes(op) ? DEFAULT_DAY_COUNT : todayStrIn(resolveZone(zone))
}

// FILTER-A.2 — euro ↔ cent shim for the two money-typed fields. The STORED
// value stays cents (nothing downstream changes); only the input speaks euros.
// Rounded, not truncated, so 12.345 → 1235 rather than 1234.
export function centsToEuroText(cents) {
  if (cents === '' || cents === null || cents === undefined) return ''
  const n = Number(cents)
  return Number.isFinite(n) ? String(n / 100) : ''
}

export function euroTextToCents(text) {
  if (text === '' || text === null || text === undefined) return ''
  const n = Number(text)
  return Number.isFinite(n) ? String(Math.round(n * 100)) : ''
}

// FILTER-A.3 / FILTER-FOUND row 3 — field types whose value comes from a
// lookup the operator has not made yet. Committing the row on field-choice
// seeds `value: ''`, which the tag/event resolvers reject outright ("tag
// filter requires a non-empty string value") and which a plan row compiles to
// `plan = ''` — a filter that matches nobody, silently. Either way the row is
// born broken. It stays UNSET (and therefore inert) until a value is picked.
export const AWAITS_A_VALUE = ['tag-select', 'event-select', 'plan-select', 'location-select', 'campaign-open-select', 'campaign-click-select', 'campaign-sent-select', 'broadcast-sent-select', 'list-select']

// SEGGROUPS.2 — virtual fields resolve to id sets and cannot sit inside a
// group (applyAudienceFilter refuses them there), so the group's picker
// does not offer them.
export const FIELDS_NOT_IN_GROUPS = new Set([
  'tag', 'event_registration', 'location_list', 'campaign_opened', 'campaign_clicked', 'un1t_visited_within',
  // AUDFACTS.1
  'current_member', 'bought_membership_within', 'bought_class_pack_within', 'bought_anything_within', 'attended_between', 'campaign_sent', 'broadcast_sent',
  // AUDLISTS.1
  'contact_list',
  // PACKHOLD.1
  'class_pack_holder',
])
