// NOTIF.3 — source-of-truth registry for every push-notification
// category the CRM sends. Powers /settings/notifications (the
// read-only registry view) and is the canonical list of valid
// category strings for the send-push-reminders cron + push.js
// gating logic.
//
// Adding a new notification:
//   1. Add an entry here.
//   2. Add `notify_<category>` to MOBILE_PERMISSIONS in
//      shared/permissions.js (otherwise no per-user gate exists
//      and EVERY user gets the push).
//   3. Have the sender call sendPush({ category: '<key>', ... }).
//
// Removing a notification: delete the entry here AND the
// MOBILE_PERMISSIONS entry — push.js will then silently noop on
// the dead category (the m[`notify_${cat}`] check returns
// undefined which is treated as "allowed", but no caller exists,
// so nothing fires).

/**
 * `trigger.kind` tells the UI how to label when this notification
 * fires:
 *   - 'event'     — fires synchronously from an HTTP route on a
 *                   specific user action (form submission, status
 *                   change, etc.). No timing config.
 *   - 'cron'      — fires from a scheduled job. May have configurable
 *                   lead times.
 *   - 'webhook'   — fires from an inbound webhook (Postmark,
 *                   WhatsApp, Calendly).
 *
 * `recipients` tells the UI who gets it:
 *   - 'assignee'              — single user the entity is assigned to
 *   - 'requester'             — user who initiated the underlying request
 *   - 'roles_at_location'     — fan-out to all users with the listed
 *                               roles at the entity's location
 *   - 'specific_user'         — the user named in the entity's data
 *                               (e.g. contract recipient)
 *   - 'individual_or_creator' — varies based on the trigger
 */
export const NOTIFICATION_REGISTRY = Object.freeze([
  {
    category: 'tasks',
    label: 'Task reminders',
    description: 'Lead-time reminders before a task is due. Lead times configurable per location.',
    trigger: { kind: 'cron', source: '/api/cron/send-push-reminders (every 5 min)' },
    recipients: { kind: 'assignee', detail: 'activities.assignee_id' },
    configurable: { leadTimes: true, roles: false },
    // No email fallback: time-sensitive ±5min window, email lag (often
    // 30s–5min through Postmark + recipient mail server) would render
    // a 1h reminder useless. Operator on-mobile-or-bust.
    fallbackEmail: false,
    defaults: { leadTimesMinutes: [60, 1440] },
  },
  {
    category: 'bookings',
    label: 'Booking reminders',
    description: 'Lead-time reminders before a confirmed booking starts. Lead times and recipient roles configurable per location.',
    trigger: { kind: 'cron', source: '/api/cron/send-push-reminders (every 5 min)' },
    recipients: { kind: 'roles_at_location', detail: 'owner / manager / head_coach by default' },
    configurable: { leadTimes: true, roles: true },
    fallbackEmail: false,  // same reasoning as tasks
    defaults: {
      leadTimesMinutes: [60, 1440],
      notifyRoles: ['owner', 'manager', 'head_coach'],
    },
  },
  {
    category: 'shift_reminder',
    label: 'Shift reminders',
    description: 'One reminder before each run of published shifts (shifts no more than 2 hours apart count as one run): 2 hours before the first start, or 8pm the evening before when the first start is before 9am. Never sent between 10pm and 7am: a shift added late in the evening for a start before 7:30am gets no reminder. Names the studio, the times, the shifts and who you are on with. Skipped on a whole day of approved leave.',
    trigger: { kind: 'cron', source: '/api/cron/send-push-reminders (every 5 min) -> src/lib/shift-reminders.js' },
    recipients: { kind: 'assignee', detail: 'The coach on the shift (shift_assignments.profile_id). Skipped while on approved leave.' },
    // Fixed rule, not a per-location lead-time list: 96 shifts in 8 weeks
    // started before 07:00, where any fixed lead is either useless or a 4am push.
    // The rule itself lives at the top of src/lib/shift-reminders.js.
    configurable: { leadTimes: false, roles: false },
    // Unlike tasks/bookings this DOES fall back to email. The evening-before
    // reminder has ten hours of slack, and Android staff have no push tokens
    // until FCM credentials exist, so email is the only channel they have.
    fallbackEmail: true,
    emailSubject: 'Shift reminder',
  },
  {
    category: 'time_off',
    label: 'Time-off decisions',
    description: 'When your own time-off request is approved or declined, and when a new request lands for managers to review. Also when a manager asks to cancel their own approved leave (owners are told) and when an owner decides it.',
    trigger: { kind: 'event', source: 'PUT /api/schedule/time-off/[id] (status change) + POST /api/schedule/time-off (new request)' },
    recipients: { kind: 'individual_or_creator', detail: 'Requester (on decision) or owner/manager (on new request)' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: true,
    emailSubject: 'Time-off update',
  },
  {
    category: 'schedule',
    label: 'Schedule published',
    // RUNWAY.1 — the roster-runway alert rides this category (and so this
    // toggle), with its OWN email subject: see src/lib/roster-runway-notify.js.
    description: "Fires when a new week's schedule is published. The people who can publish a studio's roster also get its roster-runway alert here (an upcoming week, inside 10 days, that is unpublished or has shifts with no coach; once at 10 days, once more at 5; never between 10pm and 7am). They are also told when a manager at another studio of the organisation puts one of their coaches on a shift that overlaps one here, or leaves under 30 minutes between two classes at the two studios (sent between 7am and 10pm; a clash fixed by then is not sent).",
    // CROSSGAP.1 — the clash notice rides this category too, with its own
    // email subject: see src/lib/shift-clash-notices.js.
    trigger: { kind: 'event', source: 'POST /api/schedule/publish + confirmed shift clashes (schedule writes, the checklist-sweep cron)' },
    recipients: { kind: 'roles_at_location', detail: 'All staff with shifts in the published week' },
    configurable: { leadTimes: false, roles: false },
    // PUBNOTIFY.1 — was false ("weekly, not time-critical, would be noisy"),
    // which made the FIRST publish push-only: a coach without the app was
    // never told their week exists at all, and this is the one notice that
    // says so. Same argument ROSTER-FIX.8d used to flip `swap`: volume is one
    // message per published period, not per event, so this is not the noise
    // case bookings/leads are. The per-user notify_schedule toggle still gates
    // the email (notifyUsers → readPushAllowedIds), so an opt-out is not
    // routed around.
    fallbackEmail: true,
    emailSubject: 'Your schedule has been published',
  },
  {
    category: 'swap',
    label: 'Swap requests',
    description: 'Inbound swap requests for managers, the open pool for every coach at the studio who could take the shift, reminders to managers while a swap is unresolved (48h and 12h before the shift, only between 07:00 and 22:00 studio time), and the outcome for the requester and taker, including a swap that expired when its shift started. Also "Offer to team" (REPLACE.1b): a shift a manager offers goes to every coach at the studio who is free then (07:00-22:00 studio time), and the managers are told who took it.',
    trigger: { kind: 'event', source: 'POST/PUT /api/schedule/swaps + the checklist-sweep cron' },
    recipients: { kind: 'individual_or_creator', detail: 'Managers (new request, reminders), coaches at the studio who are free and not on leave (open pool), or the requester / taker (decision, expiry), coaches free for an offered shift, managers when it is taken' },
    configurable: { leadTimes: false, roles: false },
    // ROSTER-FIX.8d — was false, so every swap notification was push-only and
    // reached nobody without the app installed. A swap is a request somebody
    // has to answer before a shift starts, and the person who has to answer it
    // is often the one least likely to have the app: same argument as time_off,
    // which has had the fallback since NOTIF.8. Volume is low (one per swap
    // transition), so this is not the noise case bookings/leads are.
    fallbackEmail: true,
    emailSubject: 'Shift swap update',
  },
  {
    category: 'lead',
    label: 'New leads assigned',
    description: 'Fires when a new contact is created at your location.',
    trigger: { kind: 'event', source: 'POST /api/contacts + WhatsApp inbound + Calendly webhook' },
    recipients: { kind: 'roles_at_location', detail: 'owner / manager / head_coach' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false,  // high volume; email per lead would be a nightmare
  },
  {
    // SALEALERT.1 — rings at any hour (owner's choice), so it never checks
    // inStaffPushHours; see src/lib/sale-alert.js.
    category: 'sale',
    label: 'New sales',
    description: 'Fires when someone buys something new at your location. Renewals do not fire.',
    trigger: { kind: 'event', source: 'settled payments (src/lib/sale-alert.js)' },
    recipients: { kind: 'roles_at_location', detail: 'owner / manager' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false,
  },
  {
    // MCPAGENT.4 — goes when the brief is ready, at any hour (an admin set the
    // job's time and list), so it never checks inStaffPushHours; see
    // src/lib/studio-agents/brief-push.js. It never carries a customer's name.
    category: 'brief_ready',
    label: 'Brief ready',
    description: 'A studio agent has a brief ready. Sent once per brief to the people on that job\'s list who are still at the studio and hold Contacts there, at whatever hour the job runs. Carries the brief title and counts only, never a name. The brief is also emailed to the same list.',
    trigger: { kind: 'cron', source: '/api/cron/run-agent-jobs -> src/lib/studio-agents/deliver.js' },
    recipients: { kind: 'specific_user', detail: 'The people on the job\'s list (agent_job_recipients), judged at send time' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false, // the brief itself is already emailed to the same list
  },
  {
    category: 'whatsapp',
    label: 'WhatsApp messages',
    description: 'Inbound WhatsApp message. Also requires the WhatsApp Inbox permission.',
    trigger: { kind: 'webhook', source: 'WhatsApp Cloud API → /api/webhooks/whatsapp' },
    recipients: { kind: 'roles_at_location', detail: 'All users with whatsapp permission at the location' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false,
  },
  {
    // EMAIL-INBOUND-PUSH.1 — one ping per conversation per unseen burst (gated on
    // the pre-increment unread count), never one per message, and never for
    // our own outbound arriving at our own webhook.
    category: 'email',
    label: 'Inbound email',
    description: 'Inbound email filed onto a conversation. Only people who could open the conversation are pushed: the Email inbox permission at its location plus a grant on its mailbox (owners and masters need no grant).',
    trigger: { kind: 'webhook', source: 'Postmark inbound → /api/webhooks/postmark-inbound' },
    recipients: { kind: 'roles_at_location', detail: 'Mailbox grant holders + owner/master at the location' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false,
  },
  {
    category: 'agent_activity',
    label: 'Mia is handling a chat',
    description: 'One quiet ping when the AI agent (Mia) is handling a live customer conversation, debounced to once per active chat. Also requires the WhatsApp Inbox permission. Replaces the per-message inbound ping while the agent is on the thread.',
    trigger: { kind: 'webhook', source: 'Agent orchestrator (auto-reply.js) → WhatsApp + Instagram' },
    recipients: { kind: 'roles_at_location', detail: 'All users with whatsapp (inbox) permission at the location' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false,
  },
  {
    // HANDOFFALERT.1 — its own category: it rode 'whatsapp' / 'instagram', so a
    // role with chat pings off never heard that a customer needed a person.
    // TRIALHAND.1 — a paid trial that could not be put on the buyer's account
    // rides it too (src/lib/trial-needs-hand-push.js): once per purchase, to
    // owners and managers, inside staff push hours.
    category: 'agent_handoff',
    label: 'Customer needs a person',
    description: 'The AI agent (Mia) handed a WhatsApp or Instagram chat to the team, could not answer, or a handed-over customer has waited past the handoff SLA with no reply. Also sent once when someone paid for a trial and it could not be put on their account, so a person has to finish it or refund it (Approvals, Paid trials). Separate from the inbound message pings, so switching those off does not silence it.',
    trigger: { kind: 'event', source: 'Agent orchestrator (auto-reply.js) + handoff SLA sweep (agent-followups cron) + paid trial sweep (process-trial-purchases cron)' },
    recipients: { kind: 'roles_at_location', detail: 'owner / manager / head coach at the conversation location (masters always included); a paid trial that needs a person goes to owner / manager at its studio' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false,
  },
  {
    category: 'agent_requests',
    label: 'Customer approval needed',
    description: 'A customer request landed in the approvals queue and needs a decision: a Mia booking issue, a /start funnel review, or a pause/cancel/membership request. One push per request.',
    trigger: { kind: 'event', source: 'Agent tools + /start funnel processor (pending agent_membership_requests row created)' },
    recipients: { kind: 'roles_at_location', detail: 'owner / manager at the request location (masters always included)' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: true,
    emailSubject: 'Customer approval needed',
  },
  {
    category: 'host_event_review',
    // HOSTAUTOPUB.1 — the category key stays (its notify_host_event_review
    // switch and push channel are shared with the phone); the push is now a
    // notice that a host event went live, not a request to approve one.
    label: 'Host event published',
    // HOSTSTUDIONOTICE.1 — also a notice when a published host event is
    // linked to a studio, moved to another, or uses its studio for longer.
    description: 'A host published an event on the events platform. It is on sale straight away, with no approval step. One push per publish to the org admins, and one when a published event is linked to a studio or uses its studio for longer; the email notification remains as the durable record.',
    trigger: { kind: 'event', source: 'POST /api/host/events/[id]/submit (status → published); PUT /api/host/events/[id] (published event: studio linked, moved or hours grew)' },
    recipients: { kind: 'roles_at_location', detail: 'owner / manager across the host org (masters included)' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false, // the submit flow already sends its own richer email
  },
  {
    category: 'invoice_approved',
    label: 'Invoice approved',
    description: 'Contractor invoice has been approved for payment.',
    trigger: { kind: 'event', source: 'PUT /api/contractor-invoices/[id] (status=approved)' },
    recipients: { kind: 'specific_user', detail: 'Invoice submitter (contractor)' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: true,
    emailSubject: 'Your invoice has been approved',
  },
  {
    category: 'invoice_declined',
    label: 'Invoice declined',
    description: 'Contractor invoice needs adjustment before approval.',
    trigger: { kind: 'event', source: 'PUT /api/contractor-invoices/[id] (status=declined)' },
    recipients: { kind: 'specific_user', detail: 'Invoice submitter (contractor)' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: true,
    emailSubject: 'Your invoice needs adjustment',
  },
  // FTE-EXPENSES.1 — three categories for the monthly expense
  // reimbursement flow. Same shape as invoice_approved/_declined
  // but for FTE staff rather than contractors; submitter gets the
  // outcome notifications, approvers get the queue notification.
  {
    category: 'expense_submitted',
    label: 'Expense claim awaiting approval',
    description: 'An FTE has submitted an expense claim for the month — owner/master needs to review.',
    trigger: { kind: 'event', source: 'POST /api/expenses/[id]/submit' },
    recipients: { kind: 'roles_at_location', detail: 'Owners at the location + masters platform-wide' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: false,
  },
  {
    category: 'expense_approved',
    label: 'Expense claim approved',
    description: 'Your monthly expense claim has been approved. Reimbursement goes through the next payroll run.',
    trigger: { kind: 'event', source: 'POST /api/expenses/[id]/approve' },
    recipients: { kind: 'specific_user', detail: 'Claim submitter (FTE)' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: true,
    emailSubject: 'Your expense claim has been approved',
  },
  {
    category: 'expense_declined',
    label: 'Expense claim declined',
    description: 'Your expense claim needs adjustment — see the decline reason and submit a fresh claim.',
    trigger: { kind: 'event', source: 'POST /api/expenses/[id]/decline' },
    recipients: { kind: 'specific_user', detail: 'Claim submitter (FTE)' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: true,
    emailSubject: 'Your expense claim needs adjustment',
  },
  {
    category: 'shift_adjusted',
    label: 'Shift changes',
    description: "A manager added you to, removed you from, or changed the times on one of your shifts. A manager replacing one coach with another tells each of them once, with the shift's day and start time; outside 07:00-22:00 studio time that notice waits for 07:00.",
    trigger: { kind: 'event', source: 'PUT/DELETE /api/schedule/assignments/[id] + POST /api/schedule/assignments/[id]/replace (held notices: the */5 send-push-reminders cron) + POST /api/schedule/blocks/[id]/assignments + bulk-assign + copy-week/copy-month' },
    recipients: { kind: 'assignee', detail: 'Coach whose shift was edited' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: true,
    emailSubject: 'Your shifts have changed',
  },
  {
    category: 'contract_issued',
    label: 'Contract issued',
    description: 'A digital contract has been issued to you for signature.',
    trigger: { kind: 'event', source: 'POST /api/contracts/issue' },
    recipients: { kind: 'specific_user', detail: 'Contract recipient' },
    configurable: { leadTimes: false, roles: false },
    fallbackEmail: true,
    emailSubject: 'New contract ready for your signature',
  },
  {
    category: 'availability_change',
    label: 'Availability changes',
    description: 'A coach at your studio saved a change to when they are unavailable: which weekly times or dates were added or removed. One notification per save. Sent between 7am and 10pm studio time; a change saved outside those hours is sent at 7am, and several overnight changes by one coach arrive as one.',
    trigger: { kind: 'event', source: 'PUT /api/schedule/availability (inside 07:00-22:00) + the checklist-sweep cron (deferred ones) -> src/lib/availability-notify.js' },
    recipients: { kind: 'roles_at_location', detail: 'Owner, manager and head coach (and masters) at every studio the coach belongs to, never the coach' },
    configurable: { leadTimes: false, roles: false },
    // An FYI with nothing to decide, and the roster shows it: no email.
    fallbackEmail: false,
  },
  {
    category: 'qualification_expiry',
    label: 'Qualification expiry',
    description: 'At most once a week, and only when something is due: the qualifications (first aid, insurance, vetting and any others your organisation tracks) of the people at the studios you own that have expired or expire in the next 30 days. Sent between 7am and 10pm studio time.',
    trigger: { kind: 'cron', source: '/api/cron/contract-reminders (daily 08:00 UTC) -> src/lib/qualification-digest.js' },
    recipients: { kind: 'roles_at_location', detail: 'Owners (and masters linked to the studio); the list covers the people at the studios where they are owner, never another organisation' },
    configurable: { leadTimes: false, roles: false },
    // The push can only say how many; the fallback email carries the list,
    // and an owner without the app would otherwise never hear at all.
    fallbackEmail: true,
    emailSubject: 'Qualifications to renew',
  },
])

/**
 * Get the registry entry for a category, or null if unknown.
 */
export function getNotificationCategory(category) {
  return NOTIFICATION_REGISTRY.find(n => n.category === category) || null
}

/**
 * All notification category strings. Useful for validation +
 * iterating in tests.
 */
export const NOTIFICATION_CATEGORIES = Object.freeze(
  NOTIFICATION_REGISTRY.map(n => n.category)
)

/**
 * Categories that have a per-location config surface (lead times,
 * recipient roles). Drives which categories show up in the
 * NotificationConfigCard editor on the per-location settings page.
 */
export const CONFIGURABLE_CATEGORIES = Object.freeze(
  NOTIFICATION_REGISTRY.filter(n => n.configurable.leadTimes || n.configurable.roles)
)
